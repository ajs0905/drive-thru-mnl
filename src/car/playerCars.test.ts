import { describe, expect, it } from 'vitest';
import { CARS } from '../game/cars';
import { PLAYER_CAR_IDS, PLAYER_CARS, playerCarById, playerSpec, STARTER, type PlayerCarId } from './playerCars';
import { GRAVITY, SEDAN } from './spec';

describe("the player's cars", () => {
  it('drives the starter for no car, an unknown car or the old Sedan', () => {
    for (const id of [null, undefined, '', 'sedan', 'hovercraft', '__proto__', 'toString']) expect(playerSpec(id).id).toBe(STARTER);
    for (const id of PLAYER_CAR_IDS) expect(playerSpec(id)).toBe(PLAYER_CARS[id]);
  });

  it('finds a car to test by id (`?drive=`), and nothing for anything else', () => {
    for (const id of PLAYER_CAR_IDS) expect(playerCarById(id)).toBe(PLAYER_CARS[id]);
    for (const id of [null, '', 'sedan', 'highway-sedan', '__proto__']) expect(playerCarById(id)).toBeUndefined();
  });

  /** Bought for fun: slower than the free one. */
  const SLOW: PlayerCarId[] = ['jeepney', 'fb-van'];
  const ratio = (s: typeof SEDAN) => s.tuning.engineForce / 2 / ((s.tuning.frictionSlip * s.mass * GRAVITY) / 4);

  it('gets faster and pulls harder as they get dearer, the starter below the Sedan, the jeepney and the van below that', () => {
    const byPrice = CARS.filter((c) => !(SLOW as string[]).includes(c.id)).sort((a, b) => a.price - b.price).map((c) => PLAYER_CARS[c.id as keyof typeof PLAYER_CARS]);
    for (let i = 1; i < byPrice.length; i++) {
      expect(byPrice[i].tuning.topSpeed).toBeGreaterThan(byPrice[i - 1].tuning.topSpeed);
      expect(ratio(byPrice[i])).toBeGreaterThan(ratio(byPrice[i - 1]));
    }
    expect(PLAYER_CARS[STARTER].tuning.topSpeed).toBeLessThan(SEDAN.tuning.topSpeed);
    expect(ratio(PLAYER_CARS[STARTER])).toBeLessThan(ratio(SEDAN));
    for (const id of SLOW) expect(PLAYER_CARS[id].tuning.topSpeed, id).toBeLessThan(PLAYER_CARS[STARTER].tuning.topSpeed);
  });

  it("keeps the engine within what the rear tires can take, so launches don't just spin the wheels", () => {
    for (const id of PLAYER_CAR_IDS) {
      expect(ratio(PLAYER_CARS[id]), id).toBeGreaterThan(SLOW.includes(id) ? 0.6 : 0.8);
      expect(ratio(PLAYER_CARS[id]), id).toBeLessThan(1.15);
    }
  });

  it('stops as well as the Sedan for its weight', () => {
    for (const id of PLAYER_CAR_IDS) {
      const s = PLAYER_CARS[id];
      expect(s.tuning.brake / s.mass, id).toBeCloseTo(SEDAN.tuning.brake / SEDAN.mass, 2);
      expect(s.tuning.handbrake / s.mass, id).toBeCloseTo(SEDAN.tuning.handbrake / SEDAN.mass, 2);
    }
  });

  it('carries its weight low and its upshifts below its top speed', () => {
    for (const id of PLAYER_CAR_IDS) {
      const s = PLAYER_CARS[id];
      expect(s.centerOfMassY, id).toBeLessThan(s.colliderY);
      expect(Math.max(...s.tuning.upshift), id).toBeLessThan(s.tuning.topSpeed);
    }
  });
});
