import { describe, expect, it } from 'vitest';
import { direction, LOOKS, mixLooks, rained, type LiveLook } from './looks';
import { LIGHT_DIR, LOOK, LOOK_UNIFORM, setLook, STUDIO_UNIFORM } from './look';
import { CYCLE, type TimeOfDay } from './timeOfDay';

const TIMES = Object.keys(LOOKS) as TimeOfDay[];
const CHANGES = CYCLE.map((c, i) => [c.time, CYCLE[(i + 1) % CYCLE.length].time] as const);
const flat = (l: LiveLook) => Object.entries(l).flatMap(([, v]) => (typeof v === 'number' ? [v] : Array.isArray(v) ? v : []));

describe('looks', () => {
  it('is each time exactly at the ends of a change', () => {
    for (const [from, to] of CHANGES) {
      expect(mixLooks({ from, to, t: 0 }).fill).toBe(LOOKS[from].fill);
      expect(flat(mixLooks({ from, to, t: 1 }))).toEqual(flat(mixLooks({ from: to, to, t: 0 })));
      expect(mixLooks({ from, to, t: 1 }).light).toEqual(mixLooks({ from: to, to, t: 0 }).light);
    }
  });

  it('changes smoothly: no color or strength jumps', () => {
    for (const [from, to] of CHANGES)
      for (let t = 0; t < 1; t += 0.01) {
        const [a, b] = [mixLooks({ from, to, t }), mixLooks({ from, to, t: t + 0.01 })];
        for (const k of ['fill', 'lamps', 'windows', 'windowLight', 'exposure', 'stars', 'night', 'sheen'] as const) expect(Math.abs(a[k] - b[k])).toBeLessThan(0.05);
        for (const k of ['hazeSun', 'hazeAway', 'zenith', 'fillSky'] as const) a[k].forEach((v, i) => expect(Math.abs(v - b[k][i])).toBeLessThan(0.05));
        expect(Math.abs(a.light.strength - b.light.strength)).toBeLessThan(0.2);
      }
  });

  it('moves the light across the sky only while it is out, so shadows never swing round', () => {
    for (const [from, to] of CHANGES)
      for (let t = 0; t < 1; t += 0.005) {
        const [a, b] = [mixLooks({ from, to, t }).light, mixLooks({ from, to, t: t + 0.005 }).light];
        const [p, q] = [direction(a.bearing, a.up), direction(b.bearing, b.up)];
        const turned = Math.acos(Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]));
        if (turned > 0.01) expect(Math.max(a.strength, b.strength)).toBeLessThan(0.1);
        expect(a.up).toBeGreaterThanOrEqual(4);
      }
  });

  it('lights the streets in the evening and at night, not by day', () => {
    expect(LOOKS.day.lamps).toBe(0);
    expect(LOOKS.night.lamps).toBeGreaterThan(LOOKS.sunset.lamps);
    expect(LOOKS.night.windows).toBeGreaterThan(LOOKS.day.windows);
    for (const t of TIMES) expect(LOOKS[t].light.shadows).toBe(t !== 'night');
  });

  it('has every color as six hex digits', () => {
    for (const t of TIMES) for (const v of [...Object.values(LOOKS[t]), LOOKS[t].light.color]) if (typeof v === 'string') expect(v).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('rain over a look', () => {
  const all = TIMES.map((t) => mixLooks({ from: t, to: t, t: 0 }));

  it('is the look itself without clouds, and gets there smoothly', () => {
    for (const l of all) {
      expect(rained(l, 0, 1)).toBe(l);
      for (const heavy of [0, 1])
        for (let c = 0; c < 1; c += 0.02) {
          const [a, b] = [flat(rained(l, c, heavy)), flat(rained(l, c + 0.02, heavy))];
          // Everything but the haze's distance (m) is around 1.
          a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThan(v > 50 ? 12 : 0.07));
        }
    }
  });

  it('hides the sun and the stars, brings the haze closer and turns the lamps on by day too', () => {
    for (const l of all) {
      const [shower, downpour] = [rained(l, 1, 0), rained(l, 1, 1)];
      expect(shower.disc + shower.stars).toBe(0);
      expect(shower.light.strength).toBeLessThan(l.light.strength * 0.2);
      expect(shower.haze).toBeLessThan(l.haze);
      expect(downpour.haze).toBeLessThan(shower.haze);
      expect(shower.lamps).toBeGreaterThanOrEqual(0.5);
      for (const v of flat(downpour)) expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe('the shared look', () => {
  it('is changed in place: the materials hold the same array', () => {
    const array = LOOK_UNIFORM.value;
    const [studio, day, version] = [[...STUDIO_UNIFORM.value], [...array], LOOK.version];
    setLook(mixLooks({ from: 'night', to: 'night', t: 0 }));
    expect(LOOK_UNIFORM.value).toBe(array);
    expect([...array]).not.toEqual(day);
    expect(LOOK.version).toBe(version + 1);
    expect(LIGHT_DIR.length()).toBeCloseTo(1);
    // The Showroom's cars stay in the light.
    expect([...STUDIO_UNIFORM.value]).toEqual(studio);
    for (const v of array) expect(Number.isFinite(v)).toBe(true);
    setLook(mixLooks({ from: 'day', to: 'day', t: 0 }));
  });
});
