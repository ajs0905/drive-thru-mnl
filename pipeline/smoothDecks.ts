/**
 * Roads up on a flyover in smooth curves. Where a flyover of C5's works runs on as one of the
 * city's, both keep the way they came and the walls, rails and lines get a corner right there: the
 * two turn into each other over a stretch now. And every deck's bends get enough points that they
 * don't look like straight pieces put together.
 */
import type { Point, Road, Streets } from '../src/map/types';
import { pack, unpack } from '../src/map/streets';

/** How far back into C5's road and on into the city's the two turn into each other, over how many meters each bit of the way is evened out, and from how high up (m). */
const JOINT = { back: 48, on: 30, even: 7, up: 0.5 };
/** Points on a bend no farther apart than this (m), where the way turns by more than so many degrees at a point. */
const BEND = { step: 2, turn: 0.7 };

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const cm = (v: number) => Math.round(v * 100) / 100;
const ease = (t: number) => { const q = Math.max(0, Math.min(1, t)); return q * q * (3 - 2 * q); };
const raised = (r: Road, i: number) => (r.z?.[i] ?? 0) > JOINT.up;
const same = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];

interface Line { p: Point[]; z: number[]; ws?: number[] }
const lineOf = (r: Road): Line => ({ p: r.points, z: r.z ?? r.points.map(() => 0), ...(r.ws && { ws: r.ws }) });
const turned = (l: Line): Line => ({ p: [...l.p].reverse(), z: [...l.z].reverse(), ...(l.ws && { ws: [...l.ws].reverse() }) });
const along = (p: Point[]) => { const at = [0]; for (let i = 1; i < p.length; i++) at.push(at[i - 1] + dist(p[i - 1], p[i])); return at; };

/** What a line has at `s` meters along. */
function read(l: Line, at: number[], s: number): { p: Point; z: number; w?: number } {
  let i = 1;
  while (i < at.length - 1 && at[i] < s) i++;
  const t = Math.max(0, Math.min(1, (s - at[i - 1]) / (at[i] - at[i - 1] || 1)));
  const m = (a: number, b: number) => a + (b - a) * t;
  return { p: [m(l.p[i - 1][0], l.p[i][0]), m(l.p[i - 1][1], l.p[i][1])], z: m(l.z[i - 1], l.z[i]), ...(l.ws && { w: m(l.ws[i - 1], l.ws[i]) }) };
}

/** A way with its turns evened out: same start and end, same way at both. */
function even(p: Point[], over: number): Point[] {
  const n = p.length - 1;
  const step = p.slice(1).map((q, i) => dist(p[i], q));
  const way: number[] = [];
  for (let i = 0; i < n; i++) { const h = Math.atan2(p[i + 1][1] - p[i][1], p[i + 1][0] - p[i][0]); way.push(i ? way[i - 1] + Math.atan2(Math.sin(h - way[i - 1]), Math.cos(h - way[i - 1])) : h); }
  const mean = step.reduce((s, v) => s + v, 0) / n;
  const reach = Math.ceil((over * 2.5) / mean);
  const soft = way.map((_, i) => { let [sum, all] = [0, 0]; for (let k = -reach; k <= reach; k++) { const g = Math.exp(-((k * mean) ** 2) / (2 * over * over)); sum += g * way[Math.max(0, Math.min(n - 1, i + k))]; all += g; } return sum / all; });
  const out: Point[] = [p[0]];
  for (let i = 0; i < n; i++) out.push([out[i][0] + Math.cos(soft[i]) * step[i], out[i][1] + Math.sin(soft[i]) * step[i]]);
  const [ex, ey] = [p[n][0] - out[n][0], p[n][1] - out[n][1]];
  return out.map((q, i) => { const w = ease(i / n); return [q[0] + ex * w, q[1] + ey * w]; });
}

/** More points on its bends, on a curve through the ones it has. */
function fine(l: Line): Line {
  const n = l.p.length;
  if (n < 3) return l;
  const out: Line = { p: [], z: [], ...(l.ws && { ws: [] }) };
  const way = (i: number) => Math.atan2(l.p[i + 1][1] - l.p[i][1], l.p[i + 1][0] - l.p[i][0]);
  const turn = (i: number) => (i < 1 || i > n - 2 ? 0 : Math.abs(Math.atan2(Math.sin(way(i) - way(i - 1)), Math.cos(way(i) - way(i - 1)))));
  const tangent = (i: number): Point => {
    const [a, b] = [l.p[Math.max(0, i - 1)], l.p[Math.min(n - 1, i + 1)]];
    if (i === 0 || i === n - 1) {
      // At its ends: as much farther round as at the next point.
      const [k, j] = i ? [n - 2, n - 3] : [0, 1];
      const h = i ? way(k) + Math.atan2(Math.sin(way(k) - way(j)), Math.cos(way(k) - way(j))) / 2 : way(k) - Math.atan2(Math.sin(way(j) - way(k)), Math.cos(way(j) - way(k))) / 2;
      return [Math.cos(h), Math.sin(h)];
    }
    // Weighed by how near its neighbors are.
    const [d, e] = [dist(a, l.p[i]) || 1, dist(l.p[i], b) || 1];
    const [u, v]: Point[] = [[(l.p[i][0] - a[0]) / d, (l.p[i][1] - a[1]) / d], [(b[0] - l.p[i][0]) / e, (b[1] - l.p[i][1]) / e]];
    const t: Point = [u[0] * e + v[0] * d, u[1] * e + v[1] * d];
    const m = Math.hypot(...t) || 1;
    return [t[0] / m, t[1] / m];
  };
  for (let i = 0; i < n; i++) {
    out.p.push(l.p[i]);
    out.z.push(l.z[i]);
    if (l.ws) out.ws!.push(l.ws[i]);
    if (i === n - 1) break;
    const long = dist(l.p[i], l.p[i + 1]);
    const bent = Math.max(turn(i), turn(i + 1));
    // A real corner stays one.
    if (long < BEND.step * 1.4 || bent < (BEND.turn * Math.PI) / 180 || bent > 0.5) continue;
    const [a, b, u, v] = [l.p[i], l.p[i + 1], tangent(i), tangent(i + 1)];
    const k = Math.ceil(long / BEND.step);
    for (let j = 1; j < k; j++) {
      const t = j / k;
      const [h0, h1, h2, h3] = [2 * t ** 3 - 3 * t * t + 1, t ** 3 - 2 * t * t + t, 3 * t * t - 2 * t ** 3, t ** 3 - t * t];
      out.p.push([cm(h0 * a[0] + h1 * u[0] * long + h2 * b[0] + h3 * v[0] * long), cm(h0 * a[1] + h1 * u[1] * long + h2 * b[1] + h3 * v[1] * long)]);
      out.z.push(cm(l.z[i] + (l.z[i + 1] - l.z[i]) * t));
      if (l.ws) out.ws!.push(cm(l.ws[i] + (l.ws[i + 1] - l.ws[i]) * t));
    }
  }
  return out;
}

/** `painted`: the streets' own lines, which what's painted up there is measured from. They go along. */
export function smoothDecks(roads: Road[], painted: Streets['lines'], log: (s: string) => void = () => {}): Road[] {
  const lines = new Map<Road, Line>();
  for (const r of roads) if (r.z?.some((z) => z > JOINT.up)) lines.set(r, lineOf(r));
  for (const r of lines.keys()) if (r.part) for (const end of [0, r.points.length - 1]) {
    const tip = r.points[end];
    if (!raised(r, end)) continue;
    const at = (o: Road) => [0, o.points.length - 1].find((i) => same(o.points[i], tip) && raised(o, i));
    const others = [...lines.keys()].filter((o) => o !== r && at(o) !== undefined);
    if (others.length !== 1 || others[0].part) continue;
    const o = others[0];
    // Both from the joint on out.
    const [mine, theirs] = [[r, end] as const, [o, at(o)!] as const].map(([q, i]) => ({ road: q, back: i > 0, line: i > 0 ? turned(lines.get(q)!) : lines.get(q)! }));
    const cuts = [mine, theirs].map((q, k) => { const s = along(q.line.p); return { ...q, at: s, reach: Math.min(k ? JOINT.on : JOINT.back, s[s.length - 1] * 0.9) }; });
    const spots = (q: (typeof cuts)[number]) => { const n = Math.ceil(q.reach / 1.5); return Array.from({ length: n + 1 }, (_, i) => read(q.line, q.at, (q.reach * i) / n)); };
    const [a, b] = cuts.map(spots);
    const way = [...a.slice(1).reverse(), ...b];
    const soft = even(way.map((q) => q.p), JOINT.even);
    log(`  flyover joint at ${tip.map(Math.round).join(', ')}: ${r.id} and ${o.id} turn into each other, moved ${Math.max(...soft.map((q, i) => dist(q, way[i].p))).toFixed(2)} m at most`);
    const joint = a.length - 1;
    const put = (q: (typeof cuts)[number], list: Point[], from: typeof a) => {
      const rest = q.at.map((s, i) => ({ s, i })).filter(({ s }) => s > q.reach + 0.8).map(({ i }) => i);
      const l: Line = { p: [...list.map((e): Point => [cm(e[0]), cm(e[1])]), ...rest.map((i) => q.line.p[i])], z: [...from.map((e) => cm(e.z)), ...rest.map((i) => q.line.z[i])], ...(q.line.ws && { ws: [...from.map((e) => cm(e.w!)), ...rest.map((i) => q.line.ws![i])] }) };
      lines.set(q.road, q.back ? turned(l) : l);
    };
    for (const l of painted) {
      const p = unpack(l.p) as Point[];
      const end = [0, p.length - 1].find((i) => dist(p[i], tip) < 0.05);
      if (end === undefined || !l.z) continue;
      const from = end ? [...p].reverse() : p;
      const s = along(from);
      const now = [...soft.slice(joint), ...from.filter((_, i) => s[i] > cuts[1].reach + 0.8)];
      l.p = pack((end ? now.reverse() : now).map((q): Point => [cm(q[0]), cm(q[1])]));
    }
    put(cuts[0], soft.slice(0, joint + 1).reverse(), a);
    put(cuts[1], soft.slice(joint), b);
  }
  return roads.map((r) => {
    const l = lines.get(r);
    if (!l) return r;
    const { p, z, ws } = fine(l);
    return { ...r, points: p, z, ...(ws && { ws }) };
  });
}
