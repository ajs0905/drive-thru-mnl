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
import { buildCollision, LAND_GROUPS, RAIL_FRICTION, SURFACE_FLAGS } from '../geometry/collision';
import type { MapData } from '../map/types';
import { COPS } from '../car/cops';
import { pacedSpec, rushing, surge, turnGrip } from '../kamote/ai/pace';
import { copRoll, crashRollStep, newCrashRoll, TAKEDOWN, weighted, WEIGHT } from '../kamote/takedowns';
import { copHandling, copPace, GameCar, playerHandling, rolledOnPurpose, pressedOn, shovedAbout } from './playerCar';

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
    if (solid.decks.indices.length) world.createCollider(RAPIER.ColliderDesc.trimesh(solid.decks.vertices, solid.decks.indices).setFriction(1).setRestitution(0.1).setCollisionGroups(LAND_GROUPS));
    if (solid.rails.indices.length) world.createCollider(RAPIER.ColliderDesc.trimesh(solid.rails.vertices, solid.rails.indices, SURFACE_FLAGS).setFriction(RAIL_FRICTION).setRestitution(0.05));
    if (solid.structures.indices.length) world.createCollider(RAPIER.ColliderDesc.trimesh(solid.structures.vertices, solid.structures.indices).setFriction(1).setRestitution(0.1));
  }
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.22, 0).setCanSleep(false));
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

  it('turns into a corner on the brakes, as the old car did, instead of ploughing straight on', () => {
    const run = makeCar(60 / 3.6);
    drive(run, { steer: 1, brake: 1 }, 0.6);
    const yaw = Math.abs(run.body.angvel().y);
    expect(yaw).toBeGreaterThan(0.6); // rad/s, about 35 degrees a second (the old car: 53)
  });

  it('pulls away hard in first gear (the Hot Hatch to 20 km/h in about a second)', () => {
    const run = makeCar();
    let t = 0;
    while (run.car.speed() < 20 / 3.6 && t < 3) t += (drive(run, { throttle: 1 }, 1 / 60), 1 / 60);
    expect(t).toBeLessThan(1.15);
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

/** A Patrol Sedan as copBody.ts makes it: light, at `weight` of its mass, at a chase's pace on a player in `player`. */
function makeCop(player: keyof typeof PLAYER_CARS, level: number, weight: number) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.3, 0));
  const spec = COPS['patrol-sedan'];
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.22, 0).setCanSleep(false));
  const car = new GameCar(RAPIER, world, body, copHandling('patrol-sedan'), WEIGHT.base);
  body.setAdditionalMass(spec.mass * Math.max(0, weight - WEIGHT.base), true);
  car.model.weight = weight;
  car.model.pace = copPace(weighted(pacedSpec(spec, PLAYER_CARS[player], level), weight), spec, PLAYER_CARS[player], car.handling);
  return { world, body, car, maxTilt: 0, maxImpact: 0 };
}

describe('turning (the player: every car was too hard to turn, even on the handbrake)', () => {
  const way = (run: Run) => (Math.atan2(run.body.linvel().x, run.body.linvel().z) * 180) / Math.PI;
  const IDS = Object.keys(PLAYER_CARS) as (keyof typeof PLAYER_CARS)[];

  it('turns every car hard with the gas held, flat on its wheels and never taken for a crash', () => {
    for (const id of IDS) {
      const run = makeCar(100 / 3.6, undefined, id);
      drive(run, { throttle: 1, steer: 1 }, 1);
      expect(way(run), id).toBeGreaterThan(id === 'jeepney' || id === 'fb-van' ? 27 : 39);
      drive(run, { throttle: 1, steer: -1 }, 1);
      expect(run.maxTilt, id).toBeLessThan(8);
      expect(run.car.drive.impacts, id).toBe(0);
    }
  });

  it('comes round on the handbrake: the way it goes, not only its nose', () => {
    for (const id of IDS) {
      const [free, pulled] = [makeCar(110 / 3.6, undefined, id), makeCar(110 / 3.6, undefined, id)];
      drive(free, { throttle: 1, steer: 1 }, 1);
      drive(pulled, { throttle: 1, steer: 1, handbrake: true }, 1);
      expect(way(pulled), id).toBeGreaterThan(way(free) * 1.2);
    }
  });

  it('has some weight: the turn builds up while it is held, eases off after, and a short press is a good deal less of it', () => {
    for (const id of IDS) {
      const run = makeCar(105 / 3.6, undefined, id);
      const yaw = () => (run.body.angvel().y * 180) / Math.PI;
      drive(run, { throttle: 1, steer: 1 }, 0.1);
      const [soon, turned] = [yaw(), way(run)];
      // It answers at once, but not with all it has.
      expect(soon, id).toBeGreaterThan(6);
      drive(run, { throttle: 1, steer: 1 }, 0.3);
      const pressed = way(run) - turned;
      drive(run, { throttle: 1, steer: 1 }, 0.5);
      const held = yaw();
      expect(soon, id).toBeLessThan(held * 0.45);
      expect(pressed, id).toBeLessThan(20);
      drive(run, { throttle: 1 }, 0.1);
      expect(yaw(), id).toBeGreaterThan(held * 0.25);
      drive(run, { throttle: 1 }, 0.4);
      expect(Math.abs(yaw()), id).toBeLessThan(6);
    }
  });

  it('turns in at once at the speed of a corner', () => {
    for (const id of IDS) {
      const at = (kmh: number) => {
        const run = makeCar(kmh / 3.6, undefined, id);
        const from = way(run);
        drive(run, { throttle: 0.3, steer: 1 }, 0.4);
        return way(run) - from;
      };
      expect(at(65), id).toBeGreaterThan(at(110) * 1.2);
    }
  });

  it('keeps a quick tap of the steering a small correction', () => {
    for (const id of IDS) {
      const run = makeCar(140 / 3.6, undefined, id);
      drive(run, { throttle: 1, steer: 1 }, 0.13);
      drive(run, { throttle: 1 }, 1);
      expect(way(run), id).toBeLessThan(9);
      expect(Math.abs(run.body.angvel().y), id).toBeLessThan(0.05);
    }
  });
});

describe('the cops on the new car model', () => {
  it('a cop thrown sideways gets hold again at once, unless it was hit', () => {
    const slid = (hit: boolean) => {
      const run = makeCop('supercar', 4, WEIGHT.base);
      drive(run, { throttle: 1 }, 3);
      const v = run.body.linvel();
      if (hit) run.car.model.knocked(0.3);
      run.body.setLinvel({ x: v.z * 0.5, y: v.y, z: v.z * 0.85 }, true);
      drive(run, { throttle: 0.5 }, 0.3);
      return Math.abs(run.car.model.telemetry.slip);
    };
    expect(slid(false)).toBeLessThan(0.12);
    expect(slid(true)).toBeGreaterThan(slid(false) * 1.5);
  });

  it('a cop at a chase\'s pace pulls away from the car it chases, Hot Hatch or Supercar, more at a higher level', () => {
    for (const player of ['hot-hatch', 'supercar'] as const) {
      const theirs = drive(makeCar(0, undefined, player), { throttle: 1 }, 5);
      const low = drive(makeCop(player, 1, WEIGHT.base), { throttle: 1 }, 5);
      const high = drive(makeCop(player, 4, WEIGHT.base), { throttle: 1 }, 5);
      expect(low).toBeGreaterThan(theirs);
      expect(high).toBeGreaterThan(low);
    }
  });

  it('pulls as hard made heavy for a ram as at its cruising weight', () => {
    const light = drive(makeCop('supercar', 3, WEIGHT.base), { throttle: 1 }, 4);
    const heavy = drive(makeCop('supercar', 3, WEIGHT.attack['patrol-sedan']), { throttle: 1 }, 4);
    expect(Math.abs(heavy - light) / light).toBeLessThan(0.06);
  });

  it('has the Heavy SUVs corner like the sedans once they are the chasers (level 5), and not before', () => {
    expect(copHandling('heavy-suv', true).tires).toBe(copHandling('highway-sedan').tires);
    expect(copHandling('heavy-suv', true).steering).toBe(copHandling('highway-sedan').steering);
    expect(copHandling('heavy-suv', true).mass).toBe(copHandling('heavy-suv').mass);
    expect(copHandling('heavy-suv').tires).not.toBe(copHandling('highway-sedan').tires);
    expect(copHandling('light-suv', true)).toBe(copHandling('light-suv'));
  });

  it("goes over when the Hot Hatch T-bones it at 60 km/h with the chase's crash roll (kamote/takedowns.ts), which the steady assist lets through", () => {
    const tilt = (push: number, onPurpose: boolean) => {
      const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
      world.timestep = DT;
      world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.3, 0));
      const player = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.22, -12).setCanSleep(false));
      const car = new GameCar(RAPIER, world, player, playerHandling(PLAYER_CARS['hot-hatch'])!);
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.22, 0).setRotation({ x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }).setCanSleep(false));
      const cop = new GameCar(RAPIER, world, body, copHandling('patrol-sedan'), WEIGHT.base);
      cop.model.weight = WEIGHT.base;
      const still: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
      const step = () => {
        car.step(still, DT);
        cop.step(still, DT);
        const d = cop.drive;
        const roll = copRoll(crashRollStep(rolled, d.impacts, d.impact, d.impactSide, d.crashing, TAKEDOWN.byPlayer), cop.model.weight) * push;
        if (roll) {
          // As scene/takedownBodies.ts rollPush: about the nose-to-tail axis.
          const r = body.rotation();
          const [fx, fz] = [2 * (r.x * r.z + r.w * r.y), 1 - 2 * (r.x * r.x + r.y * r.y)];
          const w = body.angvel();
          body.setAngvel({ x: w.x + fx * roll, y: w.y, z: w.z + fz * roll }, true);
          if (onPurpose) rolledOnPurpose(body);
        }
        world.step();
      };
      const rolled = newCrashRoll();
      for (let i = 0; i < 60; i++) step();
      player.setLinvel({ x: 0, y: 0, z: 60 / 3.6 }, true);
      car.drive.lastVel = null;
      let most = 0;
      for (let i = 0; i < 90; i++) {
        step();
        const r = body.rotation();
        most = Math.max(most, (Math.acos(Math.min(1, 1 - 2 * (r.x * r.x + r.z * r.z))) * 180) / Math.PI);
      }
      world.free();
      return most;
    };
    expect(tilt(TAKEDOWN.copRoll, true)).toBeGreaterThan(75);
    expect(tilt(TAKEDOWN.newRoll, true)).toBeGreaterThan(tilt(TAKEDOWN.newRoll, false));
  });

  /** A Heavy SUV as a manhunt's chaser, `more` of its pace catching up with the MNL 11, doing `speed` m/s. */
  function chaser(more: number, speed: number, smooth = surge(more)) {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = DT;
    world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.3, 0));
    const [spec, player] = [COPS['heavy-suv'], PLAYER_CARS.hypercar];
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.22, 0).setCanSleep(false));
    const car = new GameCar(RAPIER, world, body, copHandling('heavy-suv', true), WEIGHT.base);
    car.model.weight = WEIGHT.base;
    const run = { world, body, car, maxTilt: 0, maxImpact: 0 };
    drive(run, {}, 1);
    body.setLinvel({ x: 0, y: 0, z: speed }, true);
    car.drive.lastVel = null;
    car.model.pace = { ...copPace(weighted(pacedSpec(spec, player, 5, more, rushing(5, more, speed)), WEIGHT.base), spec, player, car.handling, smooth), turn: turnGrip(5, more) };
    return run;
  }

  it('pulling and turning harder than any player can is not a crash, and the tall ones stay on their wheels out of a corner', () => {
    const run = chaser(0.9, 15);
    drive(run, { throttle: 0.3, steer: 1 }, 1);
    drive(run, { throttle: 1, steer: 1 }, 2);
    expect(run.car.speed()).toBeGreaterThan(25);
    expect(run.car.drive.impacts).toBe(0);
    expect(run.maxTilt).toBeLessThan(15);
  });

  it('surging past, its nose stays level and its pull steady through the gears', () => {
    const look = (smooth: number) => {
      const run = chaser(0.85, 18, smooth);
      // Into its gear first.
      drive(run, { throttle: 0.2 }, 1);
      const from = run.car.speed();
      let [high, low, jolt, was, before] = [-90, 90, 0, run.car.speed(), 0];
      for (let i = 0; i < 90; i++) {
        drive(run, { throttle: 1 }, DT);
        const r = run.body.rotation();
        const nose = (Math.asin(2 * (r.y * r.z - r.w * r.x)) * 180) / Math.PI;
        [high, low] = [Math.max(high, nose), Math.min(low, nose)];
        const pull = (run.car.speed() - was) / DT;
        jolt = Math.max(jolt, Math.abs(pull - before));
        [was, before] = [run.car.speed(), pull];
      }
      return { rock: high - low, jolt, gained: run.car.speed() - from };
    };
    const [level, raw] = [look(1), look(0)];
    expect(level.rock).toBeLessThan(1);
    expect(level.rock).toBeLessThan(raw.rock / 3);
    expect(level.jolt).toBeLessThan(raw.jolt / 2);
    // And it still gets there.
    expect(level.gained).toBeGreaterThan(15);
  });

  it('stays the right way up and on the ground in a hard corner at speed', () => {
    const run = makeCop('supercar', 3, WEIGHT.base);
    drive(run, { throttle: 1 }, 4);
    drive(run, { throttle: 0.6, steer: 1 }, 3);
    expect(run.maxTilt).toBeLessThan(20);
    expect(run.car.groundY()).not.toBeNull();
  });
});

describe('knocked about', () => {
  it('settles flat after a knock: the stiff cars do not rock by themselves', () => {
    for (const id of ['sports-coupe', 'muscle-car', 'supercar', 'hypercar'] as const) {
      for (const speed of [0, 8]) {
        const run = makeCar(speed, undefined, id);
        run.body.setAngvel({ x: 0, y: 0, z: 2 }, true);
        run.body.setLinvel({ ...run.body.linvel(), y: 1.6 }, true);
        drive(run, {}, 3);
        let [most, least] = [-Infinity, Infinity];
        for (let i = 0; i < 60; i++) {
          drive(run, {}, DT);
          const r = run.body.rotation();
          const roll = (Math.asin(2 * (r.x * r.y + r.w * r.z)) * 180) / Math.PI;
          [most, least] = [Math.max(most, roll), Math.min(least, roll)];
        }
        expect(most - least, `${id} at ${speed}`).toBeLessThan(0.1);
      }
    }
  });

  it('is pushed less far sideways by a cop, its tires biting, than by the same knock from anything else', () => {
    const slide = (cop: boolean) => {
      const run = makeCar(14, undefined, 'supercar');
      const x = run.body.translation().x;
      run.body.setLinvel({ ...run.body.linvel(), x: 8 }, true);
      if (cop) shovedAbout(run.body);
      drive(run, {}, 1.5);
      return Math.abs(run.body.translation().x - x);
    };
    expect(slide(true)).toBeLessThan(slide(false) * 0.85);
  });

  it('lets a chaser brake harder than its own tires would', () => {
    const stop = (brake: number) => {
      const run = makeCop('supercar', 4, WEIGHT.base);
      drive(run, { throttle: 1 }, 5);
      run.car.model.pace = { ...run.car.model.pace, brake };
      const from = run.car.speed();
      const z = run.body.translation().z;
      let t = 0;
      for (; run.car.speed() > 1 && t < 8; t += DT) drive(run, { brake: 1 }, DT);
      return (run.body.translation().z - z) / (from * from);
    };
    expect(stop(1.7)).toBeLessThan(stop(1) * 0.75);
  });

  /** Full gas from standing for `seconds`, with cops up against it on `side` (weighed 5.5 each, as in the manhunt) for the first `held` s. */
  const pulls = (side: 'ahead' | 'behind' | 'beside', cops: number, held: number, seconds: number, from = 0) => {
    const run = makeCar(0, undefined, 'supercar');
    while (run.car.speed() < from) drive(run, { throttle: 1 }, DT);
    for (let t = 0; t < seconds; t += DT) {
      for (let k = 0; k < cops && t < held; k++) pressedOn(run.body, side, 5.5);
      drive(run, { throttle: 1 }, DT);
    }
    return run.car.speed();
  };

  it('pulls weakly against a cop in its way, and as ever with one behind it', () => {
    const free = pulls('ahead', 0, 0, 1.5);
    expect(pulls('ahead', 1, 9, 1.5)).toBeLessThan(free * 0.6);
    expect(pulls('behind', 3, 9, 1.5)).toBeCloseTo(free, 1);
  });

  it('is slowed a little by cops along its sides, and still gets away from them', () => {
    const free = pulls('beside', 0, 0, 1.5, 10);
    const held = pulls('beside', 3, 9, 1.5, 10);
    expect(held).toBeLessThan(free - 1);
    expect(held).toBeGreaterThan(12);
  });

  it('has all of its pull back at once when they let go, however many there were', () => {
    // Held for 1 s, then free for 3 s: as fast as one that starts then, but for a moment.
    for (const cops of [1, 4]) expect(pulls('ahead', cops, 1, 4)).toBeGreaterThan(pulls('ahead', 0, 0, 2.8));
    expect(pulls('beside', 4, 1, 4)).toBeGreaterThan(pulls('beside', 0, 0, 2.8));
  });
});
