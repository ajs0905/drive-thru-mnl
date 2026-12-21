/**
 * The player's car on the new car model (physics/playerCar.ts) against the map's own static
 * meshes, as the game builds them (car/vehicle.test.ts has the same cases for the old car):
 * walls and buildings stop it, a flyover ramp takes it up, barriers hold it, and crashes are
 * counted for the HUD and the chase while hard braking and drifts aren't.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DriveInput } from '../car/controls';
import { PLAYER_CARS } from '../car/playerCars';
import { buildCollision } from '../geometry/collision';
import type { MapData } from '../map/types';
import { GameCar, playerHandling } from './playerCar';

const DT = 1 / 60;
const SURFACE = { path: 0.12, service: 0.16, minor: 0.2, major: 0.24 };
type Solids = Parameters<typeof buildCollision>[0];

beforeAll(async () => {
  await RAPIER.init();
});

function makeCar(speed = 0, solids?: Solids, id: keyof typeof PLAYER_CARS = 'hot-hatch') {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.3, 0)); // ground top at 0.2, as in Drive.tsx
  if (solids) {
    const solid = buildCollision(solids, { surfaceY: SURFACE });
    if (solid.walls.indices.length) world.createCollider(RAPIER.ColliderDesc.trimesh(solid.walls.vertices, solid.walls.indices).setFriction(0.2).setRestitution(0.1));
    if (solid.structures.indices.length) world.createCollider(RAPIER.ColliderDesc.trimesh(solid.structures.vertices, solid.structures.indices).setFriction(1).setRestitution(0.1));
  }
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.22, 0).setCcdEnabled(true).setCanSleep(false));
  const car = new GameCar(RAPIER, world, body, playerHandling(PLAYER_CARS[id])!);
  const run = { world, body, car, maxTilt: 0, maxImpact: 0 };
  drive(run, {}, 1); // settle on the springs
  if (speed) {
    body.setLinvel({ x: 0, y: 0, z: speed }, true);
    car.drive.lastVel = null; // a speed set from outside isn't a crash
  }
  return run;
}
type Run = ReturnType<typeof makeCar>;

/** Same loop as Car.tsx's physics step. */
function drive(run: Run, partial: Partial<DriveInput>, seconds: number) {
  const input: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, ...partial };
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    run.car.step(input, DT);
    run.world.step();
    run.maxImpact = Math.max(run.maxImpact, run.car.drive.impact);
    const r = run.body.rotation();
    run.maxTilt = Math.max(run.maxTilt, (Math.acos(Math.min(1, 1 - 2 * (r.x * r.x + r.z * r.z))) * 180) / Math.PI);
  }
  return run.car.speed();
}

const front = (run: Run) => run.body.translation().z + run.car.handling.body.halfLength;
const building = (z: number): Solids => ({ buildings: [{ id: 'b', type: 'yes', h: 20, hSrc: 'estimate', rings: [[[-30, -z], [30, -z], [30, -z - 20], [-30, -z - 20]]] } as MapData['buildings'][number]], roads: [] });

describe('the new car in the game', () => {
  it('is only for his three cars (a cop driven for testing keeps the old physics)', () => {
    for (const id of Object.keys(PLAYER_CARS) as (keyof typeof PLAYER_CARS)[]) expect(playerHandling(PLAYER_CARS[id])).not.toBeNull();
  });

  it('stands on its wheels at rest, drawn on the ground, and drives off', () => {
    const run = makeCar();
    expect(run.car.groundY()).toBeCloseTo(0.2, 1);
    expect(run.car.wheel(0).y).toBeGreaterThan(0.2);
    expect(drive(run, { throttle: 1 }, 3)).toBeGreaterThan(10);
    expect(run.car.drive.gearbox.upshifts).toBeGreaterThan(0);
  });

  it('stops at a building instead of driving through it', () => {
    const run = makeCar(25, building(30));
    drive(run, { throttle: 1 }, 3);
    expect(front(run)).toBeLessThan(30.4);
    expect(Math.abs(run.car.speed())).toBeLessThan(3);
  });

  it("doesn't tunnel through a thin wall even at 180 km/h", () => {
    const run = makeCar(50, { buildings: [], roads: [], barriers: [{ id: 'w', kind: 'wall', h: 2.4, points: [[-30, -40], [30, -40]] }] });
    drive(run, { throttle: 1 }, 2);
    expect(front(run)).toBeLessThan(40.4);
  });

  it('scrapes along a wall it hits at a shallow angle instead of stopping dead or flipping', () => {
    const run = makeCar(25, { buildings: [], roads: [], barriers: [{ id: 'w', kind: 'wall', h: 2.4, points: [[-1.2, 0], [4, -120]] }] });
    drive(run, { throttle: 1 }, 2.5);
    expect(run.car.speed()).toBeGreaterThan(12);
    expect(run.maxTilt).toBeLessThan(30);
  });

  it('drives up a ramp onto the flyover and stays on it', () => {
    const ramp: Solids = { buildings: [], roads: [{ id: 'r', highway: 'primary', cls: 'major', w: 9, points: [[0, -10], [0, -20], [0, -90], [0, -300]], z: [0, 0, 7, 7] }] };
    const run = makeCar(15, ramp);
    drive(run, { throttle: 1 }, 6);
    expect(run.body.translation().z).toBeGreaterThan(95);
    expect(run.body.translation().y).toBeGreaterThan(6.8);
    expect(run.car.groundY()).toBeGreaterThan(6.8);
    drive(run, { throttle: 1, steer: 1 }, 2); // into the side barrier
    expect(run.body.translation().y).toBeGreaterThan(6.5);
  });

  it("drives underneath a high flyover, and can't climb onto a raised deck from the side", () => {
    const under = makeCar(15, { buildings: [], roads: [{ id: 'o', highway: 'primary', cls: 'major', w: 12, points: [[-25, -40], [15, -40]], z: [8, 8] }] });
    drive(under, { throttle: 1 }, 4);
    expect(under.body.translation().z).toBeGreaterThan(50);
    expect(under.body.translation().y).toBeLessThan(1);
    const side = makeCar(15, { buildings: [], roads: [{ id: 's', highway: 'primary', cls: 'major', w: 10, points: [[-50, -30], [50, -30]], z: [2, 2] }] });
    drive(side, { throttle: 1 }, 3);
    expect(front(side)).toBeLessThan(25.6);
    expect(side.body.translation().y).toBeLessThan(1);
  });

  it('counts a crash with its change in speed, and can drive away after', () => {
    const run = makeCar(20, building(30));
    drive(run, { throttle: 1 }, 3);
    expect(run.car.drive.impacts).toBeGreaterThanOrEqual(1);
    expect(run.maxImpact).toBeGreaterThan(10);
    drive(run, { brake: 1 }, 2.5);
    expect(run.car.speed()).toBeLessThan(-2);
  });

  it('never mistakes hard braking, a drift or a hard corner for a crash', () => {
    const run = makeCar(25);
    drive(run, { brake: 1 }, 3);
    drive(run, { throttle: 1 }, 4);
    drive(run, { steer: 1, handbrake: true }, 0.4);
    drive(run, { steer: 1, throttle: 1 }, 2);
    drive(run, { steer: -1, throttle: 1 }, 2);
    expect(run.car.drive.impacts).toBe(0);
  });

  it('reads its real speed over the ground for the speedometer, also sideways in a drift', () => {
    const run = makeCar(22);
    drive(run, { throttle: 1 }, 0.5);
    expect(run.car.groundSpeed()).toBeCloseTo(run.car.speed(), 0);
    drive(run, { steer: 1, handbrake: true }, 0.5);
    drive(run, { steer: 1, throttle: 1 }, 0.5);
    expect(run.car.groundSpeed()).toBeGreaterThan(run.car.speed() + 1);
  });

  it('after a reset: standing in first, its crash count kept', () => {
    const run = makeCar(20, building(30));
    drive(run, { throttle: 1 }, 3);
    const impacts = run.car.drive.impacts;
    run.car.reset();
    expect(run.car.drive.impacts).toBe(impacts);
    expect(run.car.drive.drifting).toBe(false);
    expect(run.car.drive.gearbox.gear).toBe(1);
  });
});
