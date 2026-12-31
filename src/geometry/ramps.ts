/** Where the curb is lowered: at the crossings and in front of the parks' openings. The sidewalk slopes down to the asphalt there. Pure. */
import type { Point } from '../map/types';

/** How far a ramp reaches into the sidewalk, and how far its sides run out (m). */
export const RAMP = { deep: 1.5, side: 0.9 } as const;
const CELL = 12;

export class Ramps {
  private cells = new Map<string, number[][]>();
  /** Each: its middle at the curb, the way into the sidewalk (radians), half its width. */
  constructor(list: number[][]) {
    for (const r of list) {
      const m = r[3] + RAMP.side + RAMP.deep;
      for (let i = Math.floor((r[0] - m) / CELL); i <= Math.floor((r[0] + m) / CELL); i++) for (let j = Math.floor((r[1] - m) / CELL); j <= Math.floor((r[1] + m) / CELL); j++) {
        const k = `${i},${j}`;
        const l = this.cells.get(k);
        if (l) l.push(r); else this.cells.set(k, [r]);
      }
    }
  }
  private near(p: Point) { return this.cells.get(`${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`) ?? []; }
  /** How much of the curb's height is gone at a spot: 0 none, 1 all. */
  down([x, y]: Point): number {
    let most = 0;
    for (const [rx, ry, rot, half] of this.near([x, y])) {
      const [c, s] = [Math.cos(rot), Math.sin(rot)];
      const [d, w] = [(x - rx) * c + (y - ry) * s, Math.abs((y - ry) * c - (x - rx) * s)];
      if (d < -1 || d > RAMP.deep || w > half + RAMP.side) continue;
      most = Math.max(most, (1 - Math.max(0, d) / RAMP.deep) * Math.min(1, (half + RAMP.side - w) / RAMP.side));
    }
    return most;
  }
  /** A line with points added where the height starts to change. */
  split(line: Point[]): Point[] {
    const out: Point[] = [line[0]];
    // Never two points nearly on each other: a curb with those isn't drawn. The last point always stays.
    const add = (p: Point, last = false) => { const q = out[out.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.05) out.push(p); else if (last && out.length > 1) out[out.length - 1] = p; };
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      const cuts: number[] = [];
      const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const seen = new Set<number[]>();
      for (let k = 0; k <= long + CELL / 2; k += CELL / 2) for (const r of this.near([a[0] + ((b[0] - a[0]) * Math.min(k, long)) / (long || 1), a[1] + ((b[1] - a[1]) * Math.min(k, long)) / (long || 1)])) {
        if (seen.has(r)) continue;
        seen.add(r);
        const across = (p: Point) => (p[1] - r[1]) * Math.cos(r[2]) - (p[0] - r[0]) * Math.sin(r[2]);
        const [u, v] = [across(a), across(b)];
        for (const w of [-r[3] - RAMP.side, -r[3], r[3], r[3] + RAMP.side]) { const t = (w - u) / (v - u); if (t > 0.001 && t < 0.999) cuts.push(t); }
      }
      for (const t of cuts.sort((x, y) => x - y)) add([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      add(b, i === line.length - 1);
    }
    return out;
  }
}
