/**
 * The player's car: the model on a Rapier rigid body driven by the new car model
 * (physics/playerCar.ts: suspension, tires, drivetrain, drift; `?oldphysics` drives the old
 * ray-cast vehicle, src/car/vehicle.ts, for one round of comparing, and a cop driven for
 * testing always does), keyboard input, the chase camera (turned round while L or the touch
 * BACK button is held; livelier on the new physics, car/chaseCamera.ts `LIVELY`), the contact
 * shadow, brake lights and lamp halos, the body's drawn jolt at each upshift, and on the old
 * physics its drawn pitch and roll too (the new one pitches and rolls for real).
 *
 * Physics steps at a fixed 60 Hz (Drive.tsx); before each step the car model (or
 * `stepVehicle`) turns the keys into what the wheels do. The rendered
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
import type { Ball } from '@dimforge/rapier3d-compat';
import { useFrame, useLoader, useThree } from '@react-three/fiber';
import { RigidBody, useBeforePhysicsStep, useRapier, type RapierCollider, type RapierRigidBody } from '@react-three/rapier';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { Quaternion, Vector3, type PerspectiveCamera } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { kick, STILL, stepBody, stepPlayerBody } from '../car/bodyMotion';
import { ARCH_ROOM, seatBody } from '../car/archRoom';
import { CHASE, cameraPull, chaseView, clipDistance, compressedLift, crashShake, damp, fadePunch, livelyFov, livelyPull, LIVELY, livelyView, LOW_CEILING, lowCeilingView, punchFor, RISE, riseOver, roomFor, roomier, shakeOffset, shiftIn, speedFov, stepBounce, stepRise, stepTilt, turnToward, viewDirection, type Spring, type Vec3 } from '../car/chaseCamera';
import { GameCar, NEW_LIFT, playerHandling } from '../physics/playerCar';
import { OLD_PHYSICS } from './physicsChoice';
import { hillAt } from '../geometry/hills';
import { DECK } from '../geometry/parkingDecks';
import { inputFromKeys, KEY_BINDINGS, NO_KEYS, type DriveInput } from '../car/controls';
import { Nitro, NitroView, PIPES, type NitroKit } from '../car/nitro';
import { headingOfDirection, yawForHeading } from '../car/spawn';
import { sirenGlow } from '../car/sirens';
import { restLift, wheelHardPoint, type CarSpec } from '../car/spec';
import { cabinCollider, chassisCollider, newDriveState, poseLost, resetOnGround, RESET, setupWheels, stepVehicle, type DriveState, type FindReset, type VehicleController } from '../car/vehicle';
import { crashRollStep, newCrashRoll, TAKEDOWN, WRECK_VIEW, wreckView } from '../kamote/takedowns';
import { KAMOTE } from '../kamote/violations';
import { CLOSE_PASS, ClosePass, PassWatch, type PassedCar } from '../car/closePass';
import { isCarBody, PARKED_BODY } from '../car/parked';
import { setCarIndoor } from './carShine';
import { blinkAfterReset, contactShadow, placeShadow, placeSunShadow, poseBody, poseCaliper, prepareCarModel, setBrakeLights, setReverseLights, sitOnRoad, sunShadowMesh, updateHalos, updateSirens } from './carModel';
import { CarSurroundings } from './carSurroundings';
import { WEATHER } from './weather';
import { lampsOn } from './lightMaterials';
import { mergeKeys, type DriveSession } from './driveSession';
import type { CarFx, Scrape } from './carFx';
import { scrapesOf } from './scrapes';
import type { NitroFx } from './nitroFx';
import type { RoadLights } from './roadLights';
import { useRoadLightSlot } from './useRoadLightSlot';
import { knockOver, rollPush } from './takedownBodies';
import { copBody, notACar, separate, spotFree } from './clearSpot';

/** On the new physics the drawn lean is this share of the old car's (the body also pitches and rolls for real, about a degree). */
const NEW_LEAN = 0.8;

/** No cops (a drive without a session). */
const NO_COPS: ReadonlySet<number> = new Set();

/** A deck or a flyover this far up (m) still keeps the rain off the car. */
const RAIN_COVER = 16;

/** Seconds upside down (or fallen off the world) before the car puts itself back on its wheels. */
const STUCK_RESET = 2;

/** Input while held still (a run's countdown): nothing but the handbrake. */
const HOLD: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };

/** When driving ends, the map camera rises to this far behind and above the car. */
const EXIT_VIEW = { back: 70, up: 90 };

/** A direction on the ground turned by `a` (rad). */
const turned = (x: number, z: number, a: number): [number, number] => [x * Math.cos(a) - z * Math.sin(a), x * Math.sin(a) + z * Math.cos(a)];

/** What counts as a car for the camera (kg), not a cone or a knocked-over sign. */
const CAR_MASS = 400;
const NO_TURN = { x: 0, y: 0, z: 0, w: 1 };

export function Car({
  spec,
  spawn,
  onSpeed,
  cameraBlockers,
  ground,
  ceilings,
  flyovers,
  indoors,
  session,
  paused = false,
  findReset,
  bodyRef,
  reduceFlashing = false,
  roadLights,
  shades = false,
  nitro = null,
}: {
  spec: CarSpec;
  spawn: { position: Vec3; yaw: number };
  /** Called every frame with the forward speed (m/s). */
  onSpeed?: (speed: number) => void;
  /** The collider the chase camera keeps in front of (buildings and walls); anything if not given. */
  cameraBlockers?: RefObject<RapierCollider | null>;
  /** The ground where it isn't flat (the cut at C5): with the flat ground, on the same body, the camera stays over it. */
  ground?: RefObject<RapierCollider | null>;
  /** Decks and slabs overhead (the structures): under one close above, the camera comes in low; and keeps in front of them while it is. */
  ceilings?: RefObject<RapierCollider | null>;
  /** The flyovers' asphalt, overhead just the same. */
  flyovers?: RefObject<RapierCollider | null>;
  /** Whether a spot (three.js space, the car's base) is inside a parking building: no rain there. */
  indoors?: (x: number, y: number, z: number) => boolean;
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
  /** Its nitro, if it has any (car/nitro.ts). */
  nitro?: NitroKit | null;
}) {
  const gltf = useLoader(GLTFLoader, `${import.meta.env.BASE_URL}${spec.model}`);
  const handling = useMemo(() => (OLD_PHYSICS ? null : playerHandling(spec)), [spec]);
  const model = useMemo(() => sitOnRoad(prepareCarModel(gltf.scene), handling ? spec : null), [gltf, spec, handling]);
  const glow = useMemo(() => ({ red: 0, blue: 0 }), []);
  const room = useMemo(() => roomFor(spec), [spec]);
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

  // Nitro: the tank and its camera, and its effects, downloaded only for a car that has it (their shaders made at once).
  const burn = useRef<{ tank: Nitro; view: NitroView; fx: NitroFx | null; eye: Vector3 } | null>(null);
  const get = useThree((s) => s.get);
  useEffect(() => {
    if (!nitro || !handling) return;
    const own = { tank: new Nitro(nitro), view: new NitroView(), fx: null as NitroFx | null, eye: new Vector3() };
    burn.current = own;
    void import('./nitroFx')
      .then(({ NitroFx }) => {
        if (burn.current !== own) return;
        const wheels = spec.wheels.filter((w) => !w.front).map((w) => model.wheels[w.name]);
        const fx = new NitroFx(model.body, PIPES[spec.id] ?? [], wheels, reduceFlashing);
        const { gl, scene, camera } = get();
        scene.add(fx.world);
        gl.compile(fx.world, camera, scene);
        gl.compile(fx.onCar, camera, scene);
        own.fx = fx;
      })
      // Didn't download: it drives the same, it only shows less.
      .catch(() => {});
    return () => {
      burn.current = null;
      own.fx?.dispose();
    };
  }, [nitro, handling, spec, model, reduceFlashing, get]);

  // Tire marks, tire smoke, the backfire and the sparks (carFx.ts).
  const pushed = useRef<CarFx | null>(null);
  const touches = useRef<Scrape[]>([]);
  useEffect(() => {
    if (!handling) return;
    let live = true;
    void import('./carFx')
      .then(({ CarFx, BACKFIRE }) => {
        if (!live) return;
        const car = () => sim.current.car;
        const wheels = spec.wheels.map((w, i) => ({ node: model.wheels[w.name], front: w.front, contact: () => car()?.model.wheels[i].contact ?? false, slipping: () => car()?.model.wheels[i].slipping ?? false, ground: () => car()?.model.contactY[i] ?? null }));
        const fx = new CarFx(model.body, wheels, PIPES[spec.id] ?? [], BACKFIRE[spec.id] ?? 0, [spec.halfExtents[0], spec.halfExtents[2]], reduceFlashing);
        const { gl, scene, camera } = get();
        scene.add(fx.world);
        gl.compile(fx.world, camera, scene);
        gl.compile(fx.onCar, camera, scene);
        pushed.current = fx;
      })
      .catch(() => {});
    return () => {
      live = false;
      pushed.current?.dispose();
      pushed.current = null;
    };
  }, [handling, spec, model, reduceFlashing, get]);

  const slot = useRoadLightSlot(roadLights);

  const own = useRef<RapierRigidBody>(null);
  const body = bodyRef ?? own;
  const { world, rapier } = useRapier();
  const sim = useRef({ vc: null as VehicleController | null, car: null as GameCar | null, drive: newDriveState(), keys: { ...NO_KEYS }, held: { ...NO_KEYS }, reset: false, stuck: 0, time: 0, gas: 0, braked: 0, pulled: false, lastReset: -Infinity, roll: newCrashRoll(), carImpacts: 0, before: [0, 0] as [number, number], good: { x: spawn.position[0], y: spawn.position[1], z: spawn.position[2], heading: 0 } });
  const ball = useRef<Ball | null>(null);
  const view = useRef({
    dir: [0, 1] as [number, number],
    placed: false,
    pull: 0,
    /** The side the camera swings round to for a wreck (0: none). */
    side: 0,
    clip: Infinity,
    rise: 0,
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
    // The livelier camera's (new physics): the height spring, the crash punch, the lean, the last upshift's time.
    height: { y: 0, v: 0 } as Spring,
    punch: 0,
    tilt: 0,
    // Cars going by close: the last one's nudge, and the watch for the next.
    pass: new ClosePass(),
    watch: new PassWatch(),
    shiftAt: -9,
    revs: 0,
    time: 0,
  });

  // The cops' pace goes by the car driven.
  useEffect(() => session?.setCar(spec), [session, spec]);

  // Chassis collider and the vehicle, once the rigid body exists.
  useEffect(() => {
    const b = body.current;
    if (!b) return;
    const s = sim.current;
    if (handling) {
      const car = new GameCar(rapier, world, b, handling);
      // The spawn's height is for the old car, which sags below its origin: the new one stands on it.
      const at = b.translation();
      b.setTranslation({ x: at.x, y: at.y - restLift(spec) + NEW_LIFT, z: at.z }, true);
      s.car = car;
      s.drive = car.drive;
      return () => {
        s.car = null;
        car.dispose(world);
      };
    }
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
  }, [world, rapier, spec, body, handling]);

  // Leaving drive mode: lift the camera to an overview behind where the car stopped, so the
  // map view doesn't start inside a building.
  useEffect(() => {
    const v = view.current;
    const camera = get().camera as PerspectiveCamera;
    const fov = camera.fov;
    return () => {
      camera.fov = fov; // undo the speed widening
      camera.updateProjectionMatrix();
      if (!v.placed) return;
      camera.position.set(v.pos.x - v.dir[0] * EXIT_VIEW.back, v.pos.y + EXIT_VIEW.up, v.pos.z - v.dir[1] * EXIT_VIEW.back);
      camera.position.y += hillAt(camera.position.x, -camera.position.z);
      camera.lookAt(v.pos.x, v.pos.y + hillAt(v.pos.x, -v.pos.z), v.pos.z);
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
    if ((!s.vc && !s.car) || !b) return;
    const dt = w.timestep;
    const lift = s.car ? NEW_LIFT : restLift(spec);
    // After the car is put somewhere: its state cleared (the crash count kept).
    const cleared = () => {
      if (s.car) {
        s.car.reset();
        s.drive = s.car.drive;
      } else s.drive = { ...newDriveState(), gearbox: { ...s.drive.gearbox, gear: 1, shifting: 0 }, impacts: s.drive.impacts };
    };
    const r = b.rotation();
    const at = b.translation();
    // Lost (not a number, or far off the map): straight back to where it last was fine, standing still.
    if (poseLost(at, r)) {
      const g = s.good;
      resetOnGround(w, rapier, b, spec, spawn.position[1] - restLift(spec), findReset?.(g.x, g.y, g.z, g.heading, spotFree(w, rapier, b)) ?? { x: g.x, y: g.y, z: g.z, yaw: yawForHeading(g.heading) }, lift);
      Object.assign(s, { lastReset: s.time, reset: false, stuck: 0 });
      cleared();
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
      resetOnGround(w, rapier, b, spec, spawn.position[1] - restLift(spec), { x: teleport.p[0], y: teleport.z, z: -teleport.p[1], yaw: yawForHeading(teleport.heading) }, lift);
      Object.assign(s, { lastReset: s.time, reset: false, stuck: 0 });
      cleared();
      burn.current?.tank.fill();
    } else if (s.reset || s.stuck > STUCK_RESET) {
      // Not again while the last reset is still settling: spamming it can't stack anything.
      if (s.time - s.lastReset >= RESET.cooldown) {
        const t = b.translation();
        const heading = headingOfDirection(2 * (r.x * r.z + r.w * r.y), 1 - 2 * (r.x * r.x + r.y * r.y));
        resetOnGround(w, rapier, b, spec, spawn.position[1] - restLift(spec), findReset?.(t.x, t.y, t.z, heading, spotFree(w, rapier, b)) ?? undefined, lift);
        s.lastReset = s.time;
        cleared();
      }
      Object.assign(s, { reset: false, stuck: 0 });
    }
    // Sunk into another car (squeezed between cops, say): pushed back out. Only cars: props are knocked aside by the solver.
    separate(w, b, notACar(copBody(session?.copColliders ?? NO_COPS)));
    const keys = session ? mergeKeys(s.keys, session.touch, s.held) : s.keys;
    const input = session?.hold ? HOLD : inputFromKeys(keys);
    const tank = burn.current?.tank;
    if (s.car && tank) {
      tank.step(dt, keys.nitro, s.car.speed(), input.brake > 0 || input.handbrake || s.drive.drifting);
      // Burning is full gas.
      if (tank.burning) input.throttle = 1;
      s.car.model.boost = tank.boost();
    }
    [s.gas, s.braked, s.pulled] = [input.throttle, input.brake, input.handbrake];
    if (s.car) s.car.step(input, dt);
    else if (s.vc) stepVehicle(s.vc, b, spec, s.drive, input, dt);
    if (s.car && pushed.current) pushed.current.scrape(scrapesOf(w, b, s.car.colliders, touches.current), dt, s.drive.impacts > s.carImpacts);
    // In a Kamote Mode chase, a hard crash can roll the car (kamote/takedowns.ts).
    const roll = crashRollStep(s.roll, s.drive.impacts, s.drive.impact, s.drive.impactSide, s.drive.crashing);
    if (session?.bigHits) rollPush(b, roll * (s.car ? TAKEDOWN.newRoll : 1));
    // A crash the player drove into a traffic or parked car: Kamote Mode's reckless driving,
    // and on the old physics a parked car hit hard into its side rolls (on the new, hitCar.ts does it).
    if (s.drive.impacts > s.carImpacts) {
      const hit = droveIntoCar(w, b, s.before);
      if (hit && session) countCarHit(session);
      if (hit?.userData === PARKED_BODY && !s.car) {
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
    const car = sim.current.car;
    if (!vc && !car) return;
    // Paused, everything holds still (after the first frame, which places the camera).
    if (paused && view.current.placed) return;
    // A long gap (coming back from a pause, a slow frame) isn't time to catch up on.
    const dt = Math.min(frameDt, 0.1) * (session?.pace ?? 1);
    // Wheels: suspension travel, steering, spin.
    spec.wheels.forEach((w, i) => {
      const node = model.wheels[w.name];
      if (car) {
        const d = car.wheel(i);
        node.position.y = d.y;
        node.rotation.set(d.spin, d.steer, 0);
      } else if (vc) {
        node.position.y = wheelHardPoint(spec, w)[1] - (vc.wheelSuspensionLength(i) ?? spec.tuning.suspensionRest);
        node.rotation.set(vc.wheelRotation(i) ?? 0, vc.wheelSteering(i) ?? 0, 0);
      }
      poseCaliper(model, w.name);
    });

    // Blinking for a moment after a reset (not with reduced motion: a time before the reset shows the car).
    blinkAfterReset(model, reduceFlashing ? -1 : sim.current.time - sim.current.lastReset);
    if (spec.sirens) updateSirens(model, sirenGlow(state.clock.elapsedTime, reduceFlashing ? 'steady' : 'flash', glow));

    const v = view.current;
    const drive = sim.current.drive;
    model.root.getWorldPosition(v.pos);
    model.root.getWorldQuaternion(v.quat);
    v.fwd.set(0, 0, 1).applyQuaternion(v.quat);
    const speed = car ? car.speed() : vc!.currentVehicleSpeed();

    // The body's drawn lean from acceleration, and the jolt at each upshift. The new physics leans the body for real a little too, so it draws a bit less (`NEW_LEAN`).
    const lean = car ? NEW_LEAN : 1;
    v.body = car ? stepPlayerBody(v.body, drive.accel.forward * lean, drive.accel.left, dt) : stepBody(v.body, drive.accel.forward * lean, drive.accel.left * lean, dt);
    if (drive.gearbox.upshifts > v.upshifts) {
      v.body = kick(v.body);
      if (car && v.placed && Math.abs(speed) > 3) {
        v.shiftAt = v.time;
        pushed.current?.shifted(v.revs, sim.current.gas);
      }
    }
    // Never down onto its own wheels: they'd come up through the hood.
    const seat = car
      ? seatBody((ARCH_ROOM as Partial<Record<string, [number, number]>>)[spec.id], spec.wheels.map((w) => ({ x: w.x, z: w.z, front: w.front, up: model.wheels[w.name].position.y - spec.wheelY })), v.body.pitch, v.body.roll)
      : { pitch: v.body.pitch, roll: v.body.roll, up: 0 };
    poseBody(model, seat.pitch, seat.roll, seat.up);
    v.upshifts = drive.gearbox.upshifts;
    if (car) v.revs = car.revs();
    v.time += dt;

    // Chase camera: snaps behind the car the first time, then its direction trails the
    // car's; its distance eases with the car's acceleration, and the view widens with a
    // smoothed speed (so a crash doesn't yank it). A crash shakes it instead.
    const first = !v.placed;
    // (Wrecked: from where it was, not after the car spinning round.)
    const swing = wreckView(session?.crash ?? null);
    if (!session?.crash?.hit) v.dir = first ? turnToward(v.dir, [v.fwd.x, v.fwd.z], 1) : turnToward(v.dir, [v.fwd.x, v.fwd.z], damp(CHASE.turnRate, dt));
    v.pull += ((car ? livelyPull : cameraPull)(drive.accel.forward) - v.pull) * (first ? 1 : damp(CHASE.pullRate, dt));
    v.speed += (Math.abs(speed) - v.speed) * (first ? 1 : damp(CHASE.speedRate, dt));
    if (drive.impacts > v.impacts || drive.crashing) {
      v.shake = Math.max(v.shake, crashShake(drive.impact));
      if (car) v.punch = Math.max(v.punch, punchFor(drive.impact));
    }
    v.impacts = drive.impacts;
    v.shake *= 1 - damp(CHASE.shakeDecay, dt);
    v.punch = fadePunch(v.punch, dt);
    v.height = first ? { y: v.pos.y, v: 0 } : stepBounce(v.height, v.pos.y, dt);
    v.tilt = car && !first ? stepTilt(v.tilt, drive.accel.left, dt) : 0;
    v.placed = true;
    v.pass.step(dt);
    if (car && body.current) {
      const by = v.watch.look(carsBeside(world, rapier, body.current, v.fwd), [spec.halfExtents[2], spec.halfExtents[0]], speed);
      if (by) v.pass.by(by.side, by.strength);
    }
    if (session) session.passing = v.pass.blur;
    const nitroView = burn.current?.view;
    nitroView?.step(dt, burn.current!.tank.burning, burn.current!.tank.burns);
    // Looking back: the same view turned round (the camera's own direction keeps trailing the car's).
    const s = sim.current;
    const back = !swing && (s.keys.lookBack || (session?.touch.lookBack ?? false));
    if (session) session.looksBack = back;
    let [lx, lz] = viewDirection(v.dir, back);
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
    // New physics: the livelier view, on a soft spring over the car's height, in a little at each upshift and on a crash.
    let cam = car ? livelyView([v.pos.x, v.height.y, v.pos.z], lx, lz, v.speed, v.pull - shiftIn(v.time - v.shiftAt) - v.punch + (nitroView?.back(livelyFov(v.speed)) ?? 0)) : chaseView([v.pos.x, v.pos.y, v.pos.z], lx, lz, v.speed, v.pull);
    cam = roomier(cam, lx, lz, room);
    // Under a low ceiling (a parking deck's slab over the car or over where the camera would
    // be): in close and low, under it.
    const overhead = ceilings?.current;
    const above = flyovers?.current;
    const own = body.current ?? undefined;
    let ceiling = Infinity;
    if (overhead) {
      for (const [x, z] of [
        [v.pos.x, v.pos.z],
        [cam.position[0], cam.position[2]],
      ]) {
        const up = world.castRay(new rapier.Ray({ x, y: v.pos.y + LOW_CEILING.from, z }, { x: 0, y: 1, z: 0 }), LOW_CEILING.probe, true, undefined, undefined, undefined, own, (c) => c.handle === overhead.handle || c.handle === above?.handle);
        if (up) ceiling = Math.min(ceiling, v.pos.y + LOW_CEILING.from + up.timeOfImpact - DECK.slab);
      }
    }
    // And whether a flyover or a deck keeps the rain off.
    if (WEATHER.cloud > 0 || WEATHER.wet > 0) {
      const cover = overhead && world.castRay(new rapier.Ray({ x: v.pos.x, y: v.pos.y + LOW_CEILING.from, z: v.pos.z }, { x: 0, y: 1, z: 0 }), RAIN_COVER, true, undefined, undefined, undefined, own, (c) => c.handle === overhead.handle || c.handle === above?.handle);
      const inside = indoors?.(v.pos.x, v.pos.y, v.pos.z) ?? false;
      WEATHER.roof += ((cover || inside ? 1 : 0) - WEATHER.roof) * damp(LOW_CEILING.rate, dt);
      WEATHER.inside += ((inside ? 1 : 0) - WEATHER.inside) * damp(LOW_CEILING.rate * 2, dt);
      if (WEATHER.inside < 0.02 || WEATHER.inside > 0.98) WEATHER.inside = Math.round(WEATHER.inside);
    }
    if (ceiling < Infinity) v.ceiling = ceiling;
    v.low += ((ceiling < Infinity ? 1 : 0) - v.low) * (first ? 1 : damp(LOW_CEILING.rate, dt));
    if (v.low > 0.001) cam = lowCeilingView(cam, [v.pos.x, v.pos.y, v.pos.z], lx, lz, v.ceiling, v.low, room);
    // Under a deck the car takes the parking's light, not the sun's.
    setCarIndoor(model.shell, v.low);
    // Keep buildings and walls from coming between the car and the camera (thin posts and
    // overhead decks don't count: the camera passing a tree trunk looks fine, snapping in front of it didn't).
    // Under a low ceiling, the decks and ramps count too.
    const from = { x: v.pos.x, y: v.pos.y + CHASE.focusHeight, z: v.pos.z };
    // Over another car behind, or the earth it's driving down, not through it.
    const base = cameraBlockers?.current?.parent()?.handle;
    const low = (c: RapierCollider) => {
      const b = c.parent();
      if (!b) return false;
      if (b.isFixed()) return c.handle === ground?.current?.handle || (b.handle === base && c.shape.type === rapier.ShapeType.Cuboid);
      return b.isKinematic() || b.mass() > CAR_MASS;
    };
    const way = [cam.position[0] - from.x, cam.position[1] - from.y, cam.position[2] - from.z];
    const clear = (up: number) => world.castShape(from, NO_TURN, { x: way[0], y: way[1] + up, z: way[2] }, (ball.current ??= new rapier.Ball(RISE.ball)), 0, 1, true, undefined, undefined, undefined, own, low) === null;
    v.rise = stepRise(first ? 0 : v.rise, v.low > 0.3 ? 0 : riseOver((up) => !clear(up)), dt);
    if (v.rise > 0.005) cam = { ...cam, position: [cam.position[0], cam.position[1] + v.rise, cam.position[2]] };
    const to = { x: cam.position[0] - from.x, y: cam.position[1] - from.y, z: cam.position[2] - from.z };
    const reach = Math.hypot(to.x, to.y, to.z);
    const full = reach * (1 + (WRECK_VIEW.far - 1) * swing);
    const dir = { x: to.x / reach, y: to.y / reach, z: to.z / reach };
    const blockers = cameraBlockers?.current;
    const decks = v.low > 0.5 ? overhead : undefined;
    const hit = world.castRay(new rapier.Ray(from, dir), full, true, undefined, undefined, undefined, own, blockers ? (c) => c.handle === blockers.handle || c.handle === decks?.handle || (c.parent()?.isFixed() === true && low(c)) : undefined);
    v.clip = clipDistance(Math.min(v.clip, full), hit ? hit.timeOfImpact : null, full, dt);
    const camera = state.camera as PerspectiveCamera;
    const [sx, sy] = shakeOffset(v.shake, state.clock.elapsedTime);
    camera.position.set(from.x + dir.x * v.clip - dir.z * sx, from.y + dir.y * v.clip + sy + compressedLift(v.clip - room.back), from.z + dir.z * v.clip + dir.x * sx);
    v.toCamera.copy(camera.position).sub(v.pos).normalize();
    // Up on the hills with everything that's drawn.
    camera.position.y += hillAt(camera.position.x, -camera.position.z) + (nitroView?.up ?? 0);
    const look: [number, number, number] = [cam.lookAt[0], cam.lookAt[1] + hillAt(cam.lookAt[0], -cam.lookAt[2]), cam.lookAt[2]];
    camera.lookAt(...look);
    // Leaning slightly into turns, and off a car going by close (new physics, not looking back or in a wreck).
    const leanMost = (LIVELY.tilt.most * Math.PI) / 180;
    const leaning = Math.max(-leanMost, Math.min(leanMost, v.tilt + v.pass.lean));
    if (leaning && !swing && !(s.keys.lookBack || (session?.touch.lookBack ?? false))) camera.rotateZ(-leaning);
    const fov = (car ? livelyFov : speedFov)(v.speed) + (nitroView?.fov ?? 0);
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
    controls?.target?.set(...look);

    // Contact shadow on the ground under the wheels that touch it.
    let y = 0;
    let n = 0;
    if (car) {
      const g = car.groundY();
      if (g !== null) [y, n] = [g, 1];
    } else if (vc) {
      for (let i = 0; i < spec.wheels.length; i++) {
        if (!vc.wheelIsInContact(i)) continue;
        y += vc.wheelContactPoint(i)?.y ?? 0;
        n++;
      }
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
    const facing = dark ? 0 : v.fwd.dot(v.toCamera);
    updateHalos(model, braking, -facing, facing, reversing);
    // The speedometer and the game read the speed over the ground (a drift reads its real speed, not only the forward part).
    const shown = car ? car.groundSpeed() : speed;
    // The old physics has no engine speed: how far the car is into its gear.
    const revs = car ? car.revs() : Math.abs(speed) / (spec.tuning.upshift[drive.gearbox.gear - 1] ?? spec.tuning.topSpeed);
    if (session) writeCar(session, v.pos, v.fwd, shown, drive, car?.reversing() ? -1 : drive.gearbox.gear, revs);
    onSpeed?.(shown);
    if (car && pushed.current) {
      const t = body.current?.linvel();
      pushed.current.update({ dt, speed: Math.abs(shown), slip: car.model.telemetry.slip, slowing: speed > 0 ? -drive.accel.forward : 0, turning: drive.crashing ? 0 : Math.abs(drive.accel.left), brake: sim.current.braked, gas: sim.current.gas, handbrake: sim.current.pulled, vx: t?.x ?? 0, vz: t?.z ?? 0, wet: WEATHER.wet });
    }
    if (burn.current) {
      const { tank, view: seen, fx, eye } = burn.current;
      eye.copy(camera.position);
      eye.y -= hillAt(eye.x, -eye.z);
      fx?.update({ dt, burning: tank.burning, since: seen.since, show: seen.show, speed: Math.abs(speed), forward: v.fwd, eye });
      if (session) writeNitro(session, tank, seen.show);
    }
  });

  return (
    <>
      <RigidBody
        ref={body}
        colliders={false}
        position={spawn.position}
        rotation={[0, spawn.yaw, 0]}
        canSleep={false}
        ccd={!handling}
        angularDamping={handling ? 0.05 : spec.tuning.angularDamping}
        linearDamping={handling ? 0 : spec.tuning.linearDamping}
      >
        <primitive object={model.root} />
      </RigidBody>
      <primitive object={shadow} />
      <primitive object={sunShadow} />
    </>
  );
}

/** Where the car is and what it's doing, for the HUD and the runs (map space). */
function writeCar(session: DriveSession, pos: Vector3, fwd: Vector3, speed: number, drive: DriveState, gear: number, revs: number) {
  const c = session.car;
  c.x = pos.x;
  c.y = -pos.z;
  c.height = pos.y;
  c.heading = headingOfDirection(fwd.x, fwd.z);
  c.speed = speed;
  c.gear = gear;
  c.revs = revs;
  c.accel = drive.accel.forward;
  c.drifting = drive.drifting;
  c.impacts = drive.impacts;
  c.impact = drive.impact;
  c.crashing = drive.crashing;
  c.placed = true;
}

/** The tank, for the speedometer, the NITRO button and the blur. */
function writeNitro(session: DriveSession, tank: Nitro, show: number) {
  const n = session.nitro;
  n.tank = tank.tank;
  n.ready = tank.ready;
  n.burning = tank.burning;
  n.show = show;
}

/** The traffic and parked cars right by the car, as it sees them (car/closePass.ts). */
function carsBeside(world: ReturnType<typeof useRapier>['world'], rapier: ReturnType<typeof useRapier>['rapier'], body: RapierRigidBody, fwd: Vector3): PassedCar[] {
  const v = body.linvel();
  if (Math.hypot(v.x, v.z) < CLOSE_PASS.over) return NONE_BESIDE;
  const t = body.translation();
  const len = Math.hypot(fwd.x, fwd.z) || 1;
  const [fx, fz] = [fwd.x / len, fwd.z / len];
  const out = new Map<number, PassedCar>();
  world.collidersWithAabbIntersectingAabb(t, BESIDE, (c) => {
    const o = c.parent();
    if (!o || o.handle === body.handle || out.has(o.handle) || !isCarBody(o.userData)) return true;
    const p = o.translation();
    const w = o.linvel();
    const h = c.shape.type === rapier.ShapeType.Cuboid || c.shape.type === rapier.ShapeType.RoundCuboid ? c.halfExtents() : null;
    const [dx, dz] = [p.x - t.x, p.z - t.z];
    out.set(o.handle, { id: o.handle, along: dx * fx + dz * fz, left: dx * fz - dz * fx, half: [h?.z ?? 2.2, h?.x ?? 0.9], by: (v.x - w.x) * fx + (v.z - w.z) * fz });
    return true;
  });
  return [...out.values()];
}
const BESIDE = { x: 7, y: 1.5, z: 7 };
const NONE_BESIDE: PassedCar[] = [];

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
