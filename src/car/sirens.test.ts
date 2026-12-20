import { describe, expect, it } from 'vitest';
import { lampFlash, sirenGlow, sirenSpots, SIRENS } from './sirens';

/** Each stretch (start, end in seconds) that `color` is over half bright, over `seconds`, sampled finely. */
function litSpans(seconds: number, color: 'red' | 'blue'): [number, number][] {
  const spans: [number, number][] = [];
  let since: number | null = null;
  for (let i = 0; i <= seconds * 2000; i++) {
    const t = i / 2000;
    const on = sirenGlow(t, 'flash')[color] >= 0.5;
    if (on && since === null) since = t;
    if (!on && since !== null) {
      spans.push([since, t]);
      since = null;
    }
  }
  return spans;
}

describe('the head and tail lamps', () => {
  const round = Array.from({ length: 400 }, (_, i) => (i / 400) * SIRENS.period);

  it('flash exactly with the light bar, the left side with its left half', () => {
    for (const t of round) {
      const bar = sirenGlow(t, 'flash');
      const s = lampFlash(t, true);
      expect(s.head).toEqual([bar.red, bar.blue]);
      expect(s.tail).toEqual([bar.red, bar.blue]);
      // Never both sides at once.
      expect(Math.min(...s.head)).toBe(0);
    }
  });

  it('light the white section on only the last flash of each side', () => {
    for (const side of [0, 1]) {
      const white = round.filter((t) => lampFlash(t, true).white[side] > 0.5).length;
      const red = round.filter((t) => lampFlash(t, true).tail[side] > 0.5).length;
      expect(white).toBeGreaterThan(0);
      expect(red / white).toBeCloseTo(SIRENS.pulses, 0);
    }
  });

  it('leave a braking cop its brake lights', () => {
    for (const t of round) {
      const s = lampFlash(t, true, true);
      expect(s.tail).toEqual([0, 0]);
      expect(s.head).toEqual(lampFlash(t, true).head);
    }
  });

  it('are as usual with the light bar off', () => {
    for (const t of round) expect(lampFlash(t, false)).toEqual({ head: [0, 0], tail: [0, 0], white: [0, 0] });
  });
});

describe('the light bar', () => {
  it('flashes red, then blue, never both at once', () => {
    const half = SIRENS.period / 2;
    let [red, blue] = [0, 0];
    for (let t = 0; t < half; t += 0.001) {
      const g = sirenGlow(t, 'flash');
      expect(g.blue).toBe(0);
      red = Math.max(red, g.red);
    }
    for (let t = half + 0.0005; t < SIRENS.period; t += 0.001) {
      const g = sirenGlow(t, 'flash');
      expect(g.red).toBe(0);
      blue = Math.max(blue, g.blue);
    }
    expect(red).toBe(1);
    expect(blue).toBe(1);
  });

  it('flashes fast: each color several times a second, in quick pairs', () => {
    for (const color of ['red', 'blue'] as const) {
      const perSecond = litSpans(10, color).length / 10;
      expect(perSecond).toBeGreaterThanOrEqual(3);
      expect(perSecond).toBeLessThanOrEqual(6);
    }
    const red = litSpans(SIRENS.period, 'red');
    expect(red).toHaveLength(SIRENS.pulses);
  });

  it('keeps each flash, and the dark between two, long enough to show at 30 frames a second', () => {
    const spans = litSpans(5, 'red');
    for (const [a, b] of spans) expect(b - a).toBeGreaterThan(1 / 30);
    for (let i = 1; i < spans.length; i++) expect(spans[i][0] - spans[i - 1][1]).toBeGreaterThan(1 / 30);
  });

  it('glows steady with reduced motion, and not at all when off', () => {
    for (const t of [0, 0.3, 0.7, 12.4]) {
      expect(sirenGlow(t, 'steady')).toEqual({ red: SIRENS.steady, blue: SIRENS.steady });
      expect(sirenGlow(t, 'off')).toEqual({ red: 0, blue: 0 });
    }
  });

  it('keeps flashing the same way before time zero (clocks that start negative)', () => {
    for (const f of [0.1, 0.3, 0.6, 0.85]) expect(sirenGlow(-SIRENS.period * (1 - f), 'flash')).toEqual(sirenGlow(SIRENS.period * f, 'flash'));
  });
});

/** A box as 12 triangles (8 corners, indexed), centered at (x, y, z). */
function box(x: number, y: number, z: number, size = 0.2, first = 0): { pos: number[]; index: number[] } {
  const h = size / 2;
  const pos: number[] = [];
  for (const dx of [-h, h]) for (const dy of [-h, h]) for (const dz of [-h, h]) pos.push(x + dx, y + dy, z + dz);
  const faces = [
    [0, 1, 3, 2],
    [4, 6, 7, 5],
    [0, 4, 5, 1],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 5, 7, 3],
  ];
  return { pos, index: faces.flatMap(([a, b, c, d]) => [a, b, c, a, c, d].map((i) => i + first)) };
}

function merge(...parts: { pos: number[]; index: number[] }[]) {
  const pos: number[] = [];
  const index: number[] = [];
  for (const p of parts) {
    index.push(...p.index.map((i) => i + pos.length / 3));
    pos.push(...p.pos);
  }
  return { pos, index };
}

describe('light bar glow spots', () => {
  it('puts one glow on each separate lamp of the bar', () => {
    const m = merge(box(0.4, 1.6, 0), box(-0.4, 1.6, 0), box(0.5, 1.6, -1.9));
    const spots = sirenSpots(m.pos, m.index);
    expect(spots).toHaveLength(3);
    for (const [x, y, z] of [
      [0.4, 1.6, 0],
      [-0.4, 1.6, 0],
      [0.5, 1.6, -1.9],
    ])
      expect(spots.some((s) => Math.hypot(s[0] - x, s[1] - y, s[2] - z) < 1e-6)).toBe(true);
  });

  it('counts pieces close together as one lamp', () => {
    const m = merge(box(0.3, 1.6, 0), box(0.5, 1.6, 0));
    expect(sirenSpots(m.pos, m.index)).toHaveLength(1);
  });

  it('leaves out lamps well below the bar (grille lights)', () => {
    const m = merge(box(0.4, 1.8, 0), box(0.3, 0.9, 2.4));
    const spots = sirenSpots(m.pos, m.index);
    expect(spots).toHaveLength(1);
    expect(spots[0][1]).toBeCloseTo(1.8);
  });

  it('gives a lamp across the middle of the roof a glow on each side', () => {
    const left = box(0.25, 1.4, 0);
    const right = box(-0.25, 1.4, 0);
    // One piece: the two halves joined by a strip of triangles across the middle.
    const bar = merge(left, right);
    bar.index.push(4, 6, 8, 6, 10, 8);
    const spots = sirenSpots(bar.pos, bar.index);
    expect(spots).toHaveLength(2);
    expect(spots[0][0]).toBeGreaterThan(0.1);
    expect(spots[1][0]).toBeLessThan(-0.1);
  });

  it('works on triangle soup (no index) and on an empty mesh', () => {
    const m = box(0.4, 1.6, 0);
    const soup = m.index.flatMap((i) => m.pos.slice(i * 3, i * 3 + 3));
    expect(sirenSpots(soup, null)).toHaveLength(1);
    expect(sirenSpots([], null)).toEqual([]);
  });
});
