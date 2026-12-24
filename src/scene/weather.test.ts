import { describe, expect, it } from 'vitest';
import { FALLS, flicker, holdRain, LIGHTNING, newWeather, PACE, RAIN, rainHere, stepWeather, type Weather } from './weather';

/** The same random numbers every time. */
function dice(seed = 1) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
/** Drives on for this long, handing every tenth of a second to `see`. */
function driveFor(w: Weather, seconds: number, random: () => number, see: (w: Weather, t: number) => void = () => {}, flashes = true) {
  for (let t = 0; t < seconds; t += 0.1) {
    stepWeather(w, 0.1, 0, flashes, random);
    see(w, t);
  }
}

describe('rain', () => {
  it('comes every 12 to 15 minutes of driving, for 2 to 3 minutes, sometimes hard', () => {
    const random = dice(7);
    const w = newWeather(random);
    expect(w).toMatchObject({ cloud: 0, rain: 0, wet: 0, on: false });
    const starts: number[] = [];
    const lasted: number[] = [];
    const heavy: number[] = [];
    let was = false;
    driveFor(w, 60 * 60 * 8, random, (now, t) => {
      if (now.on && !was) {
        starts.push(t);
        heavy.push(now.heavy);
      }
      if (!now.on && was) lasted.push(t - starts[starts.length - 1]);
      was = now.on;
    });
    expect(starts.length).toBeGreaterThan(30);
    starts.forEach((t, i) => {
      const gap = t - (starts[i - 1] ?? 0);
      expect(gap).toBeGreaterThan(RAIN.every[0] - 1);
      expect(gap).toBeLessThan(RAIN.every[1] + 1);
    });
    for (const s of lasted) {
      expect(s).toBeGreaterThan(RAIN.lasts[0] - 1);
      expect(s).toBeLessThan(RAIN.lasts[1] + 1);
    }
    expect(new Set(heavy)).toEqual(new Set([0, 1]));
  }, 20000);

  it('gathers clouds before it falls, wets the road after, and never jumps', () => {
    const random = dice(3);
    const w = Object.assign(newWeather(random), { next: 5 });
    let [falling, wet] = [Infinity, Infinity];
    let last = { ...w };
    const heavy = new Set<number>();
    driveFor(w, 400, random, (now, t) => {
      if (now.rain > 0 && falling === Infinity) {
        falling = t;
        expect(now.cloud).toBeGreaterThan(0.5);
      }
      if (now.wet > 0 && wet === Infinity) wet = t;
      for (const k of ['cloud', 'rain', 'wet'] as const) expect(Math.abs(now[k] - last[k])).toBeLessThan(0.02);
      if (now.cloud > 0) heavy.add(now.heavy);
      last = { ...now };
    });
    expect(falling).toBeGreaterThan(5 + PACE.cloud[0] * 0.5);
    expect(wet).toBeGreaterThan(falling);
    // One rain is a shower or a downpour all the way through, and it's all dried up in the end.
    expect(heavy.size).toBe(1);
    expect(w).toMatchObject({ on: false, cloud: 0, rain: 0, wet: 0 });
  });

  it("doesn't fall inside a parking building", () => {
    const w = newWeather(dice());
    holdRain(w, 'heavy');
    expect(rainHere(w)).toBe(1);
    expect(rainHere({ ...w, inside: 1 })).toBe(0);
    // Under a flyover it still rains beside it.
    expect(rainHere({ ...w, roof: 1 })).toBe(1);
  });

  it('is held for testing, and never stops then', () => {
    const w = newWeather(dice());
    holdRain(w, '');
    expect(w).toMatchObject({ cloud: 1, wet: 1, rain: FALLS[0] });
    const coming = newWeather(dice());
    holdRain(coming, 'coming');
    expect(coming).toMatchObject({ cloud: 0, rain: 0, wet: 0 });
    for (const one of [w, coming]) {
      driveFor(one, 1200, dice());
      expect(one).toMatchObject({ cloud: 1, wet: 1, rain: FALLS[0] });
    }
    const hard = newWeather(dice());
    holdRain(hard, 'heavy');
    expect(hard.rain).toBe(FALLS[1]);
  });
});

describe('lightning', () => {
  const storm = (flashes: boolean) => {
    const w = newWeather(dice());
    holdRain(w, 'heavy');
    const random = dice(5);
    const strikes: { bolt: number; side: number }[] = [];
    let [brightest, lit] = [0, false];
    driveFor(w, 1800, random, (now) => {
      brightest = Math.max(brightest, now.flash);
      if (now.flash > 0 && !lit) strikes.push({ bolt: now.strike.bolt, side: now.strike.bearing });
      lit = now.flash > 0;
    }, flashes);
    return { strikes, brightest };
  };

  it('strikes now and then in the rain, with a bolt in view or only its light', () => {
    const { strikes, brightest } = storm(true);
    const every = 1800 / strikes.length;
    expect(every).toBeGreaterThan(LIGHTNING.downpour[0]);
    expect(every).toBeLessThan(LIGHTNING.downpour[1] + 1);
    expect(brightest).toBeLessThanOrEqual(1);
    expect(strikes.some((s) => s.bolt > 0)).toBe(true);
    expect(strikes.some((s) => s.bolt === 0)).toBe(true);
    for (const s of strikes) expect(Math.abs(s.side)).toBeLessThanOrEqual(LIGHTNING.side);
  });

  it('never flashes with reduced motion, or without rain', () => {
    expect(storm(false)).toEqual({ strikes: [], brightest: 0 });
    const dry = newWeather(dice());
    driveFor(dry, 600, dice(), (w) => expect(w.flash).toBe(0));
  });

  it('flickers twice at most, and is over within a second', () => {
    let [flashes, rising, last] = [0, false, 0];
    for (let t = 0; t < 2; t += 0.005) {
      const now = flicker(t);
      if (now > last && !rising) flashes++;
      rising = now > last;
      last = now;
      expect(now).toBeLessThanOrEqual(1);
      if (t > LIGHTNING.lasts) expect(now).toBe(0);
    }
    expect(flashes).toBe(2);
    expect(LIGHTNING.lasts).toBeLessThan(1);
    expect(LIGHTNING.downpour[0]).toBeGreaterThan(5);
  });
});
