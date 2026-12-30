/**
 * The road generator: from the mapped road pieces to clean streets. In order: whole streets on smooth lines
 * (network.ts), one outline for all the asphalt with its round corners and sidewalks (surface.ts), and what's painted,
 * measured along the same lines (marks.ts). Here it's put into the map's own shape: the road pieces the traffic, the
 * cops and the GPS drive on (`roads`), and what's drawn (`streets`).
 */
import type { Crossing, Junction, Point, Road, Streets } from '../../src/map/types';
import { bendEnds, laneChains, onLane, sideBySide } from '../../src/geometry/c5Lanes';
import { dist, Line, neatEnds, withoutCrumbs, type P } from '../../src/geometry/line';
import { pack as flat } from '../../src/map/streets';
import { wedges } from '../../src/geometry/c5Works';
import { hull, markings, type Stop } from './marks';
import { heightIn, leftEdge, RANK, rightEdge, roomAt, streets, type Street, type Way } from './network';
import { area, both, close, cutLines, group2, grow, Inside, lean, minus, rounder, surface, union, type Rings } from './surface';

export interface LayInput { roads: Road[]; /** Roads built elsewhere: C5's works and the scenery past the edge. */ fixed: Road[]; signals: Point[]; crossings: Road[]; indoors: (p: Point) => boolean; /** Buildings that can't be cut back. */ stays?: Point[][]; turns: Map<string, string>; /** Driveways to keep whatever they look like. */ needed?: Set<string>; log?: (s: string) => void }
const key = (p: P) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
/** No street lies farther than this (m) from its mapped line. */
const DRIFT = 20;
const cm = (n: number) => Math.round(n * 100) / 100;

/** Outer rings with their holes. */
export function group(r: Rings): P[][][] {
  const inRing = (p: P, q: P[]) => { let c = false; for (let i = 0, j = q.length - 1; i < q.length; j = i++) if (q[i][1] > p[1] !== q[j][1] > p[1] && p[0] < ((q[j][0] - q[i][0]) * (p[1] - q[i][1])) / (q[j][1] - q[i][1]) + q[i][0]) c = !c; return c; };
  const outs = r.filter((q) => area([q]) > 0.02).map((q) => [q]);
  for (const h of r) if (area([h]) < -0.02) outs.filter((q) => inRing(h[0], q[0])).sort((a, b) => area([a[0]]) - area([b[0]]))[0]?.push(h);
  return outs;
}
/** Cut into pieces of at most `size` meters across, so each belongs to one part of the city. */
export function pieces(r: Rings, size: number): P[][][] {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const q of r) for (const [x, y] of q) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const out: P[][][] = [];
  const cut = (q: Rings, a: number, b: number, c: number, d: number) => {
    if (!q.length) return;
    if (c - a <= size && d - b <= size) { out.push(...group(q)); return; }
    const box = (e: number, f: number, g: number, h: number): Rings => [[[e, f], [g, f], [g, h], [e, h]]];
    if (c - a > d - b) { const m = a + Math.max(1, Math.round((c - a) / size / 2)) * size; cut(both(q, box(a, b, m, d)), a, b, m, d); cut(both(q, box(m, b, c, d)), m, b, c, d); }
    else { const m = b + Math.max(1, Math.round((d - b) / size / 2)) * size; cut(both(q, box(a, b, c, m)), a, b, c, m); cut(both(q, box(a, m, c, d)), a, m, c, d); }
  };
  [x0, y0] = [Math.floor(x0 / size) * size, Math.floor(y0 / size) * size];
  cut(r, x0, y0, Math.ceil(x1 / size) * size, Math.ceil(y1 / size) * size);
  return out;
}

/** How wide the sidewalk along C5 is, curb and all (m). */
const WALK = 3.2;

export function layRoads(input: LayInput) {
  const log = input.log ?? (() => {});
  const pins = new Map<string, number>();
  for (const r of input.fixed) for (const p of r.points) pins.set(key(p), r.w);
  // Two of them side by side into one street: as wide as both.
  for (const [a, b] of sideBySide([...input.fixed, ...input.roads]).pairs) { const at = input.fixed.find((r) => r.id === a.id)!.points; pins.set(key(at[at.length - 1]), a.w + b.w); }
  const by = new Map(input.roads.map((r) => [r.id, r]));
  const ways: Way[] = input.roads.map((r) => ({ id: r.id, ...(input.needed?.has(r.id) && { needed: true }), cls: r.cls as Way['cls'], w: r.w, lanes: r.lanes, oneway: r.oneway, bridge: r.bridge, layer: r.layer, roundabout: r.roundabout, name: r.name, points: r.points, z: r.z, highway: r.highway, turns: input.turns.get(r.id.split('#')[0].split('/').slice(0, 2).join('/')) }));
  const used = new Set(ways.flatMap((w) => w.points.map(key)));
  const net = streets(ways, log, input.indoors, new Map([...pins].filter(([k]) => used.has(k))), input.stays, new Set(input.fixed.filter((r) => r.part).flatMap((r) => [r.points[0], r.points[r.points.length - 1]].map(key))));
  // Cleaner lines, but the same streets: nowhere far from where the map has them.
  let worst = { d: 0, name: '', at: [0, 0] as P };
  for (const st of net.streets) {
    const own = [...new Set(st.parts.map((q) => q.way))].map((id) => new Line(by.get(id)!.points));
    for (let s = 0; s <= st.line.long; s += 5) { const p = st.line.point(s); const d = Math.min(...own.map((l) => l.find(p).d)); if (d > worst.d) worst = { d, name: `${st.name ?? st.cls} ${st.parts[0].way}`, at: p }; }
  }
  log(`farthest from its mapped line ${worst.d.toFixed(1)} m (${worst.name})`);
  if (worst.d > DRIFT) throw new Error(`the road generator moved ${worst.name} ${worst.d.toFixed(0)} m off the map at ${worst.at.map(Math.round).join(', ')}`);
  const t0 = performance.now();
  // The roads built elsewhere, where they're at street level: a ramp only up to where it leaves the ground.
  const level = sideBySide(bendEnds([...input.fixed, ...input.roads])).roads.slice(0, input.fixed.length).flatMap((r) => {
    const runs: P[][] = [];
    let now: P[] = [];
    r.points.forEach((p, i) => { if (Math.abs(r.z?.[i] ?? 0) < 0.35) now.push(p); else { if (now.length > 1) runs.push(now); now = []; } });
    if (now.length > 1) runs.push(now);
    return runs.map((p) => ({ r, p, w: r.w }));
  });
  // Where one ends in a crossing of new streets, the crossing is one piece of asphalt: the other road starts past it.
  const cut = new Map<string, number>();
  const fixed: { p: P[]; w: number }[] = [];
  const patch: { p: P[]; w: number }[] = [];
  const tapers: P[][] = [];
  for (const { r, p, w } of level) {
    const l = new Line(p);
    const ends = ([0, 1] as const).map((e) => {
      const tip = e ? p[p.length - 1] : p[0];
      const at = e ? r.points[r.points.length - 1] : r.points[0];
      if (key(tip) !== key(at)) return 0;
      const h = l.heading(e ? l.long : 0);
      const cross = net.streets.flatMap((st) => st.cls === 'service' ? [] : st.nodes.filter((n) => n.key === key(tip)).map((n) => ({ st, s: n.s, t: Math.abs(Math.sin(st.line.heading(n.s) - h)) }))).filter((c) => c.t > 0.5);
      // Straight on into a new street: its asphalt widens or narrows to this road's over a stretch, no step.
      const out = e ? h : h + Math.PI;
      for (const st of net.streets) if (st.cls !== 'service') for (const n of st.nodes) if (n.key === key(tip)) {
        const c = Math.cos(st.line.heading(n.s) - out);
        const way = c > 0.8 ? 1 : c < -0.8 ? -1 : 0;
        const run = Math.min(36, way > 0 ? st.line.long - n.s : n.s);
        const s = n.s + way * run;
        if (!way || run < 8 || leftEdge(st, s) - rightEdge(st, s) < w * 0.6) continue;
        const u = e ? l.long : 0;
        tapers.push(hull([l.point(u, w / 2), l.point(u, -w / 2), st.line.point(s, leftEdge(st, s)), st.line.point(s, rightEdge(st, s))]));
      }
      if (!cross.length || !net.streets.some((st) => st.cls !== 'service' && st.nodes.some((n) => n.key === key(tip)) && !cross.some((c) => c.st === st))) return 0;
      const far = Math.max(...cross.map((c) => (leftEdge(c.st, c.s) - rightEdge(c.st, c.s)) / 2 / c.t));
      const d = Math.min(far + 6.5, l.long * 0.45);
      cut.set(`${r.id}|${e}`, cm(d));
      return d;
    });
    const s = l.stations(0, l.long, 20);
    const part = (a: number, b: number) => [l.point(a), ...s.filter((q) => q > a + 0.1 && q < b - 0.1).map((q) => l.point(q)), l.point(b)];
    if (ends[0]) patch.push({ p: part(0, ends[0] + 0.05), w });
    if (ends[1]) patch.push({ p: part(l.long - ends[1] - 0.05, l.long), w });
    fixed.push({ p: part(ends[0], l.long - ends[1]), w });
  }
  log(`crossings that take in a road built elsewhere: ${[...cut].map((c) => c.join(' ')).join(', ')}`);
  const laidOut = surface(net.streets, fixed, patch, tapers);
  // C5's own roads where they lie level with the streets get a curb and a sidewalk like any other; where they go down or up their walls take over.
  const works = sideBySide(bendEnds([...input.fixed, ...input.roads])).roads.slice(0, input.fixed.length).filter((r) => r.part);
  const band = (p: P[], w: number): P[] => { const l = new Line(p); const s = l.stations(0, l.long, 8); const q = [...s.map((e) => l.point(e, w / 2)), ...s.map((e) => l.point(e, -w / 2)).reverse()]; return area([q]) < 0 ? q.reverse() : q; };
  const runsOf = (r: Road, ok: (z: number) => boolean) => { const out: P[][] = []; let now: P[] = []; r.points.forEach((p, i) => { if (ok(r.z?.[i] ?? 0)) now.push(p); else { if (now.length > 1) out.push(now); now = []; } }); if (now.length > 1) out.push(now); return out.map((p) => band(p, r.w)); };
  const plain = union(works.flatMap((r) => runsOf(r, (z) => Math.abs(z) < 0.1)));
  const each = union(works.flatMap((r) => runsOf(r, () => true)));
  // Where two pieces of one road meet in a bend its surface runs on around it.
  const bendsOf = (ok: (z: number) => boolean) => minus(union(laneChains(works).flatMap((l) => {
    // Only the stretches at that height: a crumb of a flyover's edge beside a street isn't asphalt.
    const runs: number[][] = [];
    let now: number[] = [];
    l.at.forEach((s, i) => { if (ok(l.path[i][2])) now.push(s); else { if (now.length > 1) runs.push(now); now = []; } });
    if (now.length > 1) runs.push(now);
    return runs.map((run) => { const e = run.map((s) => ([1, -1] as const).map((o) => { const { p } = onLane(l, s, o * onLane(l, s).half); return [p[0], p[1]] as P; })); const q = [...e.map((x) => x[0]), ...e.map((x) => x[1]).reverse()]; return area([q]) < 0 ? q.reverse() : q; });
  })), each);
  const [bends, lowBends] = [bendsOf(() => true), bendsOf((z) => Math.abs(z) < 1)];
  const level0 = union(plain, both(lowBends, grow(plain, 1)));
  const whole = union(each, bends);
  // Up to about a curb's height over the street, bends included: no sidewalk or ground shows through where two pieces meet.
  const foot = (() => { const q = union(works.flatMap((r) => runsOf(r, (z) => Math.abs(z) < 1))); return union(q, both(lowBends, grow(q, 1))); })();
  // Without the hairs along the edges that two cuts of one road leave.
  const steep = grow(grow(minus(whole, level0), -0.5), 0.5);
  // Asphalt where two of them split or join, and in cracks too thin for a curb and a sidewalk.
  const laid = union(laidOut.all, level0);
  const taken = union(union(laid, laidOut.others), steep);
  const fill = minus(minus(grow(grow(union(laid, union(minus(close(laid, 0.5), laid), wedges(sideBySide(bendEnds([...input.fixed, ...input.roads])).roads.slice(0, input.fixed.length)).map((q) => (area([q]) < 0 ? [...q].reverse() : q)))), -0.3), 0.3), laid), taken).filter((q) => area([q]) > 0.02 || area([q]) < 0);
  const beside = group2(grow(grow(minus(grow(level0, WALK), union(taken, fill)), -0.4), 0.4)).filter((q) => area(q) > 6).flat();
  // A street's own end is rounded off; where it runs on as one of C5's roads that would leave a stub of sidewalk in the road: asphalt.
  const both2 = union(union(laid, laidOut.others), union(fill, foot));
  const meet = new Inside(both(grow(foot, 3), grow(laidOut.all, 3)));
  const stubs = group2(minus(close(both2, 2), both2)).filter((q) => area(q) > 0.15 && area(q) < 7 && q[0].some((p) => meet.has(p))).flat();
  // And straight on from the one's curb to the other's, on both sides.
  const rim = both2;
  const reach = (p: P, n: P, most: number): number | null => {
    let best = Infinity;
    for (const q of rim) for (let i = 0; i < q.length; i++) {
      const [a, b] = [q[i], q[(i + 1) % q.length]];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const den = n[0] * dy - n[1] * dx;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((a[0] - p[0]) * dy - (a[1] - p[1]) * dx) / den;
      const s = ((a[0] - p[0]) * n[1] - (a[1] - p[1]) * n[0]) / den;
      if (s >= 0 && s <= 1 && t > 0 && t < best) best = t;
    }
    return best < most ? best : null;
  };
  /** Its middle and the way it goes, `d` m in from an end. */
  const inFrom = (l: P[], end: boolean, d: number): { p: P; u: P } => {
    const q = end ? [...l].reverse() : l;
    let s = 0;
    for (let i = 1; ; i++) { const g = Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]) || 1; const u: P = [(q[i][0] - q[i - 1][0]) / g, (q[i][1] - q[i - 1][1]) / g]; if (s + g >= d || i === q.length - 1) return { p: [q[i - 1][0] + u[0] * (d - s), q[i - 1][1] + u[1] * (d - s)], u }; s += g; }
  };
  const seams: Rings = works.flatMap((r) => ([false, true] as const).flatMap((end) => [[2.2, 2.6], [4, 4.4], [6, 7]].flatMap(([back, on]): Rings => {
    const tip = (end ? r.points[r.points.length - 1] : r.points[0]) as P;
    if (Math.abs((end ? r.z?.[r.z.length - 1] : r.z?.[0]) ?? 0) > 0.3) return [];
    const at = (o: { points: Point[] }) => (dist(o.points[0] as P, tip) < 0.05 ? false : dist(o.points[o.points.length - 1] as P, tip) < 0.05 ? true : null);
    const a = inFrom(r.points as P[], end, back);
    const o = input.roads.filter((q) => !q.part && at(q) !== null && Math.abs(q.w - r.w) < 2.5).map((q) => inFrom(q.points as P[], at(q)!, on)).find((b) => a.u[0] * b.u[0] + a.u[1] * b.u[1] < -0.85);
    if (!o) return [];
    // Across, the same side for both.
    const [n, m]: P[] = [[-a.u[1], a.u[0]], [o.u[1], -o.u[0]]];
    return [1, -1].flatMap((side): Rings => {
      const [s, t] = [reach(a.p, [n[0] * side, n[1] * side], r.w / 2 + 1.6), reach(o.p, [m[0] * side, m[1] * side], r.w / 2 + 2.6)];
      if (s === null || t === null) return [];
      const q: Rings[number] = [a.p, [a.p[0] + n[0] * side * s, a.p[1] + n[1] * side * s], [o.p[0] + m[0] * side * t, o.p[1] + m[1] * side * t], o.p];
      return [area([q]) < 0 ? q.reverse() : q];
    });
  })));
  for (const q of seams) console.log('  straight curb where C5 meets the city:', q[1].map(Math.round).join(','));
  for (const q of stubs) console.log('  sidewalk stub off:', q[0].map(Math.round).join(','), area([q]).toFixed(1));
  const joined = union(fill, minus(union(grow(stubs, 0.02), union(seams)), both2));
  // A strip of land that runs out beside C5's roads ends round, where it's still wide enough for its curb: past that it's asphalt.
  const near = grow(foot, 1.5);
  const now = union(both2, joined);
  const ends = group2(minus(grow(grow(now, 0.62, 0.003), -0.62, 0.003), now)).filter((q) => area(q) > 0.01 && area(q) < 9 && both(q, near).length).flat();
  const filled = union(joined, grow(ends, 0.02));
  // What lies in the narrow gaps between C5's own roads looks like them.
  const [works0, rimOf] = [grow(foot, 0.12), (q: Rings) => q.map((r) => [...r, r[0]])];
  const far = (l: P[][]) => l.reduce((s, e) => s + e.reduce((t, p, i) => (i ? t + dist(p, e[i - 1]) : 0), 0), 0);
  const mend = group2(both(minus(close(foot, 1.1), foot), union(laidOut.all, filled))).filter((q) => area(q) > 0.3 && far(cutLines(rimOf(q), works0, true)) > 0.6 * far(rimOf(q))).flat();
  const sf = { ...laidOut, all: union(laidOut.all, filled), main: union(laidOut.main, filled), flat: minus(level0, union(laidOut.all)), steep, inside: grow(grow(whole, 0.05), -0.4), others: union(laidOut.others, foot), mend, walk: minus(union(laidOut.walk, beside), union(filled, foot)) };
  const t1 = performance.now();
  const walks = input.crossings.flatMap((r) => r.points.slice(1).map((p, i) => [r.points[i], p] as [P, P]));
  const mk = markings(net.streets, sf, input.signals, walks);
  log(`surface ${Math.round(t1 - t0)} ms, marks ${Math.round(performance.now() - t1)} ms`);

  // The pieces to drive on: from node to node, on the middle of the asphalt. Where streets meet they share a point: the bigger one's.
  const mid = (st: Street, s: number) => (leftEdge(st, s) + rightEdge(st, s)) / 2;
  const spots = new Map<string, { p: P; rank: number }>();
  for (const st of net.streets) for (const n of st.nodes) {
    const ends = n.s < 0.5 || n.s > st.line.long - 0.5;
    const rank = RANK[st.cls] * 100 + (ends ? 0 : 50) + (leftEdge(st, n.s) - rightEdge(st, n.s));
    const old = spots.get(n.key);
    if (!old || rank > old.rank) spots.set(n.key, { p: pins.has(n.key) ? (n.key.split(',').map(Number) as P) : st.line.point(n.s, mid(st, n.s)).map(cm) as P, rank });
  }
  // Into a road built elsewhere: a street's own asphalt starts where it comes out of the other one's. Lanes that run on side by side have no such spot.
  const there = new Inside(sf.others);
  const outOf = (st: Street, s: number, way: 1 | -1, most: number) => { const o = mid(st, s); for (let d = 0; d <= Math.min(20, most); d += 0.25) if (!there.has(st.line.point(s + way * d, o)) && (d > 0.5 || !there.has(st.line.point(s + way * 1, o)))) return d > 0.5 ? cm(d) : -1; return -1; };
  let links = 0;
  const onMain = new Inside(sf.main);
  const roads: Road[] = [];
  const seen = new Map<string, number>();
  const corners = new Map<string, { pts: P[]; z: number; cls: Road['cls'] }>();
  for (const st of net.streets) {
    const js = mk.stops.get(st.id)!;
    st.parts.forEach((part, i) => {
      const [a, b] = [part.from, part.to];
      const from = by.get(part.way)!;
      const [ka, kb] = [st.nodes[i].key, st.nodes[i + 1].key];
      if (b - a < 0.2 && ka === kb) return;
      const lift = st.raised.some(([x, y]) => x < b && y > a);
      const s = st.line.stations(a, b, lift ? 6 : st.lean ? 12 : 60);
      let pts = s.map((e) => st.line.point(e, mid(st, e)));
      let zs = s.map((e) => heightIn(st.z, e));
      // Both ends on the shared points; a jump to the side is spread over a few meters.
      const meet = (list: P[], z: number[], to: P) => { const off = dist(list[0], to); const back = off > 0.4 ? Math.min(14, dist(list[0], list[list.length - 1]) * 0.45) : 0; let k = 1; while (k < list.length - 1 && dist(list[0], list[k]) < back) k++; return [[to, ...list.slice(k)], [z[0], ...z.slice(k)]] as [P[], number[]]; };
      [pts, zs] = meet(pts, zs, spots.get(ka)!.p);
      [pts, zs] = meet([...pts].reverse(), [...zs].reverse(), spots.get(kb)!.p);
      pts.reverse(); zs.reverse();
      const p = pts.map(([x, y]) => [cm(x), cm(y)] as Point);
      const keep = p.map((q, k) => k === 0 || k === p.length - 1 || (dist(p[k - 1], q) > 0.05 && dist(q, p[0]) > 1.5 && dist(q, p[p.length - 1]) > 1.5));
      const [ca, cb] = [mk.clear.get(`${st.id}|${ka}`), mk.clear.get(`${st.id}|${kb}`)];
      const long = b - a;
      const trim: [number, number] = [ca ? cm(Math.max(0, Math.min(long, ca[1] - a))) : pins.has(ka) ? outOf(st, a, 1, long) : -1, cb ? cm(Math.max(0, Math.min(long, b - cb[0]))) : pins.has(kb) ? outOf(st, b, -1, long) : -1];
      const over = Math.max(0, trim[0]) + Math.max(0, trim[1]) - long;
      if (over > 0) { const sum = Math.max(0, trim[0]) + Math.max(0, trim[1]); if (trim[0] > 0) trim[0] = cm((trim[0] / sum) * long); if (trim[1] > 0) trim[1] = cm((trim[1] / sum) * long); }
      // A short link across a junction's open asphalt is part of the junction: nobody waits on it.
      if (long < 46 && !lift && st.oneway && (st.line.long < 60 || long < 34)) {
        const n = Math.ceil(long);
        const open = Array.from({ length: n }, (_, k) => { const e = a + ((k + 0.5) * long) / n; return onMain.has(st.line.point(e, leftEdge(st, e) + 1.5)) || onMain.has(st.line.point(e, rightEdge(st, e) - 1.5)); });
        const own = (open.filter((u) => !u).length / n) * long;
        const now = long - Math.max(0, trim[0]) - Math.max(0, trim[1]);
        if (own < 13 && now >= 15) { links++; const each = cm((long - Math.max(6, own)) / 2); trim[0] = each; trim[1] = each; }
      }
      // Where a car waits: its nose behind the line.
      const wait = (m: Stop | undefined, side: 'A' | 'B') => (m && !m.pass ? mk.lineAt(m, side) : null);
      const wb = wait(js.find((m) => m.a <= b + 0.1 && m.b >= b - 0.1), 'A');
      const wa = wait(js.find((m) => m.a <= a + 0.1 && m.b >= a - 0.1), 'B');
      const hold: [number, number] = [wa !== null && !st.oneway && wa > a && wa < b ? cm(wa - a + 0.6) : 0, wb !== null && wb > a && wb < b ? cm(b - wb + 0.6) : 0];
      const n = seen.get(part.way) ?? 0;
      seen.set(part.way, n + 1);
      // Wider than its lanes up on a flyover, by the spot.
      const wide = lift && [...s].some((e) => roomAt(st, e) > 0.03);
      const ws = wide ? p.filter((_, k) => keep[k]).map((q, k, l) => { const e = k === 0 ? a : k === l.length - 1 ? b : st.line.find(q).s; return cm(part.w + 2 * roomAt(st, e)); }) : undefined;
      const { points: _p, z: _z, trim: _t, w: _w, ws: _ws, lanes: _l, ...rest } = from;
      roads.push({ ...rest, id: n ? `${part.way}/${n}` : part.way, w: cm(part.w), ...(wide && { ws }), lanes: part.lanes, points: p.filter((_, k) => keep[k]), ...(lift && { z: zs.map(cm).filter((_, k) => keep[k]) }), trim, ...((hold[0] > 0 || hold[1] > 0) && { hold }) });
      for (const [k, c, end] of [[ka, ca, 1], [kb, cb, 0]] as const) if (c) {
        const g = mk.group(k);
        const l = corners.get(g) ?? { pts: [], z: heightIn(st.z, st.nodes[i + (end ? 0 : 1)].s), cls: 'service' };
        const e = c[end];
        l.pts.push(st.line.point(e, leftEdge(st, e)), st.line.point(e, rightEdge(st, e)));
        if (RANK[st.cls] > RANK[l.cls as 'service']) l.cls = st.cls;
        corners.set(g, l);
      }
    });
  }
  log(`links that are part of a junction ${links}`);
  const junctions: Junction[] = [...corners].flatMap(([, c], i) => { if (c.pts.length < 6) return []; const h = hull(c.pts); const ring = Math.abs(c.z) > 0.3 ? h : both(sf.all, [h]).sort((x, y) => area([y]) - area([x]))[0]; return ring?.length > 2 && area([ring]) > 1 ? [{ id: `j${i}`, ring: ring.map(([x, y]) => [cm(x), cm(y)] as Point), z: cm(Math.abs(c.z) < 0.06 ? 0 : c.z), cls: c.cls, ...(Math.abs(c.z) <= 0.3 && { covered: true as const }) }] : []; });
  /** From curb to curb as the asphalt really lies, over the whole width of a crossing. */
  const solid = new Inside(sf.all);
  const across = (st: Street, s: number): [number, number] => {
    const from = mid(st, s);
    const side = (out: 1 | -1) => Math.min(...[-1.8, -0.9, 0, 0.9, 1.8].map((u) => { const most = (leftEdge(st, s) - rightEdge(st, s)) / 2 + 3; let d = 1; while (d < most && solid.has(st.line.point(s + u, from + out * d))) d += 0.05; return d; }));
    return [from + side(1), from - side(-1)];
  };
  const crossings: Crossing[] = mk.zebras.map(({ st: id, s }) => { const st = net.streets[id]; const h = st.line.heading(s); const [l, r] = across(st, s); const c = st.line.point(s, (l + r) / 2); return { c: [cm(c[0]), cm(c[1])], dir: [Math.round(Math.cos(h) * 1e4) / 1e4, Math.round(Math.sin(h) * 1e4) / 1e4], half: cm((l - r) / 2), w: 3.6, z: 0, cls: st.cls }; });
  const out: Omit<Streets, 'main' | 'side' | 'walk' | 'ground' | 'curb'> = {
    lines: net.streets.map((s) => ({ p: flat(s.line.p), ...(s.raised.length && { z: s.z!.flatMap((e) => [cm(e.s), cm(e.z)]) }) })),
    runs: mk.runs.map((r) => [r.st, cm(r.o), cm(r.a), cm(r.b), r.n, r.yellow ? 1 : 0]),
    bars: mk.bars.map((r) => [r.st, cm(r.s), cm(r.lo), cm(r.hi)]),
    arrows: mk.arrows.map((r) => [r.st, cm(r.s), cm(r.o), r.ways]),
    edge: mk.edge.map(flat),
    boxes: mk.boxes.map(flat),
    paint: mk.gores.flatMap((g) => g.lines.map((l) => ({ p: flat(l.p), ...(l.z.some((z) => z > 0) && { z: l.z.map(cm) }), w: cm(l.w), n: l.n }))),
    noses: mk.gores.flatMap((g) => (g.isle ? [{ p: flat(g.isle.p.flat()), z: g.isle.z.flat().map((v) => Math.round(v * 1000) / 1000) }] : [])),
    aprons: mk.gores.flatMap((g) => (g.slope ? [{ a: flat(g.slope.a), b: flat(g.slope.b), z: g.slope.z.map(cm), ...(g.slope.under && { under: g.slope.under }) }] : [])),
    hatch: mk.gores.flatMap((g) => g.hatch.map((h) => [...flat(h.p), ...(h.z.some((z) => z > 0) ? h.z.map(cm) : [])])),
  };
  return { roads, junctions, crossings, streets: out, net, surface: sf, marks: mk, cut };
}

/** Two points a few centimeters apart as one: their little side turns every which way once it's rounded to centimeters. */
const merged = (q: P[]): P[] => {
  const out: P[] = [];
  for (let i = 0; i < q.length; i++) {
    const [p, b] = [q[i], q[i + 1]];
    if (b && dist(p, b) < 0.12) { out.push([(p[0] + b[0]) / 2, (p[1] + b[1]) / 2]); i++; } else out.push(p);
  }
  return out.length > 3 ? out : q;
};
/** What's drawn, cut to pieces: the asphalt, the sidewalks, and the raised ground of the blocks inside `region`. */
export function shapes(sf: ReturnType<typeof surface> & { flat: Rings; steep: Rings; inside: Rings; mend?: Rings }, region: Rings, hole: Rings, lawns: Rings = [], cutOut: Rings = []): Pick<Streets, 'main' | 'side' | 'walk' | 'ground' | 'curb' | 'mend'> {
  const put = (r: Rings, size = 64) => pieces(r, size).map((q) => q.map(flat));
  const all = union(sf.all);
  const walk = minus(both(sf.walk, region), hole);
  const byC5 = new Inside(grow(union(sf.flat, sf.steep), 1));
  // The curb runs past hair-thin cracks between two pieces of asphalt.
  const rim = rounder(lean(close(union(all, sf.flat), 0.03), 0.006).map(merged)).filter((q) => Math.abs(area([q])) > 0.5);
  return { ...(sf.mend?.length && { mend: put(grow(sf.mend, 0.04)) }), main: put(sf.mend?.length ? minus(sf.main, sf.mend) : sf.main), side: put(sf.side), walk: put(walk), ground: put(minus(minus(region, union(all, sf.others)), union(union(walk, hole), lawns))), curb: cutLines(rim.map((q) => [...q, q[0]]), [grow(minus(sf.others, grow(sf.flat, 0.4)), 0.3), grow(sf.steep, 0.3), sf.inside, grow(cutOut, 0.3)].reduce((q, r) => union(q, union(r)), [] as Rings)).map(withoutCrumbs).map((l) => neatEnds(l, [l[0], l[l.length - 1]].some((p) => byC5.has(p)) ? 2 : 0)).filter((l) => l.reduce((s, p, i) => (i ? s + dist(p, l[i - 1]) : 0), 0) > 0.8).map(flat) };
}
export { Inside, minus, union, grow, area, both };
