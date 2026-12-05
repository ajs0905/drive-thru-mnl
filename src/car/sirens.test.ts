import { describe, expect, it } from 'vitest';
import { sirenGlow, sirenSpots, SIRENS } from './sirens';

/** Times (s) a lamp crosses half brightness going up, over `seconds`, sampled finely. */
function flashes(seconds: number, color: 'red' | 'blue' | 'both'): number[] {
  const times: number[] = [];
  let before = { red: 0, blue: 0 };
  for (let i = 0; i <= seconds * 600; i++) {
    const t = i / 600;
    const now = sirenGlow(t, 'flash');
    for (const c of ['red', 'blue'] as const) if ((color === 'both' || color === c) && now[c] >= 0.5 && before[c] < 0.5) times.push(t);
    before = now;
  }
  return times.sort((a, b) => a - b);
}

describe('the light bar', () => {
  it('flashes red, then blue, never both at once', () => {
    for (let t = 0; t < 5; t += 0.01) {
      const g = sirenGlow(t, 'flash');
      expect(Math.min(g.red, g.blue)).toBe(0);
      expect(Math.max(g.red, g.blue)).toBeLessThanOrEqual(1);
    }
    expect(sirenGlow(SIRENS.period * 0.25, 'flash')).toEqual({ red: 1, blue: 0 });
    expect(sirenGlow(SIRENS.period * 0.75, 'flash')).toEqual({ red: 0, blue: 1 });
  });

  it('changes color fewer than 3 times in any second (the photosensitive limit), each color about once a second', () => {
    const all = flashes(20, 'both');
    const most = Math.max(...all.map((a) => all.filter((b) => b >= a && b <= a + 1).length));
    expect(most).toBeLessThan(3);
    expect(flashes(20, 'red').length).toBeGreaterThanOrEqual(15);
  });

  it('fades in and out instead of switching hard', () => {
    let jump = 0;
    let last = sirenGlow(0, 'flash').red;
    for (let i = 1; i < 2000; i++) {
      const red = sirenGlow(i / 1000, 'flash').red;
      jump = Math.max(jump, Math.abs(red - last));
      last = red;
    }
    expect(jump).toBeLessThan(0.05); // per millisecond
  });

  it('glows steady with Reduce flashing, and not at all when off', () => {
    for (const t of [0, 0.3, 0.7, 12.4]) {
      expect(sirenGlow(t, 'steady')).toEqual({ red: SIRENS.steady, blue: SIRENS.steady });
      expect(sirenGlow(t, 'off')).toEqual({ red: 0, blue: 0 });
    }
  });

  it('keeps flashing the same way before time zero (clocks that start negative)', () => {
    expect(sirenGlow(-SIRENS.period * 0.75, 'flash')).toEqual(sirenGlow(SIRENS.period * 0.25, 'flash'));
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
