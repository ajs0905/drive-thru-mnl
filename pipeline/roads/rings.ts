/**
 * The line round every median and island, along its curb all the way and closed: open only where people
 * cross. `marks.ts` paints edge lines street by street, so at an island's end, beside a slip road or
 * where C5 takes over they used to stop a little short of each other.
 *
 * An island that only the city's streets touch keeps the lines it has and gets the missing bits. One
 * that C5 runs along gets its whole line from here (drawn by geometry/c5Works.ts, which takes its own
 * out there): yellow where it's on a one-way road's left, white on its right, one color round an end.
 */
import type { Crossing, Road } from '../../src/map/types';
import { MEDIAN } from '../../src/geometry/c5Lanes';
import { neatEnds, type P } from '../../src/geometry/line';
import { both, cutLines, group2, grow, Inside, simple, stroke, union, type Rings } from './surface';

export const RING = {
  /** From the asphalt's edge to the middle of the line (m), as everywhere. */
  off: 0.32,
  /** Streets that narrow have no edge lines: an island gets one if so much of its outline lies along bigger ones, or has a line already. */
  main: 0.2, lined: 0.12,
  /** Free on both sides of a crossing's stripes, and the bit up to a line to wait at: none that short there. */
  free: 0.35, bit: 5,
  /** Shorter bits of one color than this become their neighbors'. */
  color: 7,
  /** How far to both sides of a spot an island's end is looked for (m). */
  tip: 3.2,
  /** How far round a small step in the asphalt's edge is smoothed (m). */
  soft: 1.2,
  /** Half the widest seam between two pieces of asphalt that counts as none (m). */
  seam: 0.12,
};

export interface Ringed { /** The city's edge lines, with the missing bits. */ edge: P[][]; /** What's left of the ones C5 draws. */ around: P[][]; /** The lines round the islands C5 runs along. */ rings: { p: P[]; yellow: boolean }[]; added: number }

const long = (l: P[]) => l.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0);
/** Its points every `d` m. */
const fine = (l: P[], d: number): P[] => l.flatMap((q, i): P[] => { const a = l[i - 1]; if (!a) return [q]; const n = Math.max(1, Math.ceil(Math.hypot(q[0] - a[0], q[1] - a[1]) / d)); return Array.from({ length: n }, (_, k): P => [a[0] + ((q[0] - a[0]) * (k + 1)) / n, a[1] + ((q[1] - a[1]) * (k + 1)) / n]); });
/** Pieces that belong together, end to end. */
function whole(lines: P[][], gap = 0): P[][] {
  const left = lines.filter((l) => l.length > 1).map((l) => l.slice());
  const same = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]) < Math.max(0.004, gap);
  // (Over a small gap only straight on.)
  const on = (l: P[]) => !gap || l.every((p, i) => { const [a, b] = [l[i - 1], l[i + 1]]; if (!a || !b) return true; const d = Math.atan2(b[1] - p[1], b[0] - p[0]) - Math.atan2(p[1] - a[1], p[0] - a[0]); return Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) < 0.5; });
  const seam = (m: P[], k: number) => (on(m.slice(Math.max(0, k - 2), k + 2)) ? m : null);
  for (let i = 0; i < left.length; i++) for (let j = i + 1; j < left.length; j++) {
    const [a, b] = [left[i], left[j]];
    const skip = gap ? 0 : 1;
    const m = same(a[a.length - 1], b[0]) ? seam([...a, ...b.slice(skip)], a.length) : same(b[b.length - 1], a[0]) ? seam([...b, ...a.slice(skip)], b.length) : same(a[a.length - 1], b[b.length - 1]) ? seam([...a, ...b.slice().reverse().slice(skip)], a.length) : same(a[0], b[0]) ? seam([...a.slice().reverse(), ...b.slice(skip)], a.length) : null;
    if (m) { left[i] = m; left.splice(j, 1); j = i; }
  }
  return left;
}
/** Without its first and last `d` m. */
function shorter(l: P[], d: number): P[] {
  const cut = (q: P[]) => { let s = 0; for (let i = 1; i < q.length; i++) { const e = Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]); if (s + e > d) { const t = (d - s) / e; return [[q[i - 1][0] + (q[i][0] - q[i - 1][0]) * t, q[i - 1][1] + (q[i][1] - q[i - 1][1]) * t] as P, ...q.slice(i)]; } s += e; } return []; };
  return cut(cut(l).slice().reverse()).slice().reverse();
}

export function islandLines(o: { islands: Rings; asphalt: Rings; main: Rings; cut: Rings; /** C5's roads at street level. */ works: Rings; /** C5's roads where they're over the street already. */ up: Rings; /** The lines to wait at. */ bars: P[][]; roads: Road[]; crossings: Crossing[]; edge: P[][]; around: P[][]; paint: P[][]; /** Solid lines painted along the streets. */ sides: P[][] }): Ringed {
  const zones = union(o.crossings.filter((c) => Math.abs(c.z) < 0.5).map(({ c, dir: [x, y], half, w }) => { const [a, b] = [w / 2 + RING.free, half + 1.2]; return ([[-a, -b], [a, -b], [a, b], [-a, b]] as P[]).map(([u, v]): P => [c[0] + x * u - y * v, c[1] + y * u + x * v]); }));
  const inZone = new Inside(grow(zones, 0.3));
  // A small step in the edge of the asphalt, as where a round end meets its side, doesn't show in the line.
  const outline = grow(grow(grow(o.asphalt, RING.seam, 0.004), -RING.seam - RING.off - RING.soft, 0.004), RING.soft, 0.004).filter((q) => q.length > 2).map((q) => [...q, q[0]]);
  const byWorks = grow(o.works, 1.2);
  const have = [...o.edge, ...o.around, ...o.paint, ...o.sides].map((l) => shorter(l, 0.15)).filter((l) => l.length > 1);
  const there = stroke(have, 0.9);
  // Not right beside a border of a painted triangle either.
  const taken = union(there, stroke(o.paint, 2));
  const onMain = grow(o.main, -0.1);
  const roads = o.roads.filter((r) => r.points.length > 1 && !r.scenery && r.cls !== 'path' && r.points.some((_, i) => Math.abs(r.z?.[i] ?? 0) < 0.6));
  // Where the line on a road's left is yellow: C5's own ways, and the city's street each of them runs on as.
  const wide = new Set(roads.filter((r) => r.oneway && MEDIAN.has(r.part!)));
  for (let grown = true; grown; ) { grown = false; for (const r of roads) if (!r.part && r.oneway && r.cls === 'major' && !wide.has(r) && [...wide].some((e) => {
    if (!e.part && r.w < 9) return false;
    const n = e.points.length;
    const m = r.points.length;
    const on = (a: P, b: P, c: P, d: P) => Math.hypot(b[0] - c[0], b[1] - c[1]) < 0.1 && Math.cos(Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.atan2(d[1] - c[1], d[0] - c[0])) > 0.94;
    return on(e.points[n - 2] as P, e.points[n - 1] as P, r.points[0] as P, r.points[1] as P) || on(r.points[m - 2] as P, r.points[m - 1] as P, e.points[0] as P, e.points[1] as P);
  })) { wide.add(r); grown = true; } }
  /** Is a line on the left of one of them? */
  const isLeft = (p: P): boolean => {
    let best = { d: Infinity, left: false };
    for (const r of roads) for (let i = 1; i < r.points.length; i++) {
      const [a, b] = [r.points[i - 1], r.points[i]];
      if (Math.min(Math.abs(r.z?.[i - 1] ?? 0), Math.abs(r.z?.[i] ?? 0)) > 0.6) continue;
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const l = Math.hypot(dx, dy) || 1;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l / l));
      const [ex, ey] = [p[0] - a[0] - dx * t, p[1] - a[1] - dy * t];
      const d = Math.abs(Math.hypot(ex, ey) - r.w / 2);
      if (d < best.d) best = { d, left: wide.has(r) && dx * ey - dy * ex > 0 };
    }
    return best.left;
  };
  const straight = (l: P[]) => Math.hypot(l[0][0] - l[l.length - 1][0], l[0][1] - l[l.length - 1][1]) > long(l) * 0.96;
  const atZone = grow(zones, 0.05);
  const touches = (l: P[]) => cutLines([[l[0], l[1]], [l[l.length - 2], l[l.length - 1]]], atZone, true).length > 0;
  const out0 = union(o.cut, o.up);
  // Up to a line to wait at the island's own stops as well.
  const atBar = (l: P[]) => [l[0], l[l.length - 1]].filter((p) => !inZone.has(p)).some((p) => o.bars.some((b) => b.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 2)));
  const bit = (l: P[]) => long(l) < RING.bit && straight(l) && touches(l) && atBar(l);
  const added: P[][] = [];
  const rings: Ringed['rings'] = [];
  const own: P[][] = [];
  for (const piece of group2(o.islands)) {
    const box = grow(piece, RING.off + 0.45);
    const line = whole(whole(cutLines(whole(cutLines(outline, box, true)), out0)).map((l) => neatEnds(l, 2.5)), 1.6).filter((l) => long(l) > 4)
      // One whose two ends all but meet is closed.
      .map((l) => { const d = Math.hypot(l[0][0] - l[l.length - 1][0], l[0][1] - l[l.length - 1][1]); return d > 0.004 && d < 1.6 && long(l) > 8 ? [...l, l[0]] : l; });
    if (!line.length) continue;
    const total = line.reduce((s, l) => s + long(l), 0);
    const open = whole(cutLines(line, zones)).filter((l) => l.length > 1 && !bit(l));
    if (!both(piece, byWorks).length) {
      const inside = (r: Rings) => cutLines(line, r, true).reduce((s, l) => s + long(l), 0) / total;
      if (inside(there) < RING.lined && inside(onMain) < RING.main) continue;
      added.push(...whole(cutLines(open, taken)).filter((l) => l.length > 1 && long(l) > 0.4 && !bit(l)));
      continue;
    }
    own.push(...line);
    for (const l of open) {
      const q = fine(l, 0.4).filter((p, i, all) => !i || Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) > 0.01);
      const closed = Math.hypot(q[0][0] - q[q.length - 1][0], q[0][1] - q[q.length - 1][1]) < 0.01;
      let left = q.map(isLeft);
      const n = q.length;
      const at = (i: number) => (closed ? ((i % (n - 1)) + (n - 1)) % (n - 1) : Math.max(0, Math.min(n - 1, i)));
      // Bits too short to be a side of their own.
      for (let pass = 0; pass < 3; pass++) for (let i = 0; i < n; ) { let j = i; while (j < n && left[j] === left[i]) j++; if ((j - i) * 0.4 < RING.color && (closed || i > 0 || j < n) && j - i < n) for (let k = i; k < j; k++) left[k] = !left[k]; i = j; }
      // The color only changes at an island's end: a whole side has the one most of it has.
      {
        const head = (i: number) => { const [a, b] = [q[at(i)], q[at(i + 1)]]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };
        const turn = (i: number) => { const d = head(i) - head(i - 1); return Math.atan2(Math.sin(d), Math.cos(d)); };
        // Turned right round within a few meters.
        const tip = q.map((_, i) => {
          let t = turn(i);
          for (const step of [1, -1]) for (let k = i, s = 0; ; k += step) {
            if (!closed && (k + step < 1 || k + step > n - 2)) break;
            const [a, b] = [q[at(k)], q[at(k + step)]];
            s += Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (s > RING.tip) break;
            t += turn(k + step);
          }
          return Math.abs(t) > 1.9;
        });
        const from0 = Math.max(0, tip.indexOf(true));
        const side: number[] = [];
        const settle = () => { if (side.length) { const yes = side.filter((i) => left[i]).length * 2 >= side.length; for (const i of side) left[i] = yes; } side.length = 0; };
        for (let k = 0; k < n; k++) { const i = closed ? at(from0 + k) : k; if (tip[i]) settle(); else side.push(i); }
        settle();
        if (closed) left[n - 1] = left[0];
      }
      // Yellow goes on round an end, up to where the line runs straight again.
      const bend = (i: number) => { const [a, b, c] = [q[at(i - 2)], q[at(i)], q[at(i + 2)]]; const d = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]); return Math.abs(Math.atan2(Math.sin(d), Math.cos(d))); };
      for (const step of [1, -1]) { const now = left.slice(); for (let i = 0; i < n; i++) if (left[at(i)] && !left[at(i + step)]) for (let k = 1; k < 90; k++) { const j = at(i + step * k); if (left[j]) break; if (![0, 1, 2, 3].some((e) => bend(j + step * e) > 0.08)) break; now[j] = true; } left = now; }
      let from = 0;
      const first = rings.length;
      for (let i = 1; i <= n; i++) if (i === n || left[i] !== left[from]) { rings.push({ p: simple(q.slice(Math.max(0, from - 1), i), 0.004), yellow: left[from] }); from = i; }
      // Where a closed one happens to begin.
      const last = rings.length - 1;
      if (closed && last > first && rings[first].yellow === rings[last].yellow) { rings[first].p = [...rings[last].p, ...rings[first].p.slice(1)]; rings.pop(); }
    }
  }
  const out = own.length ? stroke(own, 1.6) : [];
  const rest = (l: P[][]) => (out.length ? l.flatMap((e) => { const q = whole(cutLines([e], out)); return q.length === 1 && Math.abs(long(q[0]) - long(e)) < 0.01 ? [e] : q.filter((x) => x.length > 1 && long(x) > 1.2); }) : l);
  return { edge: [...rest(o.edge), ...added], around: rest(o.around), rings: rings.filter((r) => r.p.length > 1 && long(r.p) > 0.3), added: added.reduce((s, l) => s + long(l), 0) };
}
