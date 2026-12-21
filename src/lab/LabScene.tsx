/**
 * The test track's 3D scene: the painted ground, the fixed boxes, the props and parked cars,
 * the cars on their models (the game's own), and the game's chase camera, livelier
 * (car/chaseCamera.ts `LIVELY`). Steps the session every frame before anything reads it.
 */
import { useFrame, useLoader } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import { BoxGeometry, CanvasTexture, ConeGeometry, CylinderGeometry, Group, Mesh, MeshLambertMaterial, SRGBColorSpace, type Object3D, type PerspectiveCamera } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CHASE, crashShake, damp, fadePunch, livelyFov, livelyPull, punchFor, rumbleOffset, shakeOffset, shiftIn, stepBounce, stepTilt, turnToward, viewDirection, livelyView, type Spring } from '../car/chaseCamera';
import type { Drivable } from '../physics/drivable';
import { rotate, v3 } from '../physics/vec';
import { boxQuat } from '../physics/world';
import { prepareCarModel, setBrakeLights, setReverseLights } from '../scene/carModel';
import type { LabSession } from './session';
import { PARKED_HALF, PROPS, TRACK_SIZE, type Track } from './track';

const BASE = import.meta.env.BASE_URL;
const GROUND_Z = 200;

/** The ground's paint: lines, circles and labels on asphalt, drawn once. */
function groundTexture(track: Track): CanvasTexture {
  const px = 2048;
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d')!;
  const k = px / TRACK_SIZE;
  const X = (x: number) => (x + TRACK_SIZE / 2) * k;
  // The ground plane lies face up: the texture's x along +x, its top edge at the near (-z) end.
  const Y = (z: number) => (z - GROUND_Z + TRACK_SIZE / 2) * k;
  g.fillStyle = '#3a3d42';
  g.fillRect(0, 0, px, px);
  // Asphalt grain.
  for (let i = 0; i < 60000; i++) {
    g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.05)';
    g.fillRect(Math.random() * px, Math.random() * px, 2, 2);
  }
  g.strokeStyle = '#e8e4d8';
  g.lineWidth = 0.25 * k;
  for (const [a, b] of track.paint.lines) {
    g.beginPath();
    g.moveTo(X(a.x), Y(a.z));
    g.lineTo(X(b.x), Y(b.z));
    g.stroke();
  }
  g.strokeStyle = '#f2c21f';
  for (const { c: ce, r } of track.paint.circles) {
    g.beginPath();
    g.arc(X(ce.x), Y(ce.z), r * k, 0, Math.PI * 2);
    g.stroke();
  }
  g.fillStyle = '#e8e4d8';
  g.font = `900 ${Math.round(3.2 * k)}px Overpass, sans-serif`;
  g.textAlign = 'center';
  for (const l of track.paint.labels) {
    g.save();
    g.translate(X(l.p.x), Y(l.p.z));
    // Readable from the start, looking down +z (the car's left is +x).
    g.rotate(Math.PI);
    g.fillText(l.text, 0, 0);
    g.restore();
  }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function Ground({ track }: { track: Track }) {
  const map = useMemo(() => groundTexture(track), [track]);
  useEffect(() => () => map.dispose(), [map]);
  return (
    <mesh rotation-x={-Math.PI / 2} position={[0, 0.001, GROUND_Z]}>
      <planeGeometry args={[TRACK_SIZE, TRACK_SIZE]} />
      <meshLambertMaterial map={map} />
    </mesh>
  );
}

function Fixed({ track }: { track: Track }) {
  return (
    <>
      {track.fixed.slice(1).map((f, i) => {
        const q = boxQuat(f.yaw, f.pitch);
        return (
          <mesh key={i} position={[f.center.x, f.center.y, f.center.z]} quaternion={[q.x, q.y, q.z, q.w]}>
            <boxGeometry args={[f.half.x * 2, f.half.y * 2, f.half.z * 2]} />
            <meshLambertMaterial color={f.color} />
          </mesh>
        );
      })}
    </>
  );
}

/** The props and parked cars, moved to their bodies every frame. */
function Loose({ session }: { session: LabSession }) {
  const sedan = useLoader(GLTFLoader, `${BASE}models/sedan.glb`);
  const group = useRef<Group>(null);
  const objects = useMemo(() => {
    const geo = {
      cone: new ConeGeometry(0.2, 0.72, 12),
      round: (r: number, h: number) => new CylinderGeometry(r, r, h, 12),
    };
    return session.loose.map(({ item }) => {
      if (item.kind === 'parked') {
        const m = prepareCarModel(sedan.scene, true);
        for (const halo of [...m.halos.head, ...m.halos.tail, ...m.halos.reverse]) halo.visible = false;
        const holder = new Group();
        m.root.position.y = -PARKED_HALF.y - 0.04;
        holder.add(m.root);
        return holder as Object3D;
      }
      const p = PROPS[item.kind];
      const mat = new MeshLambertMaterial({ color: p.color });
      const g = item.kind === 'cone' ? geo.cone : item.kind === 'bin' || item.kind === 'hydrant' || item.kind === 'lamp' ? geo.round(p.half.x, p.half.y * 2) : new BoxGeometry(p.half.x * 2, p.half.y * 2, p.half.z * 2);
      return new Mesh(g, mat) as Object3D;
    });
  }, [session, sedan]);
  useEffect(() => {
    const g = group.current!;
    for (const o of objects) g.add(o);
    return () => {
      for (const o of objects) g.remove(o);
    };
  }, [objects]);
  useFrame(() => {
    if (session.ended) return;
    session.loose.forEach(({ body }, i) => {
      const p = body.position();
      const q = body.rotation();
      objects[i].position.set(p.x, p.y, p.z);
      objects[i].quaternion.set(q.x, q.y, q.z, q.w);
    });
  });
  return <group ref={group} />;
}

/** A car on its model: its body's pose, its wheels, its lamps. */
function CarView({ session, car, url, blue = false }: { session: LabSession; car: Drivable; url: string; blue?: boolean }) {
  const gltf = useLoader(GLTFLoader, url);
  const model = useMemo(() => {
    const m = prepareCarModel(gltf.scene, true, blue);
    for (const halo of [...m.halos.head, ...m.halos.tail, ...m.halos.reverse]) halo.visible = false;
    return m;
  }, [gltf, blue]);
  useEffect(() => () => model.dispose(), [model]);
  useFrame(() => {
    if (session.ended) return;
    const p = car.body.position();
    const q = car.body.rotation();
    model.root.position.set(p.x, p.y, p.z);
    model.root.quaternion.set(q.x, q.y, q.z, q.w);
    const wheels = car.wheels();
    car.handling.wheels.forEach((w, i) => {
      const node = model.wheels[w.name];
      if (!node) return;
      node.position.y = wheels[i].centerY;
      node.rotation.set(wheels[i].spin, wheels[i].steer, 0);
    });
    const t = car.telemetry();
    setBrakeLights(model, t.braking);
    setReverseLights(model, t.reversing);
  });
  return <primitive object={model.root} />;
}

/**
 * The game's chase camera (car/Car.tsx, car/chaseCamera.ts): its position worked out from
 * where the car is now (it never falls behind at speed), its direction trailing the car's,
 * look-back turned round at once; plus the livelier touches (`LIVELY`): more pull on the gas
 * and brakes, a dip in at each upshift, a wider view and a faint rumble at speed, a soft
 * spring on the car's height, a punch in on crashes, and a slight lean in corners; at its
 * own distance (`livelyView`).
 */
function ChaseCamera({ session }: { session: LabSession }) {
  const v = useRef<{ dir: [number, number]; pull: number; speed: number; shake: number; punch: number; tilt: number; height: Spring; gear: number; shiftAt: number; lastV: number; placed: boolean } | null>(null);
  useFrame((state, delta) => {
    if (session.ended) return;
    const dt = Math.min(delta, 0.1);
    const camera = state.camera as PerspectiveCamera;
    const car = session.player;
    const p = car.body.position();
    const f = rotate(car.body.rotation(), v3(0, 0, 1));
    const lv = car.body.linvel();
    const t = car.telemetry();
    const flat = Math.hypot(lv.x, lv.z);
    const time = state.clock.elapsedTime;
    if (!v.current) v.current = { dir: [f.x, f.z], pull: 0, speed: flat, shake: 0, punch: 0, tilt: 0, height: { y: p.y, v: 0 }, gear: t.gear, shiftAt: -9, lastV: flat, placed: false };
    const c = v.current;
    const first = !c.placed;
    c.placed = true;
    c.dir = first ? turnToward(c.dir, [f.x, f.z], 1) : turnToward(c.dir, [f.x, f.z], damp(CHASE.turnRate, dt));
    c.pull += (livelyPull(t.accel.forward) - c.pull) * (first ? 1 : damp(CHASE.pullRate, dt));
    c.speed += (Math.abs(t.speed) - c.speed) * (first ? 1 : damp(CHASE.speedRate, dt));
    // A crash: the speed dropped faster than any braking can.
    const dv = c.lastV - flat;
    if (!first && dv / dt > 25) {
      c.shake = Math.max(c.shake, crashShake(dv));
      c.punch = Math.max(c.punch, punchFor(dv));
    }
    c.lastV = flat;
    c.shake *= 1 - damp(CHASE.shakeDecay, dt);
    c.punch = fadePunch(c.punch, dt);
    // An upshift (driving forward).
    if (t.gear > c.gear && c.gear > 0) c.shiftAt = time;
    c.gear = t.gear;
    c.height = first ? { y: p.y, v: 0 } : stepBounce(c.height, p.y, dt);
    c.tilt = stepTilt(c.tilt, t.accel.left, dt);
    const [lx, lz] = viewDirection(c.dir, session.lookBack);
    const view = livelyView([p.x, c.height.y, p.z], lx, lz, c.speed, c.pull - shiftIn(time - c.shiftAt) - c.punch);
    const [sx, sy] = shakeOffset(c.shake, time);
    const [rx, ry] = rumbleOffset(c.speed, time);
    camera.position.set(view.position[0] - lz * (sx + rx), view.position[1] + sy + ry, view.position[2] + lx * (sx + rx));
    camera.lookAt(...view.lookAt);
    // Lean slightly into the turn with the car's sideways pull (not while looking back).
    if (!session.lookBack) camera.rotateZ(-c.tilt);
    const fov = livelyFov(c.speed);
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  });
  return null;
}

/** Steps the physics before everything else reads it. */
function Stepper({ session }: { session: LabSession }) {
  useFrame((_, delta) => session.update(Math.min(delta, 0.1)), -1);
  return null;
}

const MODEL: Record<string, string> = {
  'hot-hatch': 'models/cars/hot-hatch.glb',
  'compact-coupe': 'models/cars/compact-coupe.glb',
  supercar: 'models/cars/supercar.glb',
  'patrol-sedan': 'models/cops/patrol-sedan.glb',
  'heavy-suv': 'models/cops/heavy-suv.glb',
};

export function LabScene({ session }: { session: LabSession }) {
  return (
    <>
      <Stepper session={session} />
      <hemisphereLight args={['#dfe8f5', '#4a4740', 1.4]} />
      <directionalLight position={[60, 120, -40]} intensity={2.2} />
      <fog attach="fog" args={['#b9c6d6', 120, 700]} />
      <color attach="background" args={['#b9c6d6']} />
      <Ground track={session.track} />
      <Fixed track={session.track} />
      <Loose session={session} />
      <CarView session={session} car={session.player} url={`${BASE}${MODEL[session.settings.car] ?? session.player.handling.model}`} blue={!!session.player.handling.blueSirens} />
      <CarView session={session} car={session.cop} url={`${BASE}${MODEL[session.settings.cop]}`} blue={session.settings.cop === 'heavy-suv'} />
      {session.traffic.map((t, i) => (
        <CarView key={i} session={session} car={t.car} url={`${BASE}models/sedan.glb`} />
      ))}
      <ChaseCamera session={session} />
    </>
  );
}
