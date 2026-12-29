/**
 * Hits on the new car physics, in the real physics engine on flat ground: parked cars
 * (parkedBodies.ts), the cops' strikes and the player's hits on cops (copHits.ts), and
 * head-on crashes at the cops' weights (kamote/takedowns.ts).
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DriveInput } from '../car/controls';
import { COPS, type CopId } from '../car/cops';
import { PARKED_MODELS } from '../car/parked';
import { PLAYER_CAR_IDS, PLAYER_CARS, type PlayerCarId } from '../car/playerCars';
import { sideRoll, TAKEDOWN, WEIGHT, weightFor } from '../kamote/takedowns';
import type { GameSession } from '../game/session';
import { IDLE_PART } from '../kamote/ai/director';
import type { Unit } from '../kamote/units';
import { copHandling, copPace, GameCar, playerHandling, steeringOf } from '../physics/playerCar';
import { newDriver } from '../kamote/ai/driver';
import { pursue } from '../kamote/ai/brain';
import { pacedSpec } from '../kamote/ai/pace';
import { CopBody } from './copBody';
import { intoSide, landStrike, leanPit, playerHitsCop, touchAlong } from './copHits';
import { DriveSession } from './driveSession';
import { rubCar } from './hitCar';
import { createParkedCar } from './parkedBodies';
import { holdRoll } from './takedownBodies';

beforeAll(async () => {
  await RAPIER.init();
});

const GROUND = 0.2;
const DT = 1 / 60;
const KMH = 3.6;
const COAST: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };

function flat() {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(2000, 0.5, 2000).setTranslation(0, GROUND - 0.5, 0).setFriction(1));
  return world;
}

/** Puts a car at (x, z) facing `yaw`, moving that way at `kmh`. */
function put(car: GameCar, x: number, z: number, yaw: number, kmh: number) {
  car.body.setTranslation({ x, y: GROUND, z }, true);
  car.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
  car.body.setLinvel({ x: (Math.sin(yaw) * kmh) / KMH, y: 0, z: (Math.cos(yaw) * kmh) / KMH }, true);
  car.reset();
}

const newBody = (world: RAPIER.World) => world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, GROUND, 0).setCanSleep(false));
const playerCar = (world: RAPIER.World, id: PlayerCarId = 'hot-hatch') => new GameCar(RAPIER, world, newBody(world), playerHandling(PLAYER_CARS[id])!);

function copCar(world: RAPIER.World, kind: CopId, weight: number) {
  const car = new GameCar(RAPIER, world, newBody(world), copHandling(kind), WEIGHT.base);
  rubCar(RAPIER, car, false);
  car.body.setAdditionalMass(COPS[kind].mass * (weight - WEIGHT.base), true);
  car.model.weight = weight;
  return car;
}

const yawOf = (b: RAPIER.RigidBody) => {
  const r = b.rotation();
  return Math.atan2(2 * (r.x * r.z + r.w * r.y), 1 - 2 * (r.x * r.x + r.y * r.y));
};
const degrees = (a: number) => (Math.atan2(Math.sin(a), Math.cos(a)) * 180) / Math.PI;
const tiltOf = (b: RAPIER.RigidBody) => {
  const r = b.rotation();
  return (Math.acos(Math.max(-1, Math.min(1, 1 - 2 * (r.x * r.x + r.z * r.z)))) * 180) / Math.PI;
};
/** How far its nose is from where it's going (rad). */
const slipOf = (b: RAPIER.RigidBody) => {
  const v = b.linvel();
  return Math.hypot(v.x, v.z) < 2 ? 0 : (degrees(Math.atan2(v.x, v.z) - yawOf(b)) * Math.PI) / 180;
};

describe('a parked car', () => {
  /** The Hot Hatch into a parked sedan's side: its speed 0.3 s later (km/h), and how far the parked car went and tilted. */
  function into(kmh: number, seconds = 8) {
    const world = flat();
    const player = playerCar(world);
    put(player, -4.4, 0, Math.PI / 2, 0);
    const parked = createParkedCar(RAPIER, world, { p: [0, 0], rot: -Math.PI / 2, v: PARKED_MODELS.findIndex((m) => m.name === 'sedan') }, GROUND);
    for (let i = 0; i < 5; i++) world.step();
    const asleep = parked.body.isSleeping();
    put(player, -4.4, 0, Math.PI / 2, kmh);
    let [hit, after, tilt] = [-1, 0, 0];
    for (let i = 0; i < seconds * 60; i++) {
      player.step(hit >= 0 && i > hit + 18 ? { ...COAST, brake: 1 } : COAST, DT);
      parked.step(world, player.body, DT);
      world.step();
      if (hit < 0 && touchAlong(world, player.body, parked.body) !== null) hit = i;
      if (hit >= 0 && i === hit + 18) after = player.body.linvel().x * KMH;
      tilt = Math.max(tilt, tiltOf(parked.body));
    }
    const t = parked.body.translation();
    const out = { asleep, after, tilt, went: Math.hypot(t.x, t.z), sleeps: parked.body.isSleeping() };
    world.free();
    return out;
  }

  it('sleeps until it is hit, slides on its tires, and sleeps again', () => {
    const hit = into(30);
    expect(hit.asleep).toBe(true);
    expect(hit.went).toBeGreaterThan(0.5);
    expect(hit.tilt).toBeLessThan(10);
    expect(hit.sleeps).toBe(true);
  });

  it("gives way at 90 km/h instead of stopping the player's car dead, and stays on its wheels", () => {
    const hit = into(90);
    expect(hit.after).toBeGreaterThan(35);
    expect(hit.after).toBeLessThan(65);
    expect(hit.tilt).toBeLessThan(45);
  });

  it('goes over from a really fast hit into its doors (120 km/h)', () => {
    const hit = into(120);
    expect(hit.after).toBeGreaterThan(45);
    expect(hit.tilt).toBeGreaterThan(80);
  });
});

describe('a cop head on', () => {
  it.each(['patrol-sedan', 'highway-sedan', 'light-suv', 'heavy-suv'] as const)("stops the Hot Hatch at 60 km/h each, without throwing it far back (%s)", (kind) => {
    const world = flat();
    const player = playerCar(world);
    const cop = copCar(world, kind, weightFor(kind, 'headOn'));
    put(player, 0, 0, 0, 60);
    put(cop, 0, 7, Math.PI, 60);
    let back = 60;
    for (let i = 0; i < 120; i++) {
      player.step(COAST, DT);
      cop.step(COAST, DT);
      world.step();
      back = Math.min(back, player.body.linvel().z * KMH);
    }
    world.free();
    expect(back).toBeLessThan(5);
    expect(back).toBeGreaterThan(-28);
  });
});

describe('a wrecked cop', () => {
  it('lies asleep, and is shoved along when something hits it', () => {
    const world = flat();
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, GROUND, 0).setCanSleep(true));
    const unit = { id: 1, kind: 'highway-sedan', role: 'disabled', spot: { p: [0, 0], heading: 0, z: 0 }, part: IDLE_PART, startSpeed: 0, charge: 0 } as unknown as Unit;
    const game = { chase: null, director: {} } as unknown as GameSession;
    const player = playerCar(world);
    put(player, -12, 0, Math.PI / 2, 0);
    const cop = new CopBody(unit, body, { x: 0, y: GROUND, z: 0, yaw: 0 }, { world, rapier: RAPIER, game, session: new DriveSession(), groundY: GROUND, blockers: [{ current: null }, { current: null }, { current: null }], player: { current: player.body } });
    const run = (seconds: number) => {
      for (let t = 0; t < seconds; t += DT) {
        player.step(COAST, DT);
        cop.step();
        world.step();
      }
    };
    run(3);
    expect(body.isSleeping()).toBe(true);
    const from = body.translation().x;
    put(player, -8, 0, Math.PI / 2, 50);
    run(1);
    expect(body.isSleeping()).toBe(false);
    run(8);
    expect(body.translation().x - from).toBeGreaterThan(1);
    // And back to sleep.
    expect(body.isSleeping()).toBe(true);
    world.free();
  });
});

describe('a wall', () => {
  it.each([54, 80, 116])('stops a car at %i m/s, at any angle, without the engine\'s own continuous collision detection', (speed) => {
    for (const angle of [0, 0.4, 0.8, 1.2]) {
      const world = flat();
      // Like the map's: triangles, no thickness.
      world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array([-200, 0, 30, 200, 0, 30, 200, 8, 30, -200, 8, 30]), new Uint32Array([0, 1, 2, 0, 2, 3])).setFriction(0.2));
      const car = playerCar(world, 'hypercar');
      put(car, 0, 0, angle, speed * KMH);
      let furthest = 0;
      for (let i = 0; i < 150; i++) {
        car.step({ ...COAST, throttle: 1 }, DT);
        world.step();
        furthest = Math.max(furthest, car.body.translation().z);
      }
      expect(furthest, `at ${angle}`).toBeGreaterThan(20);
      expect(furthest, `at ${angle}`).toBeLessThan(30);
      world.free();
    }
  });
});

describe("a cop's PIT", () => {
  type Player = 'nothing' | 'against' | 'late';
  /**
   * A Highway Sedan going for a PIT on the Hot Hatch at 60 km/h with its own driving: how hard
   * it got to lean, how far the car turned and slid (degrees), when it went (s of leaning) and
   * whether it had its grip back at the end. `tap`: it lets go after 8 steps of touching.
   * The player does nothing, steers against it, or only catches the slide after.
   */
  function pit(level: number, me: Player, tap = false, id: PlayerCarId = 'hot-hatch') {
    const world = flat();
    const kind = 'highway-sedan';
    const player = playerCar(world, id);
    const cop = copCar(world, kind, weightFor(kind, 'attack'));
    const paced = pacedSpec(COPS[kind], PLAYER_CARS[id], level);
    cop.model.pace = copPace(paced, COPS[kind], PLAYER_CARS[id], copHandling(kind));
    put(player, 0, 0, 0, 60);
    put(cop, 2.6, -7, 0, 60);
    const d = newDriver();
    const out: DriveInput = { ...COAST };
    const mapped = (b: RAPIER.RigidBody, car: GameCar) => ({ p: [b.translation().x, -b.translation().z] as [number, number], heading: yawOf(b) - Math.PI / 2, speed: car.speed(), half: car === player ? PLAYER_CARS[id].halfExtents[2] : undefined });
    let [lean, most, turned, slid, touched, went, first] = [0, 0, 0, 0, 0, -1, -1];
    for (let i = 0; i < 300; i++) {
      const slip = slipOf(player.body);
      let steer = 0;
      if (me === 'against' && first >= 0 && i > first + 12) steer = went < 0 ? Math.max(-1, Math.min(1, slip * 8)) : Math.abs(slip) > 0.09 ? Math.sign(slip) : 0;
      if (me === 'late' && went >= 0 && i > went + 15 && Math.abs(slip) > 0.09) steer = Math.sign(slip);
      player.step({ ...COAST, throttle: went < 0 ? 0.6 : 0.3, steer }, DT);
      const off = went >= 0 || (tap && touched > 8);
      if (!off) pursue(d, mapped(cop.body, cop), mapped(player.body, player), true, paced.tuning.topSpeed, DT, out, undefined, 'rear-left', 'tight', { level, suv: false, move: 'pit', calm: false });
      cop.step(off ? { ...COAST, brake: 0.4, steer: 0.4 } : out, DT);
      if (touchAlong(world, player.body, cop.body) !== null) {
        touched++;
        if (first < 0) first = i;
      }
      if (!off && d.move === 'pit') {
        lean = leanPit(world, cop.body, player.body, 1, level, lean, steeringOf(player.body), DT);
        most = Math.max(most, lean);
        if (lean >= 1) went = i;
      }
      world.step();
      if (first < 0) continue;
      turned = Math.max(turned, Math.abs(degrees(yawOf(player.body))));
      slid = Math.max(slid, Math.abs(degrees(slipOf(player.body))));
    }
    const grip = Math.abs(slipOf(player.body)) < 0.14;
    world.free();
    return { touched, most, turned, slid, grip, after: went < 0 ? null : (went - first) / 60 };
  }

  it('is a push that builds up: a tap only nudges the car, and it holds the road', () => {
    for (const level of [2, 5]) {
      const tap = pit(level, 'nothing', true);
      expect(tap.touched).toBeGreaterThan(0);
      expect(tap.most).toBeLessThan(0.4);
      expect(tap.slid).toBeLessThan(18);
      expect(tap.grip).toBe(true);
    }
  });

  it('spins it once the cop has leant on it for half a second or so, sooner at higher alerts', () => {
    const [low, high] = [pit(2, 'nothing'), pit(4, 'nothing')];
    for (const p of [low, high]) {
      expect(p.after).toBeGreaterThan(0.45);
      expect(p.after).toBeLessThan(1);
      expect(p.slid).toBeGreaterThan(40);
    }
    expect(high.after!).toBeLessThan(low.after!);
  });

  it.each(PLAYER_CAR_IDS)('finds the rear corner of every car, short or long, and turns it (%s)', (id) => {
    const p = pit(3, 'nothing', false, id);
    expect(p.after).toBeGreaterThan(0.45);
    expect(p.after).toBeLessThan(1);
    expect(p.slid).toBeGreaterThan(25);
    // Steering against it holds it: the long jeepney may let go after a while, but it hardly turns.
    const fought = pit(3, 'against', false, id);
    if (id === 'jeepney') expect(fought.slid).toBeLessThan(12);
    else expect(fought.after).toBeNull();
  });

  it.each([2, 3, 4])('is held off by steering against it (alert %i)', (level) => {
    const fought = pit(level, 'against');
    expect(fought.after).toBeNull();
    expect(fought.slid).toBeLessThan(pit(level, 'nothing').slid);
  });

  it.each([2, 4])('is still caught by steering into the slide once it goes (alert %i)', (level) => {
    expect(pit(level, 'late').grip).toBe(true);
  });

  it('has no hold from right behind, or on the front half', () => {
    const world = flat();
    const player = playerCar(world);
    const cop = copCar(world, 'heavy-suv', weightFor('heavy-suv', 'attack'));
    put(player, 0, 0, 0, 80);
    put(cop, 0.5, -5.2, 0, 100);
    let [lean, touched] = [0, false];
    for (let i = 0; i < 120; i++) {
      player.step({ ...COAST, throttle: 0.5 }, DT);
      cop.step(COAST, DT);
      touched ||= touchAlong(world, player.body, cop.body) !== null;
      lean = Math.max(lean, leanPit(world, cop.body, player.body, 1, 4, lean, 0, DT));
      world.step();
    }
    world.free();
    expect(touched).toBe(true);
    expect(lean).toBe(0);
  });

  it.each(['ram', 'shunt'] as const)("from right behind is only a bump: the car doesn't swerve (%s)", (move) => {
    const world = flat();
    const player = playerCar(world);
    const cop = copCar(world, 'heavy-suv', weightFor('heavy-suv', 'attack'));
    put(player, 0, 0, 0, 80);
    put(cop, 0.5, -5.2, 0, 100);
    let [landed, turned, touched] = [false, 0, false];
    for (let i = 0; i < 120; i++) {
      player.step({ ...COAST, throttle: 0.5 }, DT);
      cop.step({ ...COAST, brake: touched ? 0.6 : 0 }, DT);
      if (!landed && touchAlong(world, player.body, cop.body) !== null) {
        touched = true;
        landed = landStrike(world, cop.body, player.body, move, 1, 4);
      }
      world.step();
      turned = Math.max(turned, Math.abs(degrees(yawOf(player.body))));
    }
    world.free();
    expect(touched).toBe(true);
    expect(landed).toBe(move === 'shunt');
    expect(turned).toBeLessThan(8);
  });
});

describe("the player's hits on a cop", () => {
  /** The Hot Hatch into the side of a cop doing 40 km/h, `along` m ahead of its middle, `angle` degrees off the cop's way (90: square into its side). */
  function into(kind: CopId, kmh: number, along: number, angle = 90) {
    const world = flat();
    const player = playerCar(world);
    const cop = copCar(world, kind, WEIGHT.cruise);
    put(cop, 0, 0, 0, 40);
    // So it gets there 0.3 s later, wherever the cop is by then.
    const [a, away] = [(angle * Math.PI) / 180, 2.1 + (kmh / KMH) * 0.3];
    put(player, 0.95 + Math.sin(a) * away, along + (40 / KMH) * 0.3 - Math.cos(a) * away, -a, kmh);
    const [was, playerWas] = [{ x: 0, z: 0 }, { x: 0, z: 0 }];
    let [tilt, turned, hit, roll, rollFor] = [0, 0, false, 0, 0];
    for (let i = 0; i < 150; i++) {
      player.step(COAST, DT);
      cop.step(COAST, DT);
      if (!hit && cop.drive.crashing) {
        hit = true;
        playerHitsCop(world, player.body, cop.body);
        [roll, rollFor] = [sideRoll(intoSide(world, cop.body, player.body, was, playerWas), WEIGHT.cruise), TAKEDOWN.bySide.hold];
      }
      if (rollFor-- > 0) holdRoll(cop.body, roll);
      Object.assign(was, cop.body.linvel());
      Object.assign(playerWas, player.body.linvel());
      world.step();
      tilt = Math.max(tilt, tiltOf(cop.body));
      turned = Math.max(turned, Math.abs(degrees(yawOf(cop.body))));
    }
    world.free();
    return { tilt, turned };
  }

  it.each(['patrol-sedan', 'highway-sedan', 'light-suv', 'heavy-suv'] as const)('puts it on its side or roof at 90 km/h into the doors (%s)', (kind) => {
    expect(into(kind, 90, 0).tilt).toBeGreaterThan(80);
  });

  it.each(['patrol-sedan', 'highway-sedan', 'light-suv', 'heavy-suv'] as const)('and at an angle, 100 km/h at 60 degrees (%s)', (kind) => {
    expect(into(kind, 100, 0, 60).tilt).toBeGreaterThan(80);
  });

  it('only rocks it in a brush along its side, or a slow hit', () => {
    expect(into('patrol-sedan', 60, 0, 20).tilt).toBeLessThan(30);
    expect(into('patrol-sedan', 25, 0).tilt).toBeLessThan(30);
  });

  it('turns it round from its rear corner, a sedan more than an SUV', () => {
    const [sedan, suv] = [into('patrol-sedan', 60, -2), into('heavy-suv', 60, -2)];
    expect(sedan.turned).toBeGreaterThan(40);
    expect(suv.turned).toBeGreaterThan(20);
    expect(suv.turned).toBeLessThan(sedan.turned);
    expect(sedan.tilt).toBeLessThan(30);
  });
});

describe('the Armored Truck meeting the player nose to nose', () => {
  /** Both at `kmh`, the truck `off` m to the side: whether its hit ended the chase (copBody.ts `wreckPlayer`, on the bodies alone). */
  function meet(role: string, sparing: boolean, kmh = 60, off = 0, id: PlayerCarId = 'hypercar', aside = false) {
    const world = flat();
    const player = playerCar(world, id);
    const truck = copCar(world, 'armored-truck', weightFor('armored-truck', 'cruise'));
    put(player, 0, 0, aside ? Math.PI / 2 : 0, aside ? 0 : kmh);
    put(truck, off, 22, Math.PI, kmh);
    let wrecked = false;
    const pose = (car: GameCar) => ({ p: [car.body.translation().x, -car.body.translation().z] as [number, number], heading: yawOf(car.body) - Math.PI / 2, speed: car.speed() });
    const cop = Object.assign(Object.create(CopBody.prototype), {
      s: { car: truck, collider: truck.colliders[0], wrecking: false, wreckAge: 0 },
      unit: { role, charge: 0, kind: 'armored-truck' },
      game: { chasing: true, director: { sparing }, wreck: () => (wrecked = true), wreckComing: () => {} },
      body: truck.body,
      world,
      player: { current: player.body },
      spec: COPS['armored-truck'],
      session: { spec: PLAYER_CARS[id], car: { height: GROUND } },
    }) as { wreckPlayer(cop: object, player: object): void };
    for (let i = 0; i < 80 && !wrecked; i++) {
      player.step(COAST, DT);
      truck.step(COAST, DT);
      cop.wreckPlayer(pose(truck), pose(player));
      world.step();
    }
    world.free();
    return wrecked;
  }

  it('wrecks every car, charging or already driving off after it missed', () => {
    for (const id of PLAYER_CAR_IDS) for (const role of ['ambush', 'leave']) expect([id, role, meet(role, false, 60, 0, id)]).toEqual([id, role, true]);
  });

  it('takes less of the noses meeting the faster it is, and not one while the player is getting over a hit', () => {
    // Their noses 45 cm over each other.
    const off = COPS['armored-truck'].halfExtents[0] + PLAYER_CARS.hypercar.halfExtents[0] - 0.45;
    expect(meet('ambush', false, 35, off)).toBe(false);
    expect(meet('ambush', false, 110, off)).toBe(true);
    expect(meet('ambush', true)).toBe(false);
    expect(meet('disabled', false)).toBe(false);
  });

  it('is a hard hit, not a wreck, into the side', () => {
    expect(meet('ambush', false, 80, 0, 'hypercar', true)).toBe(false);
  });
});
