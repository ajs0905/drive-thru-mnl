/**
 * The rule for one-way roads that split or join at a small angle (ramps, service roads, extra
 * lanes). The map draws both roads into one point in the middle of the main one, so the joining
 * road cuts in at a sharp angle. Here it runs alongside instead and eases in over a length that
 * fits how far it has to move over: the split point slides back along the main road, and the
 * joining road follows a cubic curve from there to its own line.
 */
import type { Point, Road } from '../map/types';

export const MERGE = {
  /** Roads meeting at up to this angle (degrees) count as a merge; more is a corner. */
  angle: 50,
  /** Meters along the road for each meter sideways: big roads and small ones. */
  run: { major: 11, minor: 7 },
  /** At most this far back along the main road (m), and never more than this share of that piece. */
  slide: 85,
  share: 0.7,
  /** The gap between the two roads' edges where the curb between them starts, its nose round (m). */
  nose: 2.4,
  /** Points on the curve every so many meters. */
  step: 6,
};

export interface Merge {
  /** The main road before and after the point, in the way of travel. */
  before: Road;
  after: Road;
  branch: Road;
  /** The branch leaves the main road here; otherwise it joins it. */
  splits: boolean;
}

const key = (p: Point) => `${p[0]},${p[1]}`;
/** The way a line leaves its first point, over its first `L` meters. */
function heading(p: Point[], L = 14): Point {
  let acc = 0;
  let i = 1;
  for (; i < p.length - 1; i++) { acc += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (acc >= L) break; }
  const l = Math.hypot(p[i][0] - p[0][0], p[i][1] - p[0][1]) || 1;
  return [(p[i][0] - p[0][0]) / l, (p[i][1] - p[0][1]) / l];
}

/** Every split and merge among these roads: three one-way roads at a point, two of them side by side. */
export function findMerges(roads: Road[]): Merge[] {
  const at = new Map<string, { r: Road; start: boolean }[]>();
  for (const r of roads) {
    if (r.cls === 'path' || !r.oneway || r.roundabout || r.points.length < 2) continue;
    for (const start of [true, false]) { const k = key(start ? r.points[0] : r.points[r.points.length - 1]); const list = at.get(k); if (list) list.push({ r, start }); else at.set(k, [{ r, start }]); }
  }
  const out: Merge[] = [];
  for (const arms of at.values()) {
    if (arms.length !== 3) continue;
    const [go, come] = [arms.filter((a) => a.start), arms.filter((a) => !a.start)];
    const splits = go.length === 2;
    if (go.length + come.length !== 3 || !go.length || !come.length) continue;
    const [one, two] = splits ? [come[0].r, go.map((a) => a.r)] : [go[0].r, come.map((a) => a.r)];
    const away = (r: Road) => heading(splits ? r.points : [...r.points].reverse());
    const [u, v] = two.map(away);
    if (u[0] * v[0] + u[1] * v[1] < Math.cos((MERGE.angle * Math.PI) / 180)) continue;
    // The main road is the one that keeps the width.
    const [main, branch] = Math.abs(two[0].w - one.w) <= Math.abs(two[1].w - one.w) ? two : [two[1], two[0]];
    out.push(splits ? { before: one, after: main, branch, splits } : { before: main, after: one, branch, splits });
  }
  return out;
}

/** A line to measure along and across. */
export class Line {
  at = [0];
  p: Point[];
  constructor(p: Point[]) { this.p = p; for (let i = 1; i < p.length; i++) this.at.push(this.at[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1])); }
  get long() { return this.at[this.at.length - 1]; }
  private piece(u: number) { let i = 1; while (i < this.p.length - 1 && this.at[i] < u) i++; return i; }
  /** The point `u` along and `o` to its right. */
  point(u: number, o = 0): Point {
    const i = this.piece(u);
    const [a, b] = [this.p[i - 1], this.p[i]];
    const l = this.at[i] - this.at[i - 1] || 1;
    const t = (u - this.at[i - 1]) / l;
    const n = this.right(u);
    return [a[0] + (b[0] - a[0]) * t + n[0] * o, a[1] + (b[1] - a[1]) * t + n[1] * o];
  }
  /** To the right there, turning evenly from one piece to the next. */
  right(u: number): Point {
    const i = this.piece(u);
    const dir = (k: number): Point => { const [a, b] = [this.p[Math.max(0, k - 1)], this.p[Math.min(this.p.length - 1, k + 1)]]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
    const [a, b] = [dir(i - 1), dir(i)];
    const t = Math.min(1, Math.max(0, (u - this.at[i - 1]) / (this.at[i] - this.at[i - 1] || 1)));
    const d: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const l = Math.hypot(d[0], d[1]) || 1;
    return [d[1] / l, -d[0] / l];
  }
  /** How far along and to the right of it a point is. */
  find(q: Point): { u: number; o: number } {
    let best = { u: 0, o: Infinity };
    for (let i = 1; i < this.p.length; i++) {
      const [a, b] = [this.p[i - 1], this.p[i]];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const l = Math.hypot(dx, dy) || 1;
      const t = Math.min(1, Math.max(0, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (l * l)));
      const d = Math.hypot(q[0] - a[0] - dx * t, q[1] - a[1] - dy * t);
      if (d < Math.abs(best.o)) best = { u: this.at[i - 1] + l * t, o: d * (dy * (q[0] - a[0]) - dx * (q[1] - a[1]) >= 0 ? 1 : -1) };
    }
    return best;
  }
}

/** The main road through a merge, always from where the two are one towards where they're apart, and the branch the same way round. */
export function lines(m: Merge, roads: Road[] = []): { main: Line; from: number; branch: Line; one: Road } {
  let [b, a] = [m.before.points, m.after.points];
  // Where the map cuts the main road into short pieces, on along the next ones.
  const kin = roads.filter((r) => r.part === m.after.part && r.part !== undefined && r !== m.after && r !== m.before && r !== m.branch);
  const long = (p: Point[]) => new Line(p).long;
  if (m.splits) for (let n; long(a) < 220 && (n = kin.find((r) => key(r.points[0]) === key(a[a.length - 1]))); ) a = [...a, ...n.points.slice(1)];
  else for (let n; long(b) < 220 && (n = kin.find((r) => key(r.points[r.points.length - 1]) === key(b[0]))); ) b = [...n.points, ...b.slice(1)];
  const way = m.splits ? [...b, ...a.slice(1)] : [...a].reverse().concat([...b].reverse().slice(1));
  return { main: new Line(way), from: new Line(m.splits ? b : a).long, branch: new Line(m.splits ? m.branch.points : [...m.branch.points].reverse()), one: m.splits ? m.before : m.after };
}

/** New lines for the three roads of a merge, or null where it's fine or can't be done. */
export function easeMerge(m: Merge, roads: Road[] = [], share = MERGE.share, quick?: number): Map<Road, Point[]> | null {
  const { main, from, branch, one } = lines(m, roads);
  const clear = (one.w + m.branch.w) / 2 + MERGE.nose + 0.6;
  const run = quick ? quick : m.branch.cls === 'major' && one.cls === 'major' ? MERGE.run.major : MERGE.run.minor;
  const room = Math.max(0, Math.min(MERGE.slide, from * share, from - 8));
  // Along the branch: how far it is from the main road. It joins its own line again where the curve can meet it gently.
  type Spot = { d: number; u: number; o: number; m: number; back: number };
  let pick: Spot | null = null;
  /** For a road that turns away before it's clear: the last spot where it still runs less than 45 degrees off. */
  let turn: Spot | null = null;
  for (let d = 4; d < Math.min(branch.long - 3, 190); d += 2) {
    const [p, q] = [main.find(branch.point(d)), main.find(branch.point(d + 3))];
    if (q.u - p.u < 1.2 || p.u >= main.long - 1) break;
    const slope = (q.o - p.o) / (q.u - p.u);
    if (Math.abs(slope) < 1) turn = { d, u: p.u, o: p.o, m: slope, back: Math.min(room, Math.max(6, 4 * Math.abs(p.o) - (p.u - from))) };
    if (Math.abs(p.o) < clear) continue;
    const back = Math.min(room, Math.max(0, run * Math.abs(p.o) - (p.u - from)));
    const long = p.u - from + back;
    pick = { d, u: p.u, o: p.o, m: slope, back };
    // Steeper than the curve's own end: look farther on.
    if (Math.abs(slope) <= (1.5 * Math.abs(p.o)) / long) break;
  }
  pick ??= turn;
  if (!pick) return null;
  const { d, u: end, o: out, back } = pick;
  const start = from - back;
  const long = end - start;
  const slope = Math.max(-3 * Math.abs(out) / long, Math.min(3 * Math.abs(out) / long, pick.m));
  const curve = (t: number) => out * (3 * t * t - 2 * t * t * t) + slope * long * (t * t * t - t * t);
  const round = (p: Point): Point => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100];
  const node = round(main.point(start));
  const n = Math.max(4, Math.round(long / MERGE.step));
  const eased: Point[] = [node];
  for (let i = 1; i <= n; i++) eased.push(round(main.point(start + (long * i) / n, curve(i / n))));
  const branchWay = [...eased, ...branch.p.filter((_, i) => branch.at[i] > d + 3)];
  // Only as far as the piece after the point itself.
  const own = from + new Line(m.splits ? m.after.points : m.before.points).long;
  const two = main.p.filter((_, i) => main.at[i] > start + 1 && main.at[i] < own + 0.1);
  const single = [...main.p.filter((_, i) => main.at[i] < start - 1), node];
  const apart = [node, ...two];
  const out3 = new Map<Road, Point[]>();
  if (m.splits) { out3.set(m.before, single); out3.set(m.after, apart); out3.set(m.branch, branchWay); }
  else { out3.set(m.after, single.reverse()); out3.set(m.before, apart.reverse()); out3.set(m.branch, branchWay.reverse()); }
  return out3;
}
