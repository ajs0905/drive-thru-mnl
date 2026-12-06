/**
 * A Kamote Mode cop car (one unit of kamote/units.ts): its own Rapier body and ray-cast
 * vehicle, the same handling as the player's (car/vehicle.ts), driven by kamote/pursuit.ts
 * instead of keys. What it does goes by its unit's role:
 *
 * - **Idle**: parked at the curb, lights off, handbrake on; it still looks for the
 *   player, and a violation in its sight starts a chase (game/session.ts).
 * - **Patrol**: lights off, cruising by the rules (one-ways kept, right-hand lane) to its
 *   next stop; it looks for the player too.
 * - **Chase** and **ambush**: lights on. It plans a route about once a second (on the
 *   cops' roads, which go against one-ways) to the player while it sees them; to the
 *   radio's last call while another cop does (kamote/chase.ts `RADIO`: where they were and
 *   on the way they were going since); else to where they were last seen and on, then
 *   round there on nearby roads (searching); and it drives for its slot round the player
 *   (kamote/units.ts) when close and in its own sight. Fallen far behind or out of sight,
 *   it may get a catch-up boost, by chance (kamote/pursuit.ts `catchUp`).
 * - **Leave**: lights off, driving away to its goal.
 *
 * Each physics step it feels ahead with three short rays (kamote/pursuit.ts `Feelers`)
 * against buildings and walls and anything that moves (parked cars, traffic, props, other
 * cops, the player), so it can steer round them. Every `SIGHT_EVERY` s it looks for the
 * player: a few rays from its roof to the player's car, against the buildings, walls and
 * flyover structures. What it sees and how close it is goes to the drive session each
 * frame, and a crash of the player's while touching it counts as a hit on a cop (ramming).
 *
 * Drawn like the parked test cops: full model near, the lighter one past COP_LOD.far,
 * light bar flashing (steady with Reduce flashing), lamp halos, brake lights, a blob
 * shadow. Flipped or lost, a chasing cop is put back behind the player, an idle one where
 * it was parked.
 *
 * The two models and their level of detail switch are made in one `useMemo`: React's
 * StrictMode (dev) runs a memo twice, and with the switch in a memo of its own, its second
 * run took the models away from the switch React kept, so the cop showed only its shadow.
 */
import { useFrame, useLoader } from '@react-three/fiber';
import { RigidBody, useBeforePhysicsStep, useRapier, type RapierCollider, type RapierRigidBody } from '@react-three/rapier';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { LOD, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { DriveInput } from '../car/controls';
import { COP_LOD, COPS } from '../car/cops';
import { sirenGlow } from '../car/sirens';
import { headingOfDirection, yawForHeading } from '../car/spawn';
import { wheelHardPoint, type CarSpec } from '../car/spec';
import { chassisCollider, newDriveState, poseLost, resetOnGround, setupWheels, stepVehicle, type ResetPose, type VehicleController } from '../car/vehicle';
import type { GameSession } from '../game/session';
import { CHASE, COOLDOWN } from '../kamote/chase';
import { boosted, catchUp, FEELER_ANGLE, feelerReach, huntTarget, newCatchUp, newDriver, pursue, PURSUIT, setRoute, spawnBehind, wantsRoute, type Feelers, type Spot } from '../kamote/pursuit';
import { PATROL, type Unit } from '../kamote/units';
import { blobShadow, placeShadow, prepareCarModel, setBrakeLights, updateHalos, updateSirens } from './carModel';
import { setCarIndoor } from './carShine';
import { underDeck } from '../geometry/parkingDecks';
import type { CopReport, DriveSession } from './driveSession';

/**
 * Seconds between looks for the player, and the heights (m) the rays go from (over the
 * cop's light bar) and to (the player's roof): high enough to see over guard rails,
 * hedges and most fences, which hid the player too often at body height.
 */
const SIGHT_EVERY = 0.2;
const EYE = 2.3;
const BODY = 1.5;
/** Where a chasing cop is put back when it's flipped or lost (m back along the road). */
const RESPAWN_BACK = 70;
/** Searching round where the player was last seen: a new spot (`SEARCH_NEAR` to the search ring's size, m) on reaching one (`SEARCH_REACHED` m) or after `SEARCH_FOR` s. */
const SEARCH_NEAR = 30;
const SEARCH_REACHED = 15;
const SEARCH_FOR = 12;
/** A leaving cop's share of its top speed. */
const LEAVE_SHARE = 0.7;
/** Parked: the handbrake on, nothing else (the brake pedal reverses a stopped car). */
const PARKED: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };
/** Heights (m) this close count as the same level (the cop drives straight at the player only then). */
const SAME_LEVEL = 2;
/** The car's body sits about this far (m) over the road it's on. */
const BODY_ABOVE_GROUND = 0.6;
/** Seconds upside down before it's put back. */
const FLIPPED_FOR = 2;
/** The player's crash counts as a hit on the cop when they're this close (m, center to center). */
const HIT_NEAR = 6.5;
/** A parked cop: the player's car this close (m, center to center), moving over `TOUCH_SPEED` (m/s), is a bump; once per `TOUCH_REST` s. */
const TOUCH = 4.2;
const TOUCH_SPEED = 1.5;
const TOUCH_REST = 1.5;

export function CopCar({
  unit,
  game,
  session,
  groundY,
  findReset,
  blockers,
  paused,
  reduceFlashing = false,
}: {
  /** Its unit (kamote/units.ts), read every frame: the role and slot change under it. */
  unit: Unit;
  game: GameSession;
  session: DriveSession;
  groundY: number;
  /** Drive's open-road search: a fallback start when the road behind can't be found. */
  findReset?: (x: number, y: number, z: number, heading: number) => ResetPose | null;
  /** The colliders that block the cop's view (buildings and walls, flyover structures). */
  blockers: RefObject<RapierCollider | null>[];
  paused: boolean;
  reduceFlashing?: boolean;
}) {
  const spec = COPS[unit.kind];
  const [nearGltf, farGltf] = useLoader(GLTFLoader, [spec.model, spec.farModel ?? spec.model].map((m) => `${import.meta.env.BASE_URL}${m}`));
  const { models, lod } = useMemo(() => {
    const near = prepareCarModel(nearGltf.scene, spec);
    const far = prepareCarModel(farGltf.scene, spec);
    const l = new LOD();
    l.addLevel(near.root, 0);
    l.addLevel(far.root, COP_LOD.far);
    return { models: [near, far], lod: l };
  }, [nearGltf, farGltf, spec]);
  const shadow = useMemo(() => blobShadow(spec), [spec]);
  useEffect(
    () => () => {
      models.forEach((m) => m.dispose());
      shadow.geometry.dispose();
      shadow.material.dispose();
    },
    [models, shadow],
  );

  /** Where it starts: its unit's spot (three.js space), decided once. */
  const start = useMemo((): ResetPose => placeAt(unit.spot, unit.rough, findReset, groundY), [unit, findReset, groundY]);

  const body = useRef<RapierRigidBody>(null);
  const { world, rapier } = useRapier();
  const sim = useRef({
    vc: null as VehicleController | null,
    drive: newDriveState(),
    driver: newDriver(),
    input: { throttle: 0, brake: 0, steer: 0, handbrake: false } as DriveInput,
    feel: { left: Infinity, ahead: Infinity, right: Infinity } as Feelers,
    /** Searching round where the player was last seen: the spot it's heading for, and for how much longer. */
    search: null as Spot | null,
    searchFor: 0,
    /** A patrol's stop its route goes to. */
    patrolTo: null as Spot | null,
    /** Catching up (rubber-banding): the roll, this step's boost, and the boosted specs by twentieths. */
    catchUp: newCatchUp(),
    boost: 0,
    specs: new Map<number, CarSpec>(),
    flipped: 0,
    impacts: -1,
    /** Seconds before a bump on a parked cop counts again. */
    touchRest: 0,
    sightIn: 0,
    seen: false,
    /** How far under a parking deck it is (0 to 1, eased): lit by the parking's lights there. */
    indoor: 0,
  });

  useEffect(() => {
    const b = body.current;
    if (!b) return;
    const s = sim.current;
    const collider = world.createCollider(chassisCollider(rapier, spec), b);
    const vc = world.createVehicleController(b);
    setupWheels(vc, spec);
    resetOnGround(world, rapier, b, spec, groundY, start);
    s.vc = vc;
    return () => {
      s.vc = null;
      world.removeVehicleController(vc);
      world.removeCollider(collider, false);
      leave(session, unit.id);
    };
  }, [world, rapier, spec, start, groundY, session, unit]);

  useBeforePhysicsStep((w) => {
    const s = sim.current;
    const b = body.current;
    if (!s.vc || !b) return;
    const dt = w.timestep;
    const t = b.translation();
    const r = b.rotation();
    const upY = 1 - 2 * (r.x * r.x + r.z * r.z);
    s.flipped = upY < 0.3 ? s.flipped + dt : 0;
    const chasing = unit.role === 'chase' || unit.role === 'ambush';
    if (poseLost(t, r) || s.flipped > FLIPPED_FOR) {
      resetOnGround(w, rapier, b, spec, groundY, chasing ? behindPlayer(game, session, RESPAWN_BACK, findReset, groundY) : placeAt(unit.spot, unit.rough, findReset, groundY));
      Object.assign(s, { drive: newDriveState(), driver: newDriver(), flipped: 0 });
      return;
    }
    const heading = headingOfDirection(2 * (r.x * r.z + r.w * r.y), 1 - 2 * (r.x * r.x + r.y * r.y));
    const cop = { p: [t.x, -t.z] as [number, number], heading, speed: s.vc.currentVehicleSpeed() };
    const car = session.car;
    const player = { p: [car.x, car.y] as [number, number], heading: car.heading, speed: car.speed };
    let input: DriveInput = PARKED;
    s.boost = 0;
    if (unit.role !== 'idle') {
      const chase = game.chase;
      const toward = (to: { p: [number, number]; heading: number; speed: number }, z: number) => {
        if (wantsRoute(s.driver, dt)) setRoute(s.driver, game.copRoute({ p: cop.p, heading, z: Math.max(0, t.y - 0.6) }, { p: to.p, heading: to.heading, z }));
      };
      feelAhead(w, rapier, b, blockers[0], blockers[2], spec.halfExtents[2], heading, cop.speed, s.feel);
      if (unit.role === 'leave') {
        const goal = unit.goal ?? unit.spot;
        toward({ ...goal, speed: 0 }, goal.z);
        pursue(s.driver, cop, { ...goal, speed: 0 }, false, spec.tuning.topSpeed * LEAVE_SHARE, dt, s.input, s.feel);
      } else if (unit.role === 'patrol') {
        // Cruising by the rules to its next stop, in the right-hand lane.
        const goal = unit.goal ?? unit.spot;
        if (wantsRoute(s.driver, dt) && (s.patrolTo !== goal || !s.driver.route)) {
          setRoute(s.driver, game.patrolRoute({ p: cop.p, heading, z: Math.max(0, t.y - 0.6) }, goal));
          s.patrolTo = goal;
        }
        pursue(s.driver, cop, { ...goal, speed: 0 }, false, PATROL.speed, dt, s.input, s.feel);
      } else {
        // Its own eyes first. Another cop seeing the player: by the radio's last call (where,
        // and on the way they were going since), so it closes in a moment behind, not on the
        // spot like a hive mind. Nobody seeing them: where they were last seen and on, then
        // searching round there.
        let target = player;
        if (s.seen || !chase?.lastSeen) s.search = null;
        else if (chase.seen && chase.radio) {
          s.search = null;
          target = huntTarget(chase.radio, chase.time - chase.radioAt);
        } else {
          const hunt = huntTarget(chase.lastSeen, chase.unseen);
          s.searchFor -= dt;
          const reached = (p: [number, number], m: number) => Math.hypot(p[0] - cop.p[0], p[1] - cop.p[1]) < m;
          if (chase.unseen > PURSUIT.guessFor && (s.search ? reached(s.search.p, SEARCH_REACHED) || s.searchFor <= 0 : reached(hunt.p, 25) || chase.unseen > PURSUIT.guessFor + 6)) {
            s.search = game.searchSpot(chase.lastSeen.p, SEARCH_NEAR, COOLDOWN.ring);
            s.searchFor = SEARCH_FOR;
          }
          target = s.search ? { ...s.search, speed: 0 } : hunt;
        }
        toward(target, chase?.lastSeen?.z ?? 0);
        // Same level: a player on a flyover above (or below) isn't one to drive straight at, or to bust.
        const level = Math.abs(car.height - t.y) < SAME_LEVEL;
        s.boost = catchUp(s.catchUp, Math.hypot(player.p[0] - cop.p[0], player.p[1] - cop.p[1]), s.seen, Math.random);
        pursue(s.driver, cop, target, s.seen && level, specFor(s.specs, spec, s.boost).tuning.topSpeed, dt, s.input, s.feel, unit.slot, unit.loose);
      }
      input = session.hold ? PARKED : s.input;
    }
    stepVehicle(s.vc, b, specFor(s.specs, spec, s.boost), s.drive, input, dt);
    // The player crashed while touching the cop: a hit on a cop. A parked one counts a bump too.
    const gap = Math.hypot(player.p[0] - cop.p[0], player.p[1] - cop.p[1]);
    s.touchRest = Math.max(0, s.touchRest - dt);
    if (s.impacts >= 0 && car.impacts > s.impacts && gap < HIT_NEAR) countHit(session);
    else if (unit.role === 'idle' && gap < TOUCH && Math.abs(car.speed) > TOUCH_SPEED && s.touchRest <= 0) {
      countHit(session);
      s.touchRest = TOUCH_REST;
    }
    s.impacts = car.impacts;
  });

  const at = useMemo(() => ({ cop: new Vector3(), from: new Vector3(), toCamera: new Vector3(), fwd: new Vector3(), quat: new Quaternion() }), []);
  const glow = useMemo(() => ({ red: 0, blue: 0 }), []);
  useFrame((state, frameDt) => {
    const s = sim.current;
    const vc = s.vc;
    const b = body.current;
    if (!vc || !b) return;
    lod.getWorldPosition(at.cop);
    lod.getWorldQuaternion(at.quat);
    for (const m of models) {
      spec.wheels.forEach((w, i) => {
        const node = m.wheels[w.name];
        node.position.y = wheelHardPoint(spec, w)[1] - (vc.wheelSuspensionLength(i) ?? spec.tuning.suspensionRest);
        node.rotation.set(vc.wheelRotation(i) ?? 0, vc.wheelSteering(i) ?? 0, 0);
      });
    }
    at.fwd.set(0, 0, 1).applyQuaternion(at.quat);
    const facing = at.fwd.dot(at.toCamera.copy(state.camera.position).sub(at.cop).normalize());
    const lights = unit.role === 'chase' || unit.role === 'ambush';
    sirenGlow(state.clock.elapsedTime, !lights ? 'off' : reduceFlashing ? 'steady' : 'flash', glow);
    const decks = game.hideouts?.decks ?? [];
    const inside = decks.length > 0 && underDeck(decks, [at.cop.x, -at.cop.z], at.cop.y - BODY_ABOVE_GROUND) ? 1 : 0;
    s.indoor += (inside - s.indoor) * Math.min(1, frameDt * 5);
    for (const m of models) {
      updateSirens(m, glow);
      setBrakeLights(m, s.drive.braking);
      updateHalos(m, s.drive.braking, -facing, facing);
      setCarIndoor(m.shell, s.indoor);
    }
    // Shadow under the wheels that touch the ground.
    let y = 0;
    let n = 0;
    for (let i = 0; i < spec.wheels.length; i++) {
      if (!vc.wheelIsInContact(i)) continue;
      y += vc.wheelContactPoint(i)?.y ?? 0;
      n++;
    }
    placeShadow(shadow, at.cop.x, n > 0 ? y / n : null, at.cop.z, Math.atan2(at.fwd.x, at.fwd.z));

    // Looking for the player, a few times a second.
    const car = session.car;
    // Center to center, up and down too: a player on a flyover over the cop isn't beside it.
    const distance = Math.hypot(car.x - at.cop.x, car.y + at.cop.z, car.height - at.cop.y);
    if (!paused) s.sightIn -= Math.min(frameDt, 0.1);
    if (s.sightIn <= 0) {
      s.sightIn = SIGHT_EVERY;
      s.seen = distance < CHASE.sight && sees(world, rapier, b, blockers, at.from.set(at.cop.x, at.cop.y + EYE, at.cop.z), car);
    }
    const mode = unit.role === 'idle' || unit.role === 'patrol' ? unit.role : unit.role === 'leave' ? 'leaving' : `${unit.slot} ${s.search ? 'search' : s.driver.mode}`;
    const doing = s.boost > 0.005 ? `${mode}, +${Math.round(s.boost * 100)}%` : mode;
    report(session, unit.id, at.cop, headingOfDirection(at.fwd.x, at.fwd.z), vc.currentVehicleSpeed(), s.seen, distance, lights, doing, unit.role === 'idle' ? null : (s.driver.route?.points ?? null));
  });

  return (
    <>
      <RigidBody ref={body} colliders={false} position={[start.x, start.y + 0.3, start.z]} rotation={[0, start.yaw, 0]} canSleep={false} ccd angularDamping={spec.tuning.angularDamping} linearDamping={spec.tuning.linearDamping}>
        <primitive object={lod} />
      </RigidBody>
      <primitive object={shadow} />
    </>
  );
}

/** The cop's report to the drive session, for the chase (game/session.ts) and the maps, and what it's doing and its route for the `?debug` minimap. */
function report(session: DriveSession, id: number, at: Vector3, heading: number, speed: number, seen: boolean, distance: number, lights: boolean, mode: string, route: CopReport['route']) {
  const r = session.cops.get(id);
  const now = { x: at.x, y: -at.z, heading, speed, seen, distance, lights, mode, route };
  if (r) Object.assign(r, now);
  else session.cops.set(id, now);
}

/** The feelers: three rays from the cop's nose, ahead and off to each side, against buildings and walls (`walls`), the parking decks' columns (`columns`) and anything not fixed in place. */
function feelAhead(
  world: ReturnType<typeof useRapier>['world'],
  rapier: ReturnType<typeof useRapier>['rapier'],
  own: RapierRigidBody,
  walls: RefObject<RapierCollider | null>,
  columns: RefObject<RapierCollider | null> | undefined,
  halfLength: number,
  heading: number,
  speed: number,
  out: Feelers,
) {
  const t = own.translation();
  const reach = feelerReach(speed);
  const wall = walls.current?.handle;
  const column = columns?.current?.handle;
  const solid = (c: { handle: number; parent: () => { isFixed: () => boolean } | null }) => c.handle === wall || c.handle === column || !(c.parent()?.isFixed() ?? true);
  // The nose (map heading to three.js: x = cos, z = -sin), at bumper height.
  const from = { x: t.x + Math.cos(heading) * halfLength, y: t.y + 0.7, z: t.z - Math.sin(heading) * halfLength };
  const cast = (turn: number) => {
    const h = heading + turn;
    const hit = world.castRay(new rapier.Ray(from, { x: Math.cos(h), y: 0, z: -Math.sin(h) }), reach, true, undefined, undefined, undefined, own, solid);
    return hit ? hit.timeOfImpact : Infinity;
  };
  out.left = cast(FEELER_ANGLE);
  out.ahead = cast(0);
  out.right = cast(-FEELER_ANGLE);
}

/** The cop's spec with a catch-up boost, by twentieths, made once each. */
function specFor(cache: Map<number, CarSpec>, spec: CarSpec, boost: number): CarSpec {
  const step = Math.round(boost * 20);
  let out = cache.get(step);
  if (!out) cache.set(step, (out = boosted(spec, step / 20)));
  return out;
}

/** The cop car is gone (its unit left, or the chase is over). */
function leave(session: DriveSession, id: number) {
  session.cops.delete(id);
}

/** Where a unit's spot is in three.js space; with `rough` (no road was found there), an open road nearby. */
function placeAt(spot: Spot, rough: boolean, findReset: ((x: number, y: number, z: number, heading: number) => ResetPose | null) | undefined, groundY: number): ResetPose {
  const pose = { x: spot.p[0], y: groundY + spot.z, z: -spot.p[1], yaw: yawForHeading(spot.heading) };
  return (rough && findReset?.(pose.x, spot.z, pose.z, spot.heading)) || pose;
}

/** A crash of the player's into the cop. */
function countHit(session: DriveSession) {
  session.car.copHits++;
}

/** Where to put a cop behind the player (three.js space): on the road it came along, or failing that an open road nearby. */
function behindPlayer(game: GameSession, session: DriveSession, back: number, findReset: ((x: number, y: number, z: number, heading: number) => ResetPose | null) | undefined, groundY: number): ResetPose {
  const car = session.car;
  const height = Math.max(0, car.height - 0.6);
  const spot = spawnBehind(game.graph, { p: [car.x, car.y], heading: car.heading, z: height }, back);
  if (spot) return { x: spot.p[0], y: groundY + spot.z, z: -spot.p[1], yaw: yawForHeading(spot.heading) };
  const [bx, by] = [car.x - Math.cos(car.heading) * back, car.y - Math.sin(car.heading) * back];
  return findReset?.(bx, height, -by, car.heading) ?? { x: bx, y: groundY + height, z: -by, yaw: yawForHeading(car.heading) };
}

/** Whether a ray from `from` reaches the player's car (its middle, nose or tail) without a building, wall or structure in the way. */
function sees(
  world: ReturnType<typeof useRapier>['world'],
  rapier: ReturnType<typeof useRapier>['rapier'],
  own: RapierRigidBody,
  blockers: RefObject<RapierCollider | null>[],
  from: Vector3,
  car: DriveSession['car'],
): boolean {
  const handles = new Set(blockers.map((b) => b.current?.handle).filter((h): h is number => h !== undefined));
  const [fx, fz] = [Math.cos(car.heading), -Math.sin(car.heading)];
  for (const along of [0, 1.8, -1.8]) {
    const to = { x: car.x + fx * along, y: car.height + BODY, z: -car.y + fz * along };
    const d = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
    const len = Math.hypot(d.x, d.y, d.z);
    if (len < 0.5) return true;
    const dir = { x: d.x / len, y: d.y / len, z: d.z / len };
    const hit = world.castRay(new rapier.Ray(from, dir), len, true, undefined, undefined, undefined, own, (c) => handles.has(c.handle));
    if (!hit) return true;
  }
  return false;
}
