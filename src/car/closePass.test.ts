import { describe, expect, it } from 'vitest';
import { CLOSE_PASS, ClosePass, passStrength, PassWatch, type PassedCar } from './closePass';

const OWN: [number, number] = [2.2, 0.9];
const car = (along: number, left: number, by = 25): PassedCar => ({ id: 1, along, left, half: [2.2, 0.9], by });

describe('driving close by another car', () => {
  it('is felt more the closer and the faster, and not at all slowly or far off', () => {
    expect(passStrength(0.4, 30, 28)).toBeCloseTo(1);
    expect(passStrength(2.2, 30, 28)).toBeLessThan(0.5);
    expect(passStrength(0.4, 12, 28)).toBeLessThan(passStrength(0.4, 25, 28));
    expect(passStrength(CLOSE_PASS.none, 30, 28)).toBe(0);
    expect(passStrength(0.4, 5, 28)).toBe(0);
    expect(passStrength(0.4, 30, 8)).toBe(0);
  });

  it('leans away from it, at most a degree, and is over in a moment', () => {
    const p = new ClosePass();
    expect(p.lean).toBeCloseTo(0);
    p.by(1, 1);
    let most = 0;
    for (let t = 0; t < 0.4; t += 1 / 60) {
      p.step(1 / 60);
      expect(p.lean).toBeLessThanOrEqual(0);
      most = Math.max(most, -p.lean);
    }
    expect((most * 180) / Math.PI).toBeGreaterThan(0.7);
    expect((most * 180) / Math.PI).toBeLessThanOrEqual(CLOSE_PASS.lean);
    expect(p.lean).toBeCloseTo(0);
    expect(p.blur).toBe(0);
  });

  it('tells of each car once, as it goes by', () => {
    const w = new PassWatch();
    expect(w.look([car(6, 2.4)], OWN, 28)).toBeNull();
    expect(w.look([car(1, 2.4)], OWN, 28)).toBeNull();
    expect(w.look([car(-1, 2.4)], OWN, 28)).toMatchObject({ side: 1 });
    expect(w.look([car(-3, 2.4)], OWN, 28)).toBeNull();
    // One two lanes over isn't close.
    const far = new PassWatch();
    far.look([car(1, -5.4)], OWN, 28);
    expect(far.look([car(-1, -5.4)], OWN, 28)).toBeNull();
  });

  it('a row of cars is not a drum', () => {
    const p = new ClosePass();
    p.by(1, 0.5);
    p.step(0.1);
    p.by(-1, 1);
    expect(p.lean).toBeLessThan(0);
    p.step(CLOSE_PASS.rest);
    p.by(-1, 1);
    p.step(CLOSE_PASS.in);
    expect(p.lean).toBeGreaterThan(0);
  });
});
