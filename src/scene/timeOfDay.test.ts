import { describe, expect, it } from 'vitest';
import { BLEND, CYCLE, cycleAt, parseTime, startOf, stepTime, TIME_NAMES, TIME_SETTINGS } from './timeOfDay';

const ROUND = CYCLE.reduce((sum, c) => sum + c.lasts, 0);

describe('Auto', () => {
  it('starts at day, and holds each time before it slowly turns into the next', () => {
    expect(cycleAt(0)).toEqual({ from: 'day', to: 'sunset', t: 0 });
    for (const { time, lasts } of CYCLE) {
      const start = startOf(time);
      expect(cycleAt(start + 1)).toMatchObject({ from: time, t: 0 });
      expect(cycleAt(start + lasts - BLEND)).toMatchObject({ from: time, t: 0 });
      expect(cycleAt(start + lasts - BLEND / 2).t).toBeCloseTo(0.5);
    }
  });

  it('never jumps: each change ends where the next time starts, and the round closes', () => {
    for (let s = 0; s < ROUND * 2; s += 0.5) {
      const [a, b] = [cycleAt(s), cycleAt(s + 0.5)];
      if (a.from === b.from) expect(Math.abs(a.t - b.t)).toBeLessThan(0.01);
      else {
        expect(a.to).toBe(b.from);
        expect(a.t).toBeGreaterThan(0.99);
        expect(b.t).toBe(0);
      }
    }
    expect(cycleAt(ROUND)).toEqual(cycleAt(0));
    expect(cycleAt(-1).from).toBe(CYCLE[CYCLE.length - 1].time);
  });

  it('spends longer showing each time than changing it', () => {
    for (const c of CYCLE) expect(c.lasts).toBeGreaterThan(BLEND * 2);
  });
});

describe('the setting', () => {
  it('steps through all four both ways, and round', () => {
    for (const by of [1, -1]) {
      const seen = [parseTime(null)];
      for (let i = 1; i < TIME_SETTINGS.length; i++) seen.push(stepTime(seen[i - 1], by));
      expect([...seen].sort()).toEqual([...TIME_SETTINGS].sort());
      expect(stepTime(seen[seen.length - 1], by)).toBe('auto');
    }
  });

  it('reads back what was saved, and Auto for anything else', () => {
    for (const t of TIME_SETTINGS) expect(parseTime(t)).toBe(t);
    for (const v of [null, undefined, '', 'noon', 'DAY']) expect(parseTime(v)).toBe('auto');
    expect(Object.keys(TIME_NAMES)).toEqual(TIME_SETTINGS);
  });
});
