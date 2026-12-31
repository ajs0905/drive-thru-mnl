/**
 * The drive without a screen: the same physics world Drive.tsx builds (the ground, the
 * map's walls and structures as static meshes, a player's car on the car model,
 * physics/playerCar.ts) stepped at 60 Hz by the same step the game runs. Rapier is passed in, so this
 * runs in Node (tests, benchmarks, recording replays) as well as anywhere else.
 *
 * Left out: the pooled bodies near the player (parked cars, roadblock pieces, street
 * furniture). A drive that hits one plays differently here.
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import { inputFromKeys, NO_KEYS, type DriveKeys } from '../car/controls';
import { PLAYER_CARS } from '../car/playerCars';
import { standing } from '../car/spawn';
import { restLift, type CarSpec } from '../car/spec';
import { chassisCollider, newDriveState, resetOnGround, setupWheels, stepVehicle, type DriveState, type VehicleController } from '../car/vehicle';
import { buildCollision, LAND_GROUPS, RAIL_FRICTION, SURFACE_FLAGS } from '../geometry/collision';
import { setHills } from '../geometry/hills';
import { GameCar, NEW_LIFT, playerHandling } from '../physics/playerCar';
import { decodeKeys, keysOf, type Replay } from './replay';

type Rapier = typeof RAPIER;

/** The top of the physics ground and the road surfaces' heights (as in Drive.tsx and cityGeometry.ts). */
export const GROUND_Y = 0.2;
export const SURFACE = { path: 0.12, service: 0.16, minor: 0.2, major: 0.24 };
/** Seconds upside down before the car rights itself (as in Car.tsx). */
const STUCK_RESET = 2;

export interface SimCar {
  world: RAPIER.World;
  body: RAPIER.RigidBody;
  /** The car on the car model, or the old ray-cast vehicle (`oldPhysics`). */
  car: GameCar | null;
  vc: VehicleController | null;
  /** The map's walls and structures (null: none). */
  walls: RAPIER.Collider | null;
  structures: RAPIER.Collider | null;
  decks: RAPIER.Collider | null;
  state: DriveState;
  spec: CarSpec;
  time: number;
  stuck: number;
  /** Map pose and speed, refreshed every step. */
  x: number;
  y: number;
  height: number;
  heading: number;
  speed: number;
}

/** The car driven headless when none is given: the starter. */
const STARTER = PLAYER_CARS['hot-hatch'];

/** A world with the map's static collision and the car at `start` (three.js space); `oldPhysics`: on the ray-cast vehicle, to compare. */
export function createSim(rapier: Rapier, map: Parameters<typeof buildCollision>[0], start: Replay['start'], spec: CarSpec = STARTER, oldPhysics = false): SimCar {
  setHills(map.hills);
  const world = new rapier.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = 1 / 60;
  const solid = buildCollision(map, { surfaceY: SURFACE });
  for (const [x, z, hx, hz] of solid.ground) world.createCollider(rapier.ColliderDesc.cuboid(hx, 0.5, hz).setTranslation(x, GROUND_Y - 0.5, z).setFriction(1));
  const walls = solid.walls.indices.length ? world.createCollider(rapier.ColliderDesc.trimesh(solid.walls.vertices, solid.walls.indices).setFriction(0.2).setRestitution(0.1)) : null;
  if (solid.surface.indices.length) world.createCollider(rapier.ColliderDesc.trimesh(solid.surface.vertices, solid.surface.indices, SURFACE_FLAGS).setFriction(1).setRestitution(0.1));
  if (solid.land.indices.length) world.createCollider(rapier.ColliderDesc.trimesh(solid.land.vertices, solid.land.indices, SURFACE_FLAGS).setFriction(1).setRestitution(0.1).setCollisionGroups(LAND_GROUPS));
  const structures = solid.structures.indices.length ? world.createCollider(rapier.ColliderDesc.trimesh(solid.structures.vertices, solid.structures.indices).setFriction(1).setRestitution(0.1)) : null;
  if (solid.rails.indices.length) world.createCollider(rapier.ColliderDesc.trimesh(solid.rails.vertices, solid.rails.indices, SURFACE_FLAGS).setFriction(RAIL_FRICTION).setRestitution(0.05));
  for (const [x, y, z, hx, hy, hz, yaw] of solid.ends) world.createCollider(rapier.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setRotation(standing(yaw)).setFriction(RAIL_FRICTION).setRestitution(0.05));
  const t = spec.tuning;
  const body = world.createRigidBody(
    rapier.RigidBodyDesc.dynamic()
      .setTranslation(start.x, start.y, start.z)
      .setRotation({ x: 0, y: Math.sin(start.yaw / 2), z: 0, w: Math.cos(start.yaw / 2) })
      .setAngularDamping(t.angularDamping)
      .setLinearDamping(t.linearDamping)
      .setCcdEnabled(!!oldPhysics || !playerHandling(spec))
      .setCanSleep(false),
  );
  const handling = oldPhysics ? null : playerHandling(spec);
  const model = handling ? new GameCar(rapier, world, body, handling) : null;
  let vc: VehicleController | null = null;
  if (!model) {
    world.createCollider(chassisCollider(rapier, spec), body);
    vc = world.createVehicleController(body);
    setupWheels(vc, spec);
  }
  const decks = solid.decks.indices.length ? world.createCollider(rapier.ColliderDesc.trimesh(solid.decks.vertices, solid.decks.indices).setFriction(1).setRestitution(0.1).setCollisionGroups(LAND_GROUPS)) : null;
  const car: SimCar = { world, body, car: model, vc, walls, structures, decks, state: model?.drive ?? newDriveState(), spec, time: 0, stuck: 0, x: 0, y: 0, height: 0, heading: 0, speed: 0 };
  read(car);
  return car;
}

/** How far over the ground the car is put down (m): the new car stands on it, the old one hung from its wheels. */
const lift = (spec: CarSpec, oldPhysics: boolean) => (!oldPhysics && playerHandling(spec) ? NEW_LIFT : restLift(spec));

/** The start pose for a map position and heading, at the car's resting height on the ground. */
export function startAt(p: [number, number], heading: number, spec: CarSpec = STARTER, oldPhysics = false, z = 0): Replay['start'] {
  return { x: p[0], y: z + GROUND_Y + lift(spec, oldPhysics), z: -p[1], yaw: Math.atan2(Math.cos(heading), -Math.sin(heading)) };
}

function read(car: SimCar) {
  const p = car.body.translation();
  const r = car.body.rotation();
  car.x = p.x;
  car.y = -p.z;
  car.height = p.y;
  // The car's forward (+z) in three.js space, as a map heading.
  const fx = 2 * (r.x * r.z + r.w * r.y);
  const fz = 1 - 2 * (r.x * r.x + r.y * r.y);
  car.heading = Math.atan2(-fz, fx);
  car.speed = car.car?.speed() ?? car.vc?.currentVehicleSpeed() ?? 0;
}

/** One 60 Hz step with these keys: the game's step, then the world's. */
export function stepSim(rapier: Rapier, car: SimCar, keys: DriveKeys) {
  const dt = car.world.timestep;
  if (car.stuck > STUCK_RESET) {
    putDown(rapier, car);
    car.stuck = 0;
  }
  if (car.car) car.car.step(inputFromKeys(keys), dt);
  else if (car.vc) stepVehicle(car.vc, car.body, car.spec, car.state, inputFromKeys(keys), dt);
  car.world.step();
  stepSimRead(car, dt);
}

/** Puts the car somewhere (where it is by default), on the ground, standing still; its crash count kept. */
export function putDown(rapier: Rapier, car: SimCar, at?: Parameters<typeof resetOnGround>[5]) {
  resetOnGround(car.world, rapier, car.body, car.spec, GROUND_Y, at, car.car ? NEW_LIFT : undefined);
  if (car.car) car.car.reset();
  else car.state = { ...newDriveState(), impacts: car.state.impacts };
}

/** After a step of `dt` s: the car's time, pose and speed, and how long it's been upside down. */
export function stepSimRead(car: SimCar, dt: number) {
  car.time += dt;
  const r = car.body.rotation();
  car.stuck = 1 - 2 * (r.x * r.x + r.z * r.z) < 0.3 || car.body.translation().y < -20 ? car.stuck + dt : 0;
  read(car);
}

/** Plays a replay from its start; `each` sees the car after every step. Returns the car at the end. */
export function playReplay(rapier: Rapier, map: Parameters<typeof buildCollision>[0], replay: Replay, each?: (car: SimCar, step: number) => void): SimCar {
  const car = createSim(rapier, map, replay.start, PLAYER_CARS[(replay.car ?? 'hot-hatch') as keyof typeof PLAYER_CARS]);
  const masks = decodeKeys(replay.keys);
  const keys = { ...NO_KEYS };
  for (let i = 0; i < masks.length; i++) {
    stepSim(rapier, car, keysOf(masks[i], keys));
    each?.(car, i);
  }
  return car;
}

