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
import { PLAYER_CARS } from '../car/playerCars';
import { copRoll, crashRollStep, newCrashRoll, TAKEDOWN, WEIGHT, weightFor } from '../kamote/takedowns';
import { copHandling, GameCar, playerHandling } from '../physics/playerCar';
import { landStrike, playerHitsCop, touchAlong } from './copHits';
import { rubCar } from './hitCar';
import { createParkedCar } from './parkedBodies';
import { rollPush } from './takedownBodies';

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

const newBody = (world: RAPIER.World) => world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, GROUND, 0).setCcdEnabled(true).setCanSleep(false));
const playerCar = (world: RAPIER.World) => new GameCar(RAPIER, world, newBody(world), playerHandling(PLAYER_CARS['hot-hatch'])!);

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

  it("gives way at 90 km/h instead of stopping the player's car dead, and goes over", () => {
    const hit = into(90);
    expect(hit.after).toBeGreaterThan(35);
    expect(hit.after).toBeLessThan(65);
    expect(hit.tilt).toBeGreaterThan(80);
  });

  it('only rocks at 60 km/h', () => {
    const hit = into(60);
    expect(hit.after).toBeGreaterThan(15);
    expect(hit.tilt).toBeGreaterThan(3);
    expect(hit.tilt).toBeLessThan(45);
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

describe("a cop's PIT", () => {
  /** A Patrol Sedan's PIT on the Hot Hatch at 60 km/h: how far it turned (degrees), and when it had its grip back (s after the hit, null: never). */
  function pit(level: number, counter: boolean) {
    const world = flat();
    const player = playerCar(world);
    const cop = copCar(world, 'patrol-sedan', weightFor('patrol-sedan', 'attack'));
    put(player, 0, 0, 0, 60);
    put(cop, 2.15, -3.4, -0.17, 69);
    let [hit, turned] = [-1, 0];
    let grip: number | null = null;
    for (let i = 0; i < 240; i++) {
      const slip = slipOf(player.body);
      // A quarter of a second to react, then full lock into the slide.
      const steer = counter && hit >= 0 && i > hit + 15 && Math.abs(slip) > 0.09 ? Math.sign(slip) : 0;
      player.step({ ...COAST, throttle: 0.3, steer }, DT);
      cop.step({ ...COAST, throttle: hit < 0 ? 1 : 0, brake: hit < 0 ? 0 : 0.6 }, DT);
      if (hit < 0 && touchAlong(world, player.body, cop.body) !== null) {
        hit = i;
        landStrike(world, cop.body, player.body, 'pit', 1, level);
      }
      world.step();
      if (hit < 0) continue;
      turned = Math.max(turned, Math.abs(degrees(yawOf(player.body))));
      if (i > hit + 12 && grip === null && Math.abs(slipOf(player.body)) < 0.14 && Math.abs(player.body.angvel().y) < 0.5) grip = (i - hit) / 60;
    }
    world.free();
    return { hit, turned, grip };
  }

  it('turns the car more the higher the alert', () => {
    const [low, high] = [pit(1, false), pit(4, false)];
    expect(low.hit).toBeGreaterThan(0);
    expect(low.turned).toBeGreaterThan(30);
    expect(high.turned).toBeGreaterThan(low.turned + 15);
    expect(high.turned).toBeLessThan(130);
  });

  it.each([1, 4])('is caught by steering into the slide (alert %i)', (level) => {
    const { turned, grip } = pit(level, true);
    expect(turned).toBeLessThan(pit(level, false).turned);
    expect(grip).not.toBeNull();
    expect(grip!).toBeLessThan(2.2);
  });
});

describe("the player's hits on a cop", () => {
  /** The Hot Hatch into the side of a cop doing 40 km/h, `along` m ahead of its middle. */
  function into(kind: CopId, kmh: number, along: number) {
    const world = flat();
    const player = playerCar(world);
    const cop = copCar(world, kind, WEIGHT.cruise);
    put(cop, 0, 0, 0, 40);
    put(player, 4.2, along, -Math.PI / 2, kmh);
    const roll = newCrashRoll();
    let [tilt, turned, hit] = [0, 0, false];
    for (let i = 0; i < 150; i++) {
      player.step(COAST, DT);
      cop.step(COAST, DT);
      const d = cop.drive;
      rollPush(cop.body, copRoll(crashRollStep(roll, d.impacts, d.impact, d.impactSide, d.crashing, TAKEDOWN.byPlayer), WEIGHT.cruise) * TAKEDOWN.copRoll);
      if (!hit && d.crashing) {
        hit = true;
        playerHitsCop(world, player.body, cop.body);
      }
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

  it('only rocks a heavy SUV at 60 km/h', () => {
    expect(into('heavy-suv', 60, 0).tilt).toBeLessThan(30);
  });

  it('turns it round from its rear corner, a sedan more than an SUV', () => {
    const [sedan, suv] = [into('patrol-sedan', 60, -1.7), into('heavy-suv', 60, -1.7)];
    expect(sedan.turned).toBeGreaterThan(50);
    expect(suv.turned).toBeGreaterThan(20);
    expect(suv.turned).toBeLessThan(sedan.turned);
    expect(sedan.tilt).toBeLessThan(30);
  });
});
