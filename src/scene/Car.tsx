/**
 * The player's car: the model on a Rapier rigid body driven by a ray-cast vehicle
 * (src/car/vehicle.ts), keyboard input, the chase camera (turned round while C or the
 * touch BACK button is held), the contact shadow, brake lights and lamp halos, and the body's
 * pitch and roll.
 *
 * Physics steps at a fixed 60 Hz (Drive.tsx); before each step `stepVehicle` turns the
 * keys into what the wheels do (arcade controls, drift assist, gearbox). The rendered
 * car is interpolated between steps by @react-three/rapier, and after that, each frame,
 * the wheels, body lean, camera, shadow and lights are placed from it. Moving the map
 * controls' target along with the car keeps the sun's shadow area and the prop distance
 * limits centered on it. Each frame the car also writes where it is to the drive session
 * (for the HUD), and each physics step reads the touch buttons from it. In a Kamote Mode
 * chase (the session's `bigHits`), a hard crash adds a roll push that can flip the car;
 * flipped, it's put back on its wheels after a moment, as always.
 *
 * A cop car (`?drive=`, for testing) also flashes its light bar (car/sirens.ts), or keeps
 * it glowing steady with reduced motion, which also skips the blink after a reset.
 */
import { useFrame, useLoader, useThree } from '@react-three/fiber';
import { RigidBody, useBeforePhysicsStep, useRapier, type RapierCollider, type RapierRigidBody } from '@react-three/rapier';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { Quaternion, Vector3, type PerspectiveCamera } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { kick, STILL, stepBody } from '../car/bodyMotion';
import { CHASE, cameraPull, chaseView, clipDistance, compressedLift, crashShake, damp, LOW_CEILING, lowCeilingView, shakeOffset, speedFov, turnToward, viewDirection, type Vec3 } from '../car/chaseCamera';
import { DECK } from '../geometry/parkingDecks';
import { inputFromKeys, KEY_BINDINGS, NO_KEYS, type DriveInput } from '../car/controls';
import { headingOfDirection, yawForHeading } from '../car/spawn';
import { sirenGlow } from '../car/sirens';
import { restLift, wheelHardPoint, type CarSpec } from '../car/spec';
import { cabinCollider, chassisCollider, newDriveState, poseLost, resetOnGround, RESET, setupWheels, stepVehicle, type DriveState, type FindReset, type VehicleController } from '../car/vehicle';
import { crashRollStep, newCrashRoll, WRECK_VIEW, wreckView } from '../kamote/takedowns';
import { KAMOTE } from '../kamote/violations';
import { isCarBody, PARKED_BODY } from '../car/parked';
import { setCarIndoor } from './carShine';
import { blinkAfterReset, contactShadow, placeShadow, placeSunShadow, poseBody, prepareCarModel, setBrakeLights, setReverseLights, sunShadowMesh, updateHalos, updateSirens } from './carModel';
import { CarSurroundings } from './carSurroundings';
import { lampsOn } from './lightMaterials';
import { mergeKeys, type DriveSession } from './driveSession';
import type { RoadLights } from './roadLights';
import { useRoadLightSlot } from './useRoadLightSlot';
import { knockOver, rollPush } from './takedownBodies';
import { copBody, notACar, separate, spotFree } from './clearSpot';

/** No cops (a drive without a session). */
const NO_COPS: ReadonlySet<number> = new Set();

/** Seconds upside down (or fallen off the world) before the car puts itself back on its wheels. */
const STUCK_RESET = 2;

/** Input while held still (a run's countdown): nothing but the handbrake. */
const HOLD: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };

/** When driving ends, the map camera rises to this far behind and above the car. */
const EXIT_VIEW = { back: 70, up: 90 };

/** A direction on the ground turned by `a` (rad). */
const turned = (x: number, z: number, a: number): [number, number] => [x * Math.cos(a) - z * Math.sin(a), x * Math.sin(a) + z * Math.cos(a)];

export function Car({
  spec,
  spawn,
  onSpeed,
  cameraBlockers,
  ceilings,
  session,
  paused = false,
  findReset,
  bodyRef,
  reduceFlashing = false,
  roadLights,
  shades = false,
}: {
  spec: CarSpec;
  spawn: { position: Vec3; yaw: number };
  /** Called every frame with the forward speed (m/s). */
  onSpeed?: (speed: number) => void;
  /** The collider the chase camera keeps in front of (buildings and walls); anything if not given. */
  cameraBlockers?: RefObject<RapierCollider | null>;
  /** Decks and slabs overhead (the structures): under one close above, the camera comes in low; and keeps in front of them while it is. */
  ceilings?: RefObject<RapierCollider | null>;
  /** Shared with the HUD and the touch controls. */
  session?: DriveSession;
  /** The physics is stopped (loading, tablet, big map): the camera holds still too. */
  paused?: boolean;
  /** Where a reset puts the car (an open road nearby), given where it is (three.js space) and its map heading; null resets it in place. */
  findReset?: FindReset;
  /** Where to keep the car's rigid body, for others that need it (the breakaway props). */
  bodyRef?: RefObject<RapierRigidBody | null>;
  /** On a device set to reduce motion: a steady light bar and no blink after a reset. */
  reduceFlashing?: boolean;
  /** Where its lights on the road are drawn. */
  roadLights?: RoadLights;
  /** Buildings throw shadows (Medium and High): a car in one throws none of its own. */
  shades?: boolean;
}) {
  const gltf = useLoader(GLTFLoader, `${import.meta.env.BASE_URL}${spec.model}`);
  const model = useMemo(() => prepareCarModel(gltf.scene), [gltf]);
  const glow = useMemo(() => ({ red: 0, blue: 0 }), []);
  const shadow = useMemo(() => contactShadow(spec), [spec]);
  const sunShadow = useMemo(() => sunShadowMesh(), []);
  const around = useMemo(() => new CarSurroundings(), []);
  useEffect(
    () => () => {
      model.dispose();
      shadow.geometry.dispose();
      shadow.material.dispose();
      sunShadow.geometry.dispose();
      sunShadow.material.dispose();
    },
    [model, shadow, sunShadow],
  );

  const slot = useRoadLightSlot(roadLights);

  const own = useRef<RapierRigidBody>(null);
  const body = bodyRef ?? own;
  const { world, rapier } = useRapier();
  const sim = useRef({ vc: null as VehicleController | null, drive: newDriveState(), keys: { ...NO_KEYS }, held: { ...NO_KEYS }, reset: false, stuck: 0, time: 0, lastReset: -Infinity, roll: newCrashRoll(), carImpacts: 0, before: [0, 0] as [number, number], good: { x: spawn.position[0], y: spawn.position[1], z: spawn.position[2], heading: 0 } });
  const view = useRef({
    dir: [0, 1] as [number, number],
    placed: false,
    pull: 0,
    /** The side the camera swings round to for a wreck (0: none). */
    side: 0,
    clip: Infinity,
    low: 0,
    ceiling: Infinity,
    speed: 0,
    shake: 0,
    impacts: 0,
    body: STILL,
    upshifts: 0,
    pos: new Vector3(),
    quat: new Quaternion(),
    fwd: new Vector3(),
    toCamera: new Vector3(),
  });

  // The cops' pace goes by the car driven.
  useEffect(() => session?.setCar(spec), [session, spec]);

  // Chassis collider and the vehicle, once the rigid body exists.
  useEffect(() => {
    const b = body.current;
    if (!b) return;
    const s = sim.current;
    const collider = world.createCollider(chassisCollider(rapier, spec), b);
    const cabinDesc = cabinCollider(rapier, spec);
    const cabin = cabinDesc ? world.createCollider(cabinDesc, b) : null;
    const vc = world.createVehicleController(b);
    setupWheels(vc, spec);
    s.vc = vc;
    return () => {
      s.vc = null;
      world.removeVehicleController(vc);
      world.removeCollider(collider, false);
      if (cabin) world.removeCollider(cabin, false);
    };
  }, [world, rapier, spec, body]);

  // Leaving drive mode: lift the camera to an overview behind where the car stopped, so the
  // map view doesn't start inside a building.
  const get = useThree((s) => s.get);
  useEffect(() => {
    const v = view.current;
    const camera = get().camera as PerspectiveCamera;
    const fov = camera.fov;
    return () => {
      camera.fov = fov; // undo the speed widening
      camera.updateProjectionMatrix();
      if (!v.placed) return;
      camera.position.set(v.pos.x - v.dir[0] * EXIT_VIEW.back, v.pos.y + EXIT_VIEW.up, v.pos.z - v.dir[1] * EXIT_VIEW.back);
      camera.lookAt(v.pos);
    };
  }, [get]);

  // Keyboard: held keys drive, R puts the car back on its wheels.
  useEffect(() => {
    const s = sim.current;
    const down = (e: KeyboardEvent) => {
      const key = KEY_BINDINGS[e.code];
      if (key) {
        s.keys[key] = true;
        e.preventDefault(); // arrows and space would scroll the page
      } else if (e.code === 'KeyR') s.reset = true;
    };
    const up = (e: KeyboardEvent) => {
      const key = KEY_BINDINGS[e.code];
      if (key) s.keys[key] = false;
    };
    const release = () => Object.assign(s.keys, NO_KEYS);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', release);
    };
  }, []);

  useBeforePhysicsStep((w) => {
    const s = sim.current;
    const b = body.current;
    if (!s.vc || !b) return;
    const dt = w.timestep;
    const r = b.rotation();
    const at = b.translation();
    // Lost (not a number, or far off the map): straight back to where it last was fine, standing still.
    if (poseLost(at, r)) {
      const g = s.good;
      resetOnGround(w, rapier, b, spec, spawn.position[1] - restLift(spec), findReset?.(g.x, g.y, g.z, g.heading, spotFree(w, rapier, b)) ?? { x: g.x, y: g.y, z: g.z, yaw: yawForHeading(g.heading) });
      Object.assign(s, { lastReset: s.time, reset: false, stuck: 0, drive: { ...newDriveState(), gearbox: { ...s.drive.gearbox, gear: 1, shifting: 0 }, impacts: s.drive.impacts } });
      return;
    }
    Object.assign(s.good, { x: at.x, y: at.y, z: at.z, heading: headingOfDirection(2 * (r.x * r.z + r.w * r.y), 1 - 2 * (r.x * r.x + r.y * r.y)) });
    const upY = 1 - 2 * (r.x * r.x + r.z * r.z);
    s.stuck = upY < 0.3 || b.translation().y < -20 ? s.stuck + dt : 0;
    s.time += dt;
    if (session?.takeReset()) s.reset = true;
    const teleport = session?.takeTeleport();
    if (teleport) {
      // Somewhere else entirely (a run's start, a checkpoint): on the road there, standing still.
      resetOnGround(w, rapier, b, spec, spawn.position[1] - restLift(spec), { x: teleport.p[0], y: teleport.z, z: -teleport.p[1], yaw: yawForHeading(teleport.heading) });
      Object.assign(s, { lastReset: s.time, reset: false, stuck: 0, drive: { ...newDriveState(), gearbox: { ...s.drive.gearbox, gear: 1, shifting: 0 }, impacts: s.drive.impacts } });
    } else if (s.reset || s.stuck > STUCK_RESET) {
      // Not again while the last reset is still settling: spamming it can't stack anything.
      if (s.time - s.lastReset >= RESET.cooldown) {
        const t = b.translation();
        const heading = headingOfDirection(2 * (r.x * r.z + r.w * r.y), 1 - 2 * (r.x * r.x + r.y * r.y));
        resetOnGround(w, rapier, b, spec, spawn.position[1] - restLift(spec), findReset?.(t.x, t.y, t.z, heading, spotFree(w, rapier, b)) ?? undefined);
        Object.assign(s, { lastReset: s.time, drive: { ...newDriveState(), gearbox: { ...s.drive.gearbox, gear: 1, shifting: 0 }, impacts: s.drive.impacts } });
      }
      Object.assign(s, { reset: false, stuck: 0 });
    }
    // Sunk into another car (squeezed between cops, say): pushed back out. Only cars: props are knocked aside by the solver.
    separate(w, b, notACar(copBody(session?.copColliders ?? NO_COPS)));
    const keys = session ? mergeKeys(s.keys, session.touch, s.held) : s.keys;
    stepVehicle(s.vc, b, spec, s.drive, session?.hold ? HOLD : inputFromKeys(keys), dt);
    // In a Kamote Mode chase, a hard crash can roll the car (kamote/takedowns.ts).
    const roll = crashRollStep(s.roll, s.drive.impacts, s.drive.impact, s.drive.impactSide, s.drive.crashing);
    if (session?.bigHits) rollPush(b, roll);
    // A crash the player drove into a traffic or parked car: Kamote Mode's reckless driving,
    // and a parked car hit hard into its side rolls (traffic rolls in trafficBodies.ts `knock`).
    if (s.drive.impacts > s.carImpacts) {
      const hit = droveIntoCar(w, b, s.before);
      if (hit && session) countCarHit(session);
      if (hit?.userData === PARKED_BODY) {
        const v = hit.linvel();
        knockOver(hit, s.before[0] - v.x, s.before[1] - v.z);
      }
    }
    s.carImpacts = s.drive.impacts;
    const v = b.linvel();
    [s.before[0], s.before[1]] = [v.x, v.z];
  });

  useFrame((state, frameDt) => {
    const vc = sim.current.vc;
    if (!vc) return;
    // Paused, everything holds still (after the first frame, which places the camera).
    if (paused && view.current.placed) return;
    // A long gap (coming back from a pause, a slow frame) isn't time to catch up on.
    const dt = Math.min(frameDt, 0.1) * (session?.pace ?? 1);
    // Wheels: suspension travel, steering, spin.
    spec.wheels.forEach((w, i) => {
      const node = model.wheels[w.name];
      node.position.y = wheelHardPoint(spec, w)[1] - (vc.wheelSuspensionLength(i) ?? spec.tuning.suspensionRest);
      node.rotation.set(vc.wheelRotation(i) ?? 0, vc.wheelSteering(i) ?? 0, 0);
    });

    // Blinking for a moment after a reset (not with reduced motion: a time before the reset shows the car).
    blinkAfterReset(model, reduceFlashing ? -1 : sim.current.time - sim.current.lastReset);
    if (spec.sirens) updateSirens(model, sirenGlow(state.clock.elapsedTime, reduceFlashing ? 'steady' : 'flash', glow));

    const v = view.current;
    const drive = sim.current.drive;
    model.root.getWorldPosition(v.pos);
    model.root.getWorldQuaternion(v.quat);
    v.fwd.set(0, 0, 1).applyQuaternion(v.quat);
    const speed = vc.currentVehicleSpeed();

    // Body lean from acceleration, with a nose-down kick at each upshift.
    v.body = stepBody(v.body, drive.accel.forward, drive.accel.left, dt);
    if (drive.gearbox.upshifts > v.upshifts) v.body = kick(v.body);
    v.upshifts = drive.gearbox.upshifts;
    poseBody(model, v.body.pitch, v.body.roll);

    // Chase camera: snaps behind the car the first time, then its direction trails the
    // car's; its distance eases with the car's acceleration, and the view widens with a
    // smoothed speed (so a crash doesn't yank it). A crash shakes it instead.
    const first = !v.placed;
    // (Wrecked: from where it was, not after the car spinning round.)
    const swing = wreckView(session?.crash ?? null);
    if (!session?.crash?.hit) v.dir = first ? turnToward(v.dir, [v.fwd.x, v.fwd.z], 1) : turnToward(v.dir, [v.fwd.x, v.fwd.z], damp(CHASE.turnRate, dt));
    v.pull += (cameraPull(drive.accel.forward) - v.pull) * (first ? 1 : damp(CHASE.pullRate, dt));
    v.speed += (Math.abs(speed) - v.speed) * (first ? 1 : damp(CHASE.speedRate, dt));
    if (drive.impacts > v.impacts || drive.crashing) v.shake = Math.max(v.shake, crashShake(drive.impact));
    v.impacts = drive.impacts;
    v.shake *= 1 - damp(CHASE.shakeDecay, dt);
    v.placed = true;
    // Looking back: the same view turned round (the camera's own direction keeps trailing the car's).
    const s = sim.current;
    let [lx, lz] = viewDirection(v.dir, !swing && (s.keys.lookBack || (session?.touch.lookBack ?? false)));
    if (swing > 0) {
      // Round to the side with more room.
      if (!v.side) {
        const room = [1, -1].map((side) => {
          const [x, z] = turned(lx, lz, side * WRECK_VIEW.turn);
          return world.castRay(new rapier.Ray({ x: v.pos.x, y: v.pos.y + CHASE.focusHeight, z: v.pos.z }, { x: -x, y: 0, z: -z }), 14, true, undefined, undefined, undefined, undefined, (c) => c.handle === cameraBlockers?.current?.handle)?.timeOfImpact ?? 14;
        });
        v.side = room[0] >= room[1] ? 1 : -1;
      }
      [lx, lz] = turned(lx, lz, v.side * WRECK_VIEW.turn * swing);
    } else v.side = 0;
    let cam = chaseView([v.pos.x, v.pos.y, v.pos.z], lx, lz, v.speed, v.pull);
    // Under a low ceiling (a parking deck's slab over the car or over where the camera would
    // be): in close and low, under it.
    const overhead = ceilings?.current;
    const own = body.current ?? undefined;
    let ceiling = Infinity;
    if (overhead) {
      for (const [x, z] of [
        [v.pos.x, v.pos.z],
        [cam.position[0], cam.position[2]],
      ]) {
        const up = world.castRay(new rapier.Ray({ x, y: v.pos.y + LOW_CEILING.from, z }, { x: 0, y: 1, z: 0 }), LOW_CEILING.probe, true, undefined, undefined, undefined, own, (c) => c.handle === overhead.handle);
        if (up) ceiling = Math.min(ceiling, v.pos.y + LOW_CEILING.from + up.timeOfImpact - DECK.slab);
      }
    }
    if (ceiling < Infinity) v.ceiling = ceiling;
    v.low += ((ceiling < Infinity ? 1 : 0) - v.low) * (first ? 1 : damp(LOW_CEILING.rate, dt));
    if (v.low > 0.001) cam = lowCeilingView(cam, [v.pos.x, v.pos.y, v.pos.z], lx, lz, v.ceiling, v.low);
    // Under a deck the car takes the parking's light, not the sun's.
    setCarIndoor(model.shell, v.low);
    // Keep buildings and walls from coming between the car and the camera (thin posts and
    // overhead decks don't count: the camera passing a tree trunk looks fine, snapping in front of it didn't).
    // Under a low ceiling, the decks and ramps count too.
    const from = { x: v.pos.x, y: v.pos.y + CHASE.focusHeight, z: v.pos.z };
    const to = { x: cam.position[0] - from.x, y: cam.position[1] - from.y, z: cam.position[2] - from.z };
    const reach = Math.hypot(to.x, to.y, to.z);
    const full = reach * (1 + (WRECK_VIEW.far - 1) * swing);
    const dir = { x: to.x / reach, y: to.y / reach, z: to.z / reach };
    const blockers = cameraBlockers?.current;
    const decks = v.low > 0.5 ? overhead : undefined;
    const hit = world.castRay(new rapier.Ray(from, dir), full, true, undefined, undefined, undefined, own, blockers ? (c) => c.handle === blockers.handle || c.handle === decks?.handle : undefined);
    v.clip = clipDistance(Math.min(v.clip, full), hit ? hit.timeOfImpact : null, full, dt);
    const camera = state.camera as PerspectiveCamera;
    const [sx, sy] = shakeOffset(v.shake, state.clock.elapsedTime);
    camera.position.set(from.x + dir.x * v.clip - dir.z * sx, from.y + dir.y * v.clip + sy + compressedLift(v.clip), from.z + dir.z * v.clip + dir.x * sx);
    camera.lookAt(...cam.lookAt);
    const fov = speedFov(v.speed);
    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    // The map controls stay mounted while driving and turn the camera toward their target on
    // every frame, enabled or not. Their target is the point the chase camera looks at, so
    // that turn changes nothing; it was the car's origin, and once paused (this frame no
    // longer running) the camera tipped down toward the wheels. The target also centers the
    // sun's shadows and the prop distances.
    const controls = state.controls as unknown as { target?: Vector3 } | null;
    controls?.target?.set(...cam.lookAt);

    // Contact shadow on the ground under the wheels that touch it.
    let y = 0;
    let n = 0;
    for (let i = 0; i < spec.wheels.length; i++) {
      if (!vc.wheelIsInContact(i)) continue;
      y += vc.wheelContactPoint(i)?.y ?? 0;
      n++;
    }
    placeShadow(shadow, v.pos.x, n > 0 ? y / n : null, v.pos.z, Math.atan2(v.fwd.x, v.fwd.z));
    // And its shadow from the sun, beside it (not in the sun's shadow map, which lags behind a moving car).
    around.update(rapier, cameraBlockers, v.pos.x, n > 0 ? y / n : v.pos.y, v.pos.z, v.fwd.x, v.fwd.z, spec.halfExtents[2], lampsOn(), shades, Math.min(dt, 0.1));
    placeSunShadow(sunShadow, v.pos.x, n > 0 ? y / n : null, v.pos.z, Math.atan2(v.fwd.x, v.fwd.z), spec, around.sun);
    // Backing up: reverse lights on, and no brake lights (the brake key is also reverse).
    // Hiding in a parking deck's bay: lights off.
    const dark = session?.lightsOff ?? false;
    const reversing = speed < -0.3 && !dark;
    const braking = drive.braking && !reversing && !dark;
    setBrakeLights(model, braking);
    setReverseLights(model, reversing);
    // Standing still at night, a foot is on the brake.
    roadLights?.set(slot.current, { x: v.pos.x, z: v.pos.z, fx: v.fwd.x, fz: v.fwd.z, half: spec.halfExtents[2], ground: n > 0 ? y / n : null, braking: braking || Math.abs(speed) < 0.5, walls: around.walls, dark, siren: spec.sirens ? glow : undefined }, dt);
    v.toCamera.copy(camera.position).sub(v.pos).normalize();
    const facing = dark ? 0 : v.fwd.dot(v.toCamera);
    updateHalos(model, braking, -facing, facing, reversing);
    if (session) writeCar(session, v.pos, v.fwd, speed, drive);
    onSpeed?.(speed);
  });

  return (
    <>
      <RigidBody
        ref={body}
        colliders={false}
        position={spawn.position}
        rotation={[0, spawn.yaw, 0]}
        canSleep={false}
        ccd
        angularDamping={spec.tuning.angularDamping}
        linearDamping={spec.tuning.linearDamping}
      >
        <primitive object={model.root} />
      </RigidBody>
      <primitive object={shadow} />
      <primitive object={sunShadow} />
    </>
  );
}

/** Where the car is and what it's doing, for the HUD and the runs (map space). */
function writeCar(session: DriveSession, pos: Vector3, fwd: Vector3, speed: number, drive: DriveState) {
  const c = session.car;
  c.x = pos.x;
  c.y = -pos.z;
  c.height = pos.y;
  c.heading = headingOfDirection(fwd.x, fwd.z);
  c.speed = speed;
  c.accel = drive.accel.forward;
  c.drifting = drive.drifting;
  c.impacts = drive.impacts;
  c.impact = drive.impact;
  c.crashing = drive.crashing;
  c.placed = true;
}

/**
 * The traffic or parked car (a body marked car/parked.ts `isCarBody`) the car just crashed
 * into by driving into it, if any: touching it, having come at it (its velocity going into
 * the last step, `before`, three.js x and z, pointing its way) faster than
 * `KAMOTE.carHitKmh`. Being hit doesn't count.
 */
function droveIntoCar(world: ReturnType<typeof useRapier>['world'], body: RapierRigidBody, before: [number, number]): RapierRigidBody | null {
  if (Math.hypot(before[0], before[1]) * 3.6 < KAMOTE.carHitKmh) return null;
  const p = body.translation();
  let hit: RapierRigidBody | null = null;
  for (let i = 0; i < body.numColliders() && !hit; i++) {
    const own = body.collider(i);
    world.contactPairsWith(own, (other) => {
      const parent = other.parent();
      if (hit || !parent || !isCarBody(parent.userData)) return;
      let touching = false;
      world.contactPair(own, other, (m) => {
        if (m.numSolverContacts() > 0) touching = true;
      });
      const o = parent.translation();
      if (touching && before[0] * (o.x - p.x) + before[1] * (o.z - p.z) > 0) hit = parent;
    });
  }
  return hit;
}

/** A crash of the player's into a traffic or parked car (kamote/violations.ts reckless driving). */
function countCarHit(session: DriveSession) {
  session.car.carHits++;
}
