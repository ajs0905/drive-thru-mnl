import { describe, expect, it } from 'vitest';
import { isCarBody, isMoved, knockRoll, KNOCK_ROLL, PARKED, PARKED_BODY, PARKED_MODELS, PARKED_PAINTS, pickWeighted, poolFor, shouldReturn, TRAFFIC_BODY } from './parked';

describe('parked car rules', () => {
  it('picks by weight, covering every index', () => {
    expect(pickWeighted([1, 1], 0)).toBe(0);
    expect(pickWeighted([1, 1], 0.6)).toBe(1);
    expect(pickWeighted([3, 1], 0.7)).toBe(0);
    expect(pickWeighted([1, 2, 1], 0.999)).toBe(2);
    expect(PARKED_MODELS.every((m) => m.weight > 0) && PARKED_PAINTS.every((p) => p.weight > 0)).toBe(true);
  });

  it('counts a car as moved only past a small offset or turn', () => {
    expect(isMoved(0.1, 0.01)).toBe(false);
    expect(isMoved(PARKED.movedBy + 0.01, 0)).toBe(true);
    expect(isMoved(0, PARKED.turnedBy + 0.01)).toBe(true);
  });

  it('sends a moved car home only once it has been out of sight a moment and is nearly still', () => {
    expect(shouldReturn(0.2, 0)).toBe(false);
    expect(shouldReturn(PARKED.hiddenFor, 3)).toBe(false);
    expect(shouldReturn(PARKED.hiddenFor, 0.1)).toBe(true);
  });

  describe('poolFor', () => {
    const cars = [{ p: [0, 0] as [number, number] }, { p: [PARKED.physicsRadius + 5, 0] as [number, number] }, { p: [500, 0] as [number, number] }];
    const all = () => [0, 1, 2];
    it('takes the cars within the physics radius', () => {
      expect([...poolFor(cars, [0, 0], new Set(), () => false, all)]).toEqual([0]);
    });
    it('keeps a car already in the pool until it is past the margin too (no flicker at the edge)', () => {
      expect([...poolFor(cars, [0, 0], new Set([1]), () => false, all)].sort()).toEqual([0, 1]);
    });
    it('keeps a far car that has to stay (moved and still on screen)', () => {
      expect([...poolFor(cars, [0, 0], new Set([2]), (i) => i === 2, all)].sort()).toEqual([0, 2]);
    });
  });
});

describe('hits that roll parked and traffic cars', () => {
  // A car pointing along +z (three.js): its side is x.
  it('rolls a car hit into its side, by how hard, the top going the way it was pushed', () => {
    const soft = knockRoll(KNOCK_ROLL.from + 2, 0, 0, 1);
    const hard = knockRoll(KNOCK_ROLL.from + 6, 0, 0, 1);
    expect(Math.abs(hard)).toBeGreaterThan(Math.abs(soft));
    // Pushed from the other side, it rolls the other way.
    expect(knockRoll(-(KNOCK_ROLL.from + 6), 0, 0, 1)).toBeCloseTo(-hard, 9);
    // An angular velocity w about +z moves the top (+y) along w (z cross y) = -w x: a hit toward -x gives w > 0, the top going -x.
    expect(Math.sign(knockRoll(-(KNOCK_ROLL.from + 6), 0, 0, 1))).toBe(1);
    expect(Math.abs(knockRoll(200, 0, 0, 1))).toBeLessThanOrEqual(KNOCK_ROLL.most);
  });
  it("doesn't roll a car hit head on or from behind, or gently", () => {
    expect(knockRoll(0, 15, 0, 1)).toBeCloseTo(0, 9);
    expect(knockRoll(0, -15, 0, 1)).toBeCloseTo(0, 9);
    expect(knockRoll(KNOCK_ROLL.from, 0, 0, 1)).toBe(0);
    // From behind, a touch off square (6 m/s closing, 5 degrees off): no roll at all, so it stays upright.
    expect(knockRoll(6 * Math.sin(0.09), 6 * Math.cos(0.09), 0, 1)).toBe(0);
    expect(knockRoll(15 * Math.sin(0.2), 15 * Math.cos(0.2), 0, 1)).toBe(0);
  });
  it('rolls a 43 km/h side hit over (roughly 2.7 rad/s tips a car about 1.9 m wide)', () => {
    expect(Math.abs(knockRoll(12, 0, 0, 1))).toBeGreaterThan(2.7);
  });
  it('marks parked and traffic car bodies as cars, nothing else', () => {
    expect(isCarBody(PARKED_BODY)).toBe(true);
    expect(isCarBody(TRAFFIC_BODY)).toBe(true);
    expect(isCarBody(undefined)).toBe(false);
    expect(isCarBody('cone')).toBe(false);
  });
  it('keeps traffic and parked cars well under the player cars, so hits throw them about', () => {
    // The lightest player car is 1,100 kg (car/playerCars.ts).
    for (const m of PARKED_MODELS) expect(m.mass).toBeLessThanOrEqual(1200);
    expect(PARKED_MODELS.reduce((s, m) => s + m.mass * m.weight, 0) / PARKED_MODELS.reduce((s, m) => s + m.weight, 0)).toBeLessThan(1100);
    expect(PARKED.mass).toBeLessThan(1100);
  });
});
