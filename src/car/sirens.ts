/**
 * The cops' roof light bars: how bright the red and the blue lamps are at a moment, and
 * where their glows go. Pure, on plain numbers and arrays.
 *
 * Flashing is fast, like a real light bar: two quick flashes of red, then two of blue,
 * `SIRENS.period` for the whole round (four flashes of each color a second). Each flash
 * stays lit and dark long enough to show at 30 frames a second. The bar is a small part
 * of the screen; for anyone sensitive to flashing lights, a device set to reduce motion
 * makes it glow steady instead.
 *
 * The head and tail lamps flash with it (`lampFlash`), from inside their own housings: the
 * car's left side with the bar's left half, then the right, so the whole car pulses as one.
 * They only ever get brighter than usual, never darker: at night the road stays lit by
 * lamps that are on, and a braking cop still looks like one.
 */

export type SirenMode = 'off' | 'flash' | 'steady';

export const SIRENS = {
  /** Seconds for the red flashes and then the blue ones. */
  period: 0.5,
  /** Flashes of each color in a row. */
  pulses: 2,
  /** Share of each flash's time slot that it's lit (the rest is dark before the next). */
  lit: 0.55,
  /** Share of a flash's lit time spent fading in, and again fading out. */
  fade: 0.12,
  /** Both colors' glow in steady mode (0..1). */
  steady: 0.65,
  /** Lamps lower than this far below the top of the bar (m) aren't the bar's: the blinkers in the grille, bumper and rear window. */
  roofBand: 0.2,
  /** Lamp pieces closer than this (m) count as one lamp. */
  join: 0.3,
};

export interface SirenGlow {
  red: number;
  blue: number;
}

/** A color's flashes over its half of the period (h from 0 to 1): `pulses` quick ones, each fading in, holding, fading out. */
function flashes(h: number): number {
  const slot = (h * SIRENS.pulses) % 1;
  if (slot >= SIRENS.lit) return 0;
  const u = slot / SIRENS.lit;
  return Math.max(0, Math.min(1, u / SIRENS.fade, (1 - u) / SIRENS.fade));
}

/** How bright the red and the blue lamps are (0..1), `time` seconds in. */
export function sirenGlow(time: number, mode: SirenMode, out: SirenGlow = { red: 0, blue: 0 }): SirenGlow {
  if (mode === 'off') {
    out.red = out.blue = 0;
  } else if (mode === 'steady') {
    out.red = out.blue = SIRENS.steady;
  } else {
    const phase = (((time / SIRENS.period) % 1) + 1) % 1;
    out.red = phase < 0.5 ? flashes(phase * 2) : 0;
    out.blue = phase >= 0.5 ? flashes(phase * 2 - 1) : 0;
  }
  return out;
}

/** How far into a flash a car's lamps are (0: as usual, to 1), left and right: headlights, the tail lamps' red, and their white reverse section. */
export interface LampFlash {
  head: [number, number];
  tail: [number, number];
  white: [number, number];
}

/**
 * The lamps `time` seconds in, in step with `sirenGlow` (`on`: the light bar is flashing).
 * Each side flashes in its half's turn; the white section joins in on the last flash of it.
 * Braking, the red stays at its brake light.
 */
export function lampFlash(time: number, on: boolean, braking = false, out: LampFlash = { head: [0, 0], tail: [0, 0], white: [0, 0] }): LampFlash {
  const phase = (((time / SIRENS.period) % 1) + 1) % 1;
  for (const side of [0, 1]) {
    const h = phase * 2 - side;
    const level = on && h >= 0 && h < 1 ? flashes(h) : 0;
    out.head[side] = level;
    out.tail[side] = braking ? 0 : level;
    out.white[side] = h * SIRENS.pulses >= SIRENS.pulses - 1 ? level : 0;
  }
  return out;
}

type Vec3 = [number, number, number];

/**
 * Where a siren mesh's glows go: the separate lamps on the roof bar. Triangles that share
 * corners make a piece; pieces close together are one lamp; lamps well below the top of
 * the bar (blinkers in the grille, bumper and rear window) are left out, or with `low` they're the only
 * ones; and a lamp across both sides of the car gets a glow on each side. Positions are xyz triples; `index` lists triangle corners
 * (null: every three vertices make a triangle).
 */
export function sirenSpots(position: ArrayLike<number>, index: ArrayLike<number> | null, low = false): Vec3[] {
  const count = position.length / 3;
  if (count === 0) return [];
  // Pieces: union-find over shared corners.
  const parent = Int32Array.from({ length: count }, (_, i) => i);
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const corners = index ? index.length : count;
  const corner = (k: number) => (index ? index[k] : k);
  for (let k = 0; k + 2 < corners; k += 3) {
    const a = root(corner(k));
    parent[root(corner(k + 1))] = a;
    parent[root(corner(k + 2))] = a;
  }
  // Bounds of each piece.
  const boxes = new Map<number, { min: Vec3; max: Vec3; verts: number[] }>();
  for (let i = 0; i < count; i++) {
    const r = root(i);
    let b = boxes.get(r);
    if (!b) boxes.set(r, (b = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], verts: [] }));
    for (let a = 0; a < 3; a++) {
      b.min[a] = Math.min(b.min[a], position[i * 3 + a]);
      b.max[a] = Math.max(b.max[a], position[i * 3 + a]);
    }
    b.verts.push(i);
  }
  // Join pieces whose boxes come within SIRENS.join of each other (one lamp made of several parts).
  const pieces = [...boxes.values()];
  const near = (p: (typeof pieces)[number], q: (typeof pieces)[number]) =>
    [0, 1, 2].every((a) => p.min[a] - SIRENS.join <= q.max[a] && q.min[a] - SIRENS.join <= p.max[a]);
  const group = pieces.map((_, i) => i);
  const top = (i: number): number => (group[i] === i ? i : (group[i] = top(group[i])));
  for (let i = 0; i < pieces.length; i++) for (let j = i + 1; j < pieces.length; j++) if (near(pieces[i], pieces[j])) group[top(j)] = top(i);
  const lamps = new Map<number, number[]>();
  pieces.forEach((p, i) => lamps.set(top(i), [...(lamps.get(top(i)) ?? []), ...p.verts]));
  let barTop = -Infinity;
  for (let i = 0; i < count; i++) barTop = Math.max(barTop, position[i * 3 + 1]);
  const spots: Vec3[] = [];
  for (const verts of lamps.values()) {
    const center = (vs: number[]): Vec3 => {
      const c: Vec3 = [0, 0, 0];
      for (const v of vs) for (let a = 0; a < 3; a++) c[a] += position[v * 3 + a] / vs.length;
      return c;
    };
    const all = center(verts);
    if (all[1] < barTop - SIRENS.roofBand !== low) continue;
    const xs = verts.map((v) => position[v * 3]);
    if (Math.min(...xs) < -0.1 && Math.max(...xs) > 0.1) {
      spots.push(center(verts.filter((v) => position[v * 3] >= 0)), center(verts.filter((v) => position[v * 3] < 0)));
    } else spots.push(all);
  }
  return spots.sort((p, q) => q[0] - p[0] || q[2] - p[2]);
}
