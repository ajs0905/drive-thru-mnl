import { describe, expect, it } from 'vitest';
import { EVENTS } from '../game/events';
import { isSteady, placeSize, STEADY_FRAMES, TRIP } from './trip';

describe('trip', () => {
  it('keeps every place name on one line, none tiny', () => {
    for (const p of EVENTS.places) {
      expect(placeSize(p.name)).toBeLessThanOrEqual(36);
      expect(placeSize(p.name), p.name).toBeGreaterThan(24);
    }
  });
  it('moves the car while covered, and comes back before it ends', () => {
    expect(TRIP.covered).toBeLessThan(TRIP.leave);
    expect(TRIP.leave).toBeLessThan(TRIP.latest);
    expect(TRIP.arrive).toBeLessThan(TRIP.done);
  });
  it('waits for enough even frames, on a fast device and a slow one', () => {
    const at = (ms: number) => Array.from({ length: STEADY_FRAMES }, () => ms / 1000);
    expect(isSteady(at(16.7).slice(1))).toBe(false);
    expect(isSteady(at(16.7))).toBe(true);
    expect(isSteady(at(50))).toBe(true);
    expect(isSteady([...at(16.7).slice(1), 0.08])).toBe(false);
    expect(isSteady([0.2, ...at(16.7)])).toBe(true);
  });
});
