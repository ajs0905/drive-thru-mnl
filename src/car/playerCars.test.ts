import { describe, expect, it } from 'vitest';
import { CARS } from '../game/cars';
import { PLAYER_CAR_IDS, PLAYER_CARS, playerSpec, STARTER } from './playerCars';
import { GRAVITY, SEDAN } from './spec';

describe("the player's cars", () => {
  it('drives the starter for no car, an unknown car or the old Sedan', () => {
    for (const id of [null, undefined, '', 'sedan', 'hovercraft', '__proto__', 'toString']) expect(playerSpec(id).id).toBe(STARTER);
    for (const id of PLAYER_CAR_IDS) expect(playerSpec(id)).toBe(PLAYER_CARS[id]);
  });

  it('gets faster as they get dearer, the starter at about the Sedan pace', () => {
    const byPrice = [...CARS].sort((a, b) => a.price - b.price).map((c) => PLAYER_CARS[c.id as keyof typeof PLAYER_CARS]);
    for (let i = 1; i < byPrice.length; i++) expect(byPrice[i].tuning.topSpeed).toBeGreaterThan(byPrice[i - 1].tuning.topSpeed);
    expect(PLAYER_CARS[STARTER].tuning.topSpeed).toBeCloseTo(SEDAN.tuning.topSpeed, 0);
  });

  it("keeps the engine about as close to the rear tires' grip as the Sedan's, so launches don't just spin the wheels", () => {
    const ratio = (s: typeof SEDAN) => s.tuning.engineForce / 2 / ((s.tuning.frictionSlip * s.mass * GRAVITY) / 4);
    for (const id of PLAYER_CAR_IDS) {
      expect(ratio(PLAYER_CARS[id]), id).toBeGreaterThan(1.0);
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
