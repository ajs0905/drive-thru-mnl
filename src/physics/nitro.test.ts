/**
 * Nitro (car/nitro.ts) on the real car model: every car that has it goes faster at every
 * level, its hardest pull isn't taken for a crash, it doesn't throw the car round in a bend,
 * and running out doesn't feel like braking.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { Nitro, NITRO_KITS, PIPES, type NitroKit } from '../car/nitro';
import { PLAYER_CARS, type PlayerCarId } from '../car/playerCars';
import { GameCar, playerHandling } from './playerCar';

const DT = 1 / 60;
const CARS = Object.keys(PIPES) as PlayerCarId[];

beforeAll(async () => {
  await RAPIER.init();
});

/** Full gas up to `from` km/h, then a whole tank of `kit` (null: none, for as long as level 1's), with this much steering. */
function burn(id: PlayerCarId, kit: NitroKit | null, from: number, steer = 0) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.timestep = DT;
  world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.3, 0));
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.22, 0).setCanSleep(false));
  const car = new GameCar(RAPIER, world, body, playerHandling(PLAYER_CARS[id])!);
  const step = (s: number) => {
    car.step({ throttle: 1, brake: 0, steer: s, handbrake: false }, DT);
    world.step();
  };
  for (let i = 0; i < 60 * 60 && car.speed() * 3.6 < from; i++) step(0);
  const tank = kit && new Nitro(kit);
  const seconds = kit?.seconds ?? NITRO_KITS[0].seconds;
  let slip = 0;
  for (let i = 0; i < seconds * 60; i++) {
    if (tank) {
      tank.step(DT, true, car.speed(), car.drive.drifting);
      car.model.boost = tank.boost();
    }
    step(steer);
    slip = Math.max(slip, Math.abs(car.drive.slip));
  }
  const end = car.speed();
  // The hardest it slows down after, still on the gas.
  let drop = 0;
  for (let i = 0; i < 120; i++) {
    const was = car.speed();
    if (tank) {
      tank.step(DT, false, car.speed(), false);
      car.model.boost = tank.boost();
    }
    step(0);
    drop = Math.max(drop, (was - car.speed()) / DT);
  }
  const out = { kmh: end * 3.6, slip: (slip * 180) / Math.PI, impacts: car.drive.impacts, drop };
  world.free();
  return out;
}

describe('nitro on the car model', () => {
  it.each(CARS)('%s: faster with each level, no crash counted, and no brake when it runs out', (id) => {
    let last = burn(id, null, 60).kmh;
    for (const kit of NITRO_KITS) {
      const r = burn(id, kit, 60);
      expect(r.kmh).toBeGreaterThan(last + 7);
      expect(r.impacts).toBe(0);
      expect(r.drop).toBeLessThan(2.5);
      last = r.kmh;
    }
  });

  it.each(CARS)('%s: holds a bend on the strongest level about as it does without', (id) => {
    const plain = burn(id, null, 90, 0.35);
    const boosted = burn(id, NITRO_KITS[2], 90, 0.35);
    expect(boosted.slip).toBeLessThan(plain.slip + 8);
    expect(boosted.impacts).toBe(0);
  });
});
