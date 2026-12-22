/**
 * Traffic's side of the physics (drawn by Traffic.tsx): each step, the simulation, and the
 * bodies of the cars near the player. A car is one of three things, each only as costly as
 * it needs to be:
 *
 * - **In the flow** (within `PHYSICS_RADIUS` of the player): a kinematic body that follows
 *   the simulation exactly.
 * - **About to be met** (`READY`: the player's car, a cop or a car already hit is near, or
 *   coming at it fast): a real body with its own weight, still following the simulation, by
 *   the speed that takes it there each step. Nothing about how it drives changes, but a hit
 *   is worked out by the physics engine between two cars of their own weights, in the step
 *   they meet. (Kinematic, it would be a wall.)
 * - **Hit** (something it was ready for pushed it off its way): out of the flow, on the new
 *   car model (physics/playerCar.ts `GameCar`, with the traffic's own handling,
 *   `STREET_HANDLING`): it slides, turns and leans on its tires and springs, its driver
 *   brakes after a moment, and it can roll over from a hard hit into its side. On its side or
 *   roof it lies there until the player is far off. Standing still it sleeps, for free. Once
 *   it has settled upright facing along a lane, it steers back onto it and rejoins the flow
 *   (TrafficSim.rejoin).
 *
 * With the old physics (`?oldphysics`, to compare) a car stays kinematic until it's touched,
 * and then gets the impulse the bump would have given it from our own math
 * (traffic/impact.ts), on a plain box with a tire's grip.
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { knockRoll, PARKED_MODELS, TRAFFIC_BODY, TRAFFIC_ROLL } from '../car/parked';
import { knockOver } from './takedownBodies';
import type { DriveInput } from '../car/controls';
import { yawForHeading } from '../car/spawn';
import { STREET_HANDLING } from '../physics/handling';
import { GameCar } from '../physics/playerCar';
import { closestOnBox, IMPACT, impactOf, leverPoint, type Vec2 } from '../traffic/impact';
import type { Agent, Obstacle, TrafficSim } from '../traffic/sim';
import { ROAD_Y } from './cityGeometry';

/** Cars this close (m) to the player are physics bodies. */
export const PHYSICS_RADIUS = 70;
/** A traffic car's mass (kg): its model's (car/parked.ts, light small cars, heavier SUVs and vans). The player's car and the cops hit with their own. */
const MASS = 1200;
function massOf(a: Agent): number {
  return PARKED_MODELS[a.model]?.mass ?? MASS;
}
/**
 * Knocked cars: sideways grip and rolling drag of the tires (m/s²; the box's own friction
 * is low, and the lower of the two in a contact counts, so these decide it), yaw damping, and when a car may rejoin: at least `after` s
 * after the knock, turning slower than `turn` rad/s and sliding slower than `slide` m/s
 * for `settle` s, rolling no faster than `roll` m/s, upright (its up vector's height over `upright`), with the player at least `clear` m away.
 */
export const KNOCKED = { grip: 7, rolling: 1.2, friction: 0.08, angularDamping: 1.3, after: 1.5, turn: 0.35, slide: 0.8, settle: 0.6, roll: 6, clear: 7, upright: 0.9 };
/**
 * When a car in the flow gets a real body, ready to be hit: something that could hit it is
 * within `near` m (center to center), plus `ahead` s of how fast the two are coming together;
 * and back once nothing has been for `calm` s. `pushed`: its speed changed by more than this
 * (m/s) in a step, from what it was given: something hit it.
 */
export const READY = { near: 7, ahead: 0.25, calm: 0.5, pushed: 0.05 };
/**
 * A hit car's driver (new physics): nothing for `react` s, then on the brakes (`brake`, a
 * share of the pedal) down to `hold` m/s, then the handbrake; off all of it while the
 * player's car pushes it, so it can be shoved out of the way. It's put to sleep once it has
 * stood still (under `still` m/s and rad/s) for `sleep` s, until something touches it. `tipped`:
 * its up vector's height under which it's on its side, off its wheels, where its body scrapes
 * with friction `scrape` (on its wheels it's `KNOCKED.friction`: cars that rub hard don't
 * turn each other in an off-center hit). `rise`: going over, it goes up no faster than this
 * (m/s): it rolls over the road, it isn't thrown into the air.
 */
export const DRIVER = { react: 0.35, brake: 0.55, hold: 1, still: 0.08, sleep: 0.7, tipped: 0.3, scrape: 0.55, rise: 1.5 };
/** Kept between steps (no garbage each step): the player as an obstacle, and the cars still around. */
const PLAYER: Obstacle = { p: [0, 0], speed: 0, heading: 0, half: 2.25 };
const PLAYER_LIST: Obstacle[] = [PLAYER];
const NOTHING: Obstacle[] = [];
const NO_COPS: ReadonlySet<number> = new Set();
/** Cop cars with their lights on (Kamote Mode) as obstacles traffic pulls over for: at most `SIRENS.most`, within `SIRENS.near` m of the player. */
const SIRENS = { most: 8, near: 160 };
const COP_OBSTACLES: Obstacle[] = Array.from({ length: SIRENS.most }, () => ({ p: [0, 0] as [number, number], speed: 0, heading: 0, half: 2.4, side: 1.1, siren: true }));

/** A cop car's report (what the drive session keeps: map position, heading, forward speed, lights). */
export interface SirenCar {
  x: number;
  y: number;
  heading: number;
  speed: number;
  lights: boolean;
}
const ALIVE = new Set<number>();

/** A knocked car's state on the physics side: when it was knocked (s), how long it's been settled (s), and its velocity a step ago (three.js x, z). */
export interface Loose {
  at: number;
  still: number;
  /** How long it has stood still, on the way to sleep (s; new physics). */
  stood: number;
  vx: number;
  vz: number;
  /** The ground's height under it when it last had a wheel on it (three.js y), for its shadow. */
  ground: number;
  /** On its side or roof (new physics). */
  tipped: boolean;
}

/** A car ready to be hit: how long ago something was last near it (s), and the velocity it was given this step (three.js). */
interface Ready {
  calm: number;
  v: { x: number; y: number; z: number };
}

/** Something that could hit a car in the flow: its body, where it is and how it's moving. */
interface Hitter {
  body: RAPIER.RigidBody;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
}

export interface TrafficBodies {
  /** On the old physics (`?oldphysics`, or a headless comparison). */
  old: boolean;
  map: Map<number, RAPIER.RigidBody>;
  /** The new car model of every car with a body (new physics); it only drives the ones that have been hit. */
  cars: Map<number, GameCar>;
  ready: Map<number, Ready>;
  loose: Map<number, Loose>;
  time: number;
  /** The player's velocity a step ago (before any contact this step). */
  vx: number;
  vz: number;
  /** The cop cars' velocities a step ago, by chassis collider handle. */
  copVel: Map<number, Vec2>;
}

/** A new set of traffic bodies (kept with the simulation). */
export function trafficBodies(old = false): TrafficBodies {
  return { old, map: new Map(), cars: new Map(), ready: new Map(), loose: new Map(), time: 0, vx: 0, vz: 0, copVel: new Map() };
}

/** Everything gone (leaving the drive). */
export function clearTraffic(bodies: TrafficBodies, world: RAPIER.World) {
  for (const b of bodies.map.values()) if (world.getRigidBody(b.handle)) world.removeRigidBody(b);
  for (const m of [bodies.map, bodies.cars, bodies.ready, bodies.loose, bodies.copVel]) m.clear();
}

const q = new Quaternion();
const up = new Vector3(0, 1, 0);
const side = new Vector3();
const pitchQ = new Quaternion();

/** The rotation of a car driving along `heading` (map), tipped by `pitch` (up a ramp). */
export function carRotation(heading: number, pitch: number, out: Quaternion): Quaternion {
  out.setFromAxisAngle(up, yawForHeading(heading));
  // Nose up for a positive pitch: around the car's own left-right axis.
  side.set(1, 0, 0).applyQuaternion(out);
  pitchQ.setFromAxisAngle(side, -pitch);
  return out.premultiply(pitchQ);
}

/** Height of the road under a car (three.js y). */
export const roadY = (sim: TrafficSim, a: Agent) => ROAD_Y[sim.graph.edges[a.edge].cls] + a.z;

/** A body's heading on the map from its rotation (the car's +z, three.js, turned into map angles). */
const headingOf = (r: { x: number; y: number; z: number; w: number }) => Math.atan2(-(1 - 2 * (r.x * r.x + r.y * r.y)), 2 * (r.x * r.z + r.w * r.y));

const hitPoint: Vec2 = [0, 0];

/**
 * One physics step, before the engine's: the cars hit in the last one, the simulation, bodies
 * in and out of the radius and where they go, the hit cars' driving, and cars rejoining.
 */
export function stepTraffic(sim: TrafficSim, bodies: TrafficBodies, world: RAPIER.World, rapier: typeof RAPIER, player: RAPIER.RigidBody | null, cops?: Iterable<SirenCar>, copColliders?: ReadonlySet<number>) {
  const dt = world.timestep;
  bodies.time += dt;
  const p = player?.translation();
  const pv = player?.linvel();
  const pr = player?.rotation();
  const at: [number, number] | null = p ? PLAYER.p : null;
  if (p && pr && pv) {
    PLAYER.p[0] = p.x;
    PLAYER.p[1] = -p.z;
    PLAYER.heading = headingOf(pr);
    PLAYER.speed = Math.hypot(pv.x, pv.z);
  }

  // What could hit a car in the flow, and the ones it hit in the last step.
  if (!bodies.old) {
    listHitters(bodies, world, player, copColliders ?? NO_COPS);
    for (const [id, ready] of bodies.ready) knockIfHit(sim, bodies, world, id, ready, player);
    if (pv) [bodies.vx, bodies.vz] = [pv.x, pv.z];
  }
  // Old physics: the player's car, or a knocked car, touching a car still in the flow.
  if (bodies.old && player && pv) {
    for (const a of sim.agents) {
      if (a.knocked) continue;
      const body = bodies.map.get(a.id);
      if (!body) continue;
      const target = body.collider(0);
      let hit = false;
      for (let i = 0; i < player.numColliders() && !hit; i++) hit = touching(world, player.collider(i), target);
      if (hit) {
        knock(sim, bodies, rapier, a, body, player.translation(), [bodies.vx, bodies.vz], player.mass(), player, pv.y, true);
        continue;
      }
      // A cop car: knocked like by the player (it isn't a wall to them; they'd climb it or wreck on it).
      let byCop = false;
      for (const h of copColliders ?? NO_COPS) {
        const c = world.getCollider(h);
        const cop = c?.parent();
        if (!c || !cop) continue;
        const ct = cop.translation();
        if (Math.hypot(ct.x - a.x, -ct.z - a.y) > 8 || !touching(world, c, target)) continue;
        const v = bodies.copVel.get(h) ?? [cop.linvel().x, cop.linvel().z];
        knock(sim, bodies, rapier, a, body, ct, v, cop.mass(), cop, cop.linvel().y);
        byCop = true;
        break;
      }
      if (byCop) continue;
      for (const [id, loose] of bodies.loose) {
        const other = bodies.map.get(id);
        if (!other || Math.hypot(other.translation().x - a.x, -other.translation().z - a.y) > 8 || !touching(world, other.collider(0), target)) continue;
        knock(sim, bodies, rapier, a, body, other.translation(), [loose.vx, loose.vz], other.mass(), other, other.linvel().y);
        break;
      }
    }
    bodies.vx = pv.x;
    bodies.vz = pv.z;
    bodies.copVel.clear();
    for (const h of copColliders ?? NO_COPS) {
      const v = world.getCollider(h)?.parent()?.linvel();
      if (v) bodies.copVel.set(h, [v.x, v.z]);
    }
  }

  // The player's car, and the cop cars near it with their lights on.
  PLAYER_LIST.length = 1;
  if (at && cops) {
    let n = 0;
    for (const c of cops) {
      if (n >= SIRENS.most) break;
      if (!c.lights || Math.hypot(c.x - at[0], c.y - at[1]) > SIRENS.near) continue;
      const o = COP_OBSTACLES[n++];
      o.p[0] = c.x;
      o.p[1] = c.y;
      // Backing up: moving the other way.
      o.speed = Math.abs(c.speed);
      o.heading = c.speed < 0 ? c.heading + Math.PI : c.heading;
      PLAYER_LIST.push(o);
    }
  }
  sim.step(dt, at, at ? PLAYER_LIST : NOTHING);
  if (!at) return;
  const alive = ALIVE;
  alive.clear();
  for (const a of sim.agents) {
    alive.add(a.id);
    let body = bodies.map.get(a.id);
    const near = Math.hypot(a.x - at[0], a.y - at[1]) < PHYSICS_RADIUS;
    if (!a.knocked && !near) {
      if (body) forget(bodies, world, a.id, body);
      continue;
    }
    if (!body && !bodies.old) {
      body = world.createRigidBody(rapier.RigidBodyDesc.kinematicPositionBased().setTranslation(a.x, roadY(sim, a), -a.y).setRotation(carRotation(a.heading, a.pitch, q)));
      body.userData = TRAFFIC_BODY;
      bodies.map.set(a.id, body);
      const car = new GameCar(rapier, world, body, STREET_HANDLING[a.model] ?? STREET_HANDLING[0]);
      rub(car, rapier, false);
      bodies.cars.set(a.id, car);
    } else if (!body) {
      body = world.createRigidBody(rapier.RigidBodyDesc.kinematicPositionBased().setTranslation(a.x, roadY(sim, a), -a.y).setRotation(carRotation(a.heading, a.pitch, q)).setLinearDamping(0.1).setAngularDamping(KNOCKED.angularDamping));
      body.userData = TRAFFIC_BODY;
      const hy = 0.75;
      world.createCollider(rapier.ColliderDesc.cuboid(a.width / 2, hy, a.len / 2).setTranslation(0, hy + 0.01, 0).setMass(massOf(a)).setFriction(KNOCKED.friction).setFrictionCombineRule(rapier.CoefficientCombineRule.Min).setRestitution(0.1), body);
      bodies.map.set(a.id, body);
    }
    if (a.knocked) {
      if (bodies.old) looseStep(sim, bodies, rapier, a, body, at, dt);
      else hitStep(sim, bodies, world, rapier, a, body, player!, dt);
      continue;
    }
    if (!bodies.old && readyStep(sim, bodies, rapier, a, body, dt)) continue;
    body.setNextKinematicTranslation({ x: a.x, y: roadY(sim, a), z: -a.y });
    body.setNextKinematicRotation(carRotation(a.heading, a.pitch, q));
  }
  for (const [id, body] of bodies.map) {
    if (!alive.has(id)) forget(bodies, world, id, body);
  }
}

/** A car's body gone from the physics. */
function forget(bodies: TrafficBodies, world: RAPIER.World, id: number, body: RAPIER.RigidBody) {
  world.removeRigidBody(body);
  for (const m of [bodies.map, bodies.cars, bodies.ready, bodies.loose]) m.delete(id);
}

const HITTERS: Hitter[] = [];
const SEEN = new Set<number>();

/** The bodies that could hit a car in the flow this step: the player's car, the cops, and the cars already hit. */
function listHitters(bodies: TrafficBodies, world: RAPIER.World, player: RAPIER.RigidBody | null, copColliders: ReadonlySet<number>) {
  HITTERS.length = 0;
  SEEN.clear();
  const add = (body: RAPIER.RigidBody | null | undefined) => {
    if (!body || SEEN.has(body.handle)) return;
    SEEN.add(body.handle);
    const [t, v] = [body.translation(), body.linvel()];
    HITTERS.push({ body, x: t.x, y: t.y, z: t.z, vx: v.x, vz: v.z });
  };
  add(player);
  for (const h of copColliders) add(world.getCollider(h)?.parent());
  for (const id of bodies.loose.keys()) add(bodies.map.get(id));
}

/** Is something near this car, or coming at it, that could hit it (`READY`)? */
function threatened(a: Agent, y: number): boolean {
  const [vx, vz] = [Math.cos(a.heading) * a.v, -Math.sin(a.heading) * a.v];
  for (const h of HITTERS) {
    if (Math.abs(h.y - y) > 4) continue;
    const [dx, dz] = [a.x - h.x, -a.y - h.z];
    const d = Math.hypot(dx, dz);
    const closing = d > 0.1 ? Math.max(0, ((h.vx - vx) * dx + (h.vz - vz) * dz) / d) : 0;
    if (d < READY.near + closing * READY.ahead) return true;
  }
  return false;
}

const com = new Vector3();
const goal = new Quaternion();
const now = new Quaternion();

/**
 * A car in the flow with something about to meet it: a dynamic body without gravity, given
 * the velocity and turn that put it where the simulation has it after this step. Returns
 * false when it's left to be kinematic.
 */
function readyStep(sim: TrafficSim, bodies: TrafficBodies, rapier: typeof RAPIER, a: Agent, body: RAPIER.RigidBody, dt: number): boolean {
  let ready = bodies.ready.get(a.id);
  const y = roadY(sim, a);
  if (threatened(a, y)) {
    if (!ready) {
      ready = { calm: 0, v: { x: 0, y: 0, z: 0 } };
      bodies.ready.set(a.id, ready);
      body.setBodyType(rapier.RigidBodyType.Dynamic, true);
      body.setGravityScale(0, true);
    }
    ready.calm = 0;
  } else if (!ready) return false;
  else if ((ready.calm += dt) > READY.calm) {
    bodies.ready.delete(a.id);
    body.setBodyType(rapier.RigidBodyType.KinematicPositionBased, true);
    return false;
  }
  carRotation(a.heading, a.pitch, goal);
  // The body moves by its center of mass: where that goes.
  const model = bodies.cars.get(a.id)!.model;
  com.set(model.comLocal.x, model.comLocal.y, model.comLocal.z).applyQuaternion(goal);
  const c = body.worldCom();
  Object.assign(ready.v, { x: (a.x + com.x - c.x) / dt, y: (y + com.y - c.y) / dt, z: (-a.y + com.z - c.z) / dt });
  const r = body.rotation();
  now.set(r.x, r.y, r.z, r.w).invert();
  goal.multiply(now);
  const k = (goal.w < 0 ? -2 : 2) / dt;
  body.setLinvel(ready.v, true);
  body.setAngvel({ x: goal.x * k, y: goal.y * k, z: goal.z * k }, true);
  return true;
}

/** Was a ready car hit in the last step (pushed off the velocity it was given, by something it was ready for)? Then it's out of the flow, moving as the physics left it. */
function knockIfHit(sim: TrafficSim, bodies: TrafficBodies, world: RAPIER.World, id: number, ready: Ready, player: RAPIER.RigidBody | null) {
  const body = bodies.map.get(id);
  if (!body) return;
  const v = body.linvel();
  if (Math.hypot(v.x - ready.v.x, v.z - ready.v.z) < READY.pushed) return;
  const by = touchedBy(world, body, (h) => SEEN.has(h));
  if (!by) return;
  sim.knock(id);
  bodies.ready.delete(id);
  body.setGravityScale(1, true);
  // Fast hits are swept, so it isn't knocked through a wall.
  body.enableCcd(true);
  bodies.cars.get(id)!.reset();
  // The player's car hard into its side: it can go over.
  if (by.handle === player?.handle) knockOver(body, bodies.vx - ready.v.x, bodies.vz - ready.v.z, TRAFFIC_ROLL);
  bodies.loose.set(id, { at: bodies.time, still: 0, stood: 0, vx: v.x, vz: v.z, ground: body.translation().y, tipped: false });
}

/** How a car's body rubs: hardly on its wheels, scraping along on its side or roof. */
function rub(car: GameCar, rapier: typeof RAPIER, tipped: boolean) {
  for (const c of car.colliders) {
    c.setFriction(tipped ? DRIVER.scrape : KNOCKED.friction);
    c.setFrictionCombineRule(tipped ? rapier.CoefficientCombineRule.Average : rapier.CoefficientCombineRule.Min);
  }
}

const REACTING: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
const BRAKING: DriveInput = { throttle: 0, brake: DRIVER.brake, steer: 0, handbrake: false };
const STANDING: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };
/** Pushed: rolling freely (a touch of gas, so the car model doesn't bring the brakes on by itself). */
const PUSHED: DriveInput = { throttle: 0.06, brake: 0, steer: 0, handbrake: false };

/** The body of `among` this car is touching (in the last step's contacts), if any. */
function touchedBy(world: RAPIER.World, body: RAPIER.RigidBody, among: (handle: number) => boolean): RAPIER.RigidBody | null {
  let by: RAPIER.RigidBody | null = null;
  for (let i = 0; i < body.numColliders() && !by; i++) {
    const own = body.collider(i);
    world.contactPairsWith(own, (other) => {
      const parent = other.parent();
      if (by || !parent || !among(parent.handle)) return;
      world.contactPair(own, other, (m) => {
        if (m.numSolverContacts() > 0) by = parent;
      });
    });
  }
  return by;
}

/** A hit car's step: its driver's feet, its car on the new model, asleep once it stands, and back into the flow once it can. */
function hitStep(sim: TrafficSim, bodies: TrafficBodies, world: RAPIER.World, rapier: typeof RAPIER, a: Agent, body: RAPIER.RigidBody, player: RAPIER.RigidBody, dt: number) {
  const t = body.translation();
  const r = body.rotation();
  const heading = headingOf(r);
  sim.moveKnocked(a.id, t.x, -t.z, t.y - (roadY(sim, a) - a.z), heading);
  const loose = bodies.loose.get(a.id);
  const car = bodies.cars.get(a.id);
  if (!loose || !car) return;
  const v = body.linvel();
  const w = body.angvel();
  [loose.vx, loose.vz] = [v.x, v.z];
  const upY = 1 - 2 * (r.x * r.x + r.z * r.z);
  const [fx, fz] = [Math.cos(heading), -Math.sin(heading)];
  const along = v.x * fx + v.z * fz;
  const slide = Math.hypot(v.x - along * fx, v.z - along * fz);
  const pt = player.translation();
  const away = Math.hypot(t.x - pt.x, t.z - pt.z);
  const settled = upY > KNOCKED.upright && Math.abs(w.y) < KNOCKED.turn && slide < KNOCKED.slide && Math.abs(along) < KNOCKED.roll;
  loose.still = settled ? loose.still + dt : 0;
  if (bodies.time - loose.at >= KNOCKED.after && loose.still >= KNOCKED.settle && away >= KNOCKED.clear) {
    loose.still = 0;
    if (sim.rejoin(a.id, t.x, -t.z, a.z, heading, Math.max(0, along))) {
      bodies.loose.delete(a.id);
      body.setBodyType(rapier.RigidBodyType.KinematicPositionBased, true);
      return;
    }
  }
  if (body.isSleeping()) return;
  if (upY < KNOCKED.upright && v.y > DRIVER.rise) body.setLinvel({ x: v.x, y: DRIVER.rise, z: v.z }, true);
  // On its side or roof: only the engine's, sliding on its body.
  const tipped = upY < DRIVER.tipped;
  if (tipped !== loose.tipped) rub(car, rapier, (loose.tipped = tipped));
  if (tipped) return;
  const pushed = away < KNOCKED.clear && touchedBy(world, body, (h) => h === player.handle) !== null;
  car.step(pushed ? PUSHED : bodies.time - loose.at < DRIVER.react ? REACTING : along > DRIVER.hold ? BRAKING : STANDING, dt);
  loose.ground = car.groundY() ?? loose.ground;
  const still = Math.hypot(v.x, v.y, v.z) < DRIVER.still && Math.hypot(w.x, w.y, w.z) < DRIVER.still;
  loose.stood = still ? loose.stood + dt : 0;
  if (loose.stood > DRIVER.sleep) body.sleep();
}

/** Are two colliders touching (the last step's contacts, with at least one point the solver used)? Leaves where in `hitPoint`. */
function touching(world: RAPIER.World, a: RAPIER.Collider, b: RAPIER.Collider): boolean {
  let yes = false;
  world.contactPair(a, b, (manifold) => {
    const n = manifold.numSolverContacts();
    if (n === 0) return;
    // The middle of the contact points: a face pressed flat on a face touches at its corners.
    let [x, z] = [0, 0];
    for (let i = 0; i < n; i++) {
      const c = manifold.solverContactPoint(i);
      [x, z] = [x + c.x, z + c.z];
    }
    [hitPoint[0], hitPoint[1]] = [x / n, z / n];
    yes = true;
  });
  return yes;
}

/**
 * Knocks a traffic car out of the flow on the old physics: dynamic from now, moving as it was, plus the
 * impulse of the bump at the point it was touched (so it's shoved and turned the way it
 * was hit); the car that hit it gets the opposite impulse on its velocity from before the
 * bump, instead of the bounce off an unmovable body it just had.
 */
function knock(sim: TrafficSim, bodies: TrafficBodies, rapier: typeof RAPIER, a: Agent, body: RAPIER.RigidBody, hitter: { x: number; z: number }, hitterVel: Vec2, hitterMass: number, hitterBody: RAPIER.RigidBody, hitterVy: number, byPlayer = false) {
  const t = body.translation();
  const h = a.heading;
  const forward: Vec2 = [Math.cos(h), -Math.sin(h)];
  const targetVel: Vec2 = [forward[0] * a.v, forward[1] * a.v];
  const center: Vec2 = [t.x, t.z];
  const half: Vec2 = [a.len / 2, a.width / 2];
  // The solver's contact point, unless it's well off the car (then the box point nearest the hitter).
  const point = Math.hypot(hitPoint[0] - t.x, hitPoint[1] - t.z) < a.len ? closestOnBox(center, forward, half, hitPoint) : closestOnBox(center, forward, half, [hitter.x, hitter.z]);
  const hit = impactOf({ center, forward, half, point, hitterVel, targetVel, hitterMass, targetMass: massOf(a) });
  sim.knock(a.id);
  body.setBodyType(rapier.RigidBodyType.Dynamic, true);
  // Upright (it can spin and slide), unless the player's car hit it hard into its side: then it can roll over too.
  const [dx, dz] = [hitterVel[0] - targetVel[0], hitterVel[1] - targetVel[1]];
  const rolls = byPlayer && knockRoll(dx, dz, forward[0], forward[1]) !== 0;
  body.setEnabledRotations(rolls, true, rolls, true);
  body.setLinvel({ x: targetVel[0], y: 0, z: targetVel[1] }, true);
  body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  // At a point partway in from the contact (a weighted nudge, not a spinning top), and the spin capped.
  const at = leverPoint(center, point);
  body.applyImpulseAtPoint({ x: hit.impulse[0], y: 0, z: hit.impulse[1] }, { x: at[0], y: t.y + 0.6, z: at[1] }, true);
  const w = body.angvel();
  if (Math.abs(w.y) > IMPACT.maxSpin) body.setAngvel({ x: w.x, y: Math.sign(w.y) * IMPACT.maxSpin, z: w.z }, true);
  if (rolls) knockOver(body, dx, dz);
  bodies.loose.set(a.id, { at: bodies.time, still: 0, stood: 0, vx: targetVel[0], vz: targetVel[1], ground: t.y, tipped: false });
  // The hitter keeps what it didn't hand over (only if it was moving into the car at all).
  if (hit.closing > 0.2) hitterBody.setLinvel({ x: hitterVel[0] - hit.impulse[0] / hitterMass, y: hitterVy, z: hitterVel[1] - hit.impulse[1] / hitterMass }, true);
}

/** A knocked car's step on the old physics: its tires (grip sideways, roll along), and back into the flow once it has settled facing along a lane. */
function looseStep(sim: TrafficSim, bodies: TrafficBodies, rapier: typeof RAPIER, a: Agent, body: RAPIER.RigidBody, player: [number, number], dt: number) {
  const t = body.translation();
  const r = body.rotation();
  const heading = headingOf(r);
  sim.moveKnocked(a.id, t.x, -t.z, t.y - (roadY(sim, a) - a.z), heading);
  const loose = bodies.loose.get(a.id);
  if (!loose) return;
  const v = body.linvel();
  const [fx, fz] = [Math.cos(heading), -Math.sin(heading)];
  const along = v.x * fx + v.z * fz;
  const [sx, sz] = [v.x - along * fx, v.z - along * fz];
  const slide = Math.hypot(sx, sz);
  // Tires: sideways speed dies fast, rolling speed slowly.
  const keepSide = slide > 1e-6 ? Math.max(0, slide - KNOCKED.grip * dt) / slide : 0;
  const keepAlong = Math.abs(along) > 1e-6 ? Math.max(0, Math.abs(along) - KNOCKED.rolling * dt) / Math.abs(along) : 0;
  const [nx, nz] = [along * keepAlong * fx + sx * keepSide, along * keepAlong * fz + sz * keepSide];
  body.setLinvel({ x: nx, y: v.y, z: nz }, true);
  [loose.vx, loose.vz] = [nx, nz];
  // On its side or roof it lies there (gone once the player is far off, traffic/sim.ts `knockedGone`).
  const upright = 1 - 2 * (r.x * r.x + r.z * r.z) > KNOCKED.upright;
  const settled = upright && Math.abs(body.angvel().y) < KNOCKED.turn && slide < KNOCKED.slide && Math.abs(along) < KNOCKED.roll;
  loose.still = settled ? loose.still + dt : 0;
  if (bodies.time - loose.at < KNOCKED.after || loose.still < KNOCKED.settle || Math.hypot(a.x - player[0], a.y - player[1]) < KNOCKED.clear) return;
  loose.still = 0;
  if (!sim.rejoin(a.id, t.x, -t.z, a.z, heading, Math.max(0, along))) return;
  bodies.loose.delete(a.id);
  body.setBodyType(rapier.RigidBodyType.KinematicPositionBased, true);
  body.setEnabledRotations(true, true, true, true);
}
