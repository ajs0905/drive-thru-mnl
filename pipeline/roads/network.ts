/** The mapped road pieces as a clean network of whole streets: stubs gone, pieces joined, both sides of an avenue moved apart to fit a middle strip, forks side by side. */
import { dist, headingOf, lerp, Line, rounded, simplify, turnOf, type P } from '../../src/geometry/line';
import { center, spread } from './spread';

export interface Way { /** A driveway to keep: a car park's entrance is on it. */ needed?: boolean; id: string; cls: 'major' | 'minor' | 'service'; w: number; lanes?: number; oneway?: true; bridge?: true; tunnel?: true; layer?: number; roundabout?: true; name?: string; points: P[]; z?: number[]; turns?: string; highway: string }
export interface Part { from: number; to: number; w: number; lanes: number; turns?: string; way: string }
export interface Street { id: number; cls: Way['cls']; oneway: boolean; line: Line; parts: Part[]; name?: string; loop?: boolean; /** One lane each way at most, no avenue: a neighborhood's street, with a narrow sidewalk and no edge lines. */ small?: boolean; raised: [number, number][]; /** Room beside its lanes on each side, by station, where it goes up (`SHOULDER`). */ room?: { s: number; m: number }[]; /** An avenue's side: its width by the middle strip, which stays straight; wider parts reach out to the right. */ lean?: number; /** Its width where it carries on into a road built elsewhere. */ tips?: [number | null, number | null]; /** Its height over the street level, by station; none if flat. */ z?: { s: number; z: number }[]; ends: [string, string]; nodes: { key: string; s: number }[]; fork?: [Fork | null, Fork | null] }
export interface Fork { main: number; stem: number }
export const LANE = 3.84;
/**
 * Room beside the lanes where a street goes up, on each side (m): between two walls it's tight without. It gets as much
 * as there is: from `from` up to `full` m high it grows in, and it stays `clear` of the next street's edge at about its
 * own height, half of that each where the other one is up there too. It changes by at most `ease` m per meter along.
 */
export const SHOULDER = { one: 0.95, more: 0.6, from: 0.9, full: 2, clear: 1, both: 1.15, ease: 0.04 };
/** Neighborhood streets come in two sizes (m): one way, both ways. */
export const SMALL = { oneway: 6, both: 2 * LANE + 0.7 };
export const RANK = { service: 0, minor: 1, major: 2 };
const key = (p: P) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
const long = (p: P[]) => p.reduce((s, q, i) => (i ? s + dist(p[i - 1], q) : 0), 0);


export const NET = { tail: 42, stub: 90, tol: 0.6, median: 2.4, pair: 34, bend: 32, fork: 42 };

export function streets(input: Way[], log: (s: string) => void, indoors: (p: P) => boolean = () => false, pins: Map<string, number> = new Map(), stays: P[][] = [], works: Set<string> = new Set()) {
  let ways = input.map((w) => ({ ...w, points: w.points.slice(), z: w.z?.slice() }));
  // Ends that carry on into a road that's built elsewhere (C5, the scenery past the edge) stay where they are.
  const pinned = (k: string) => pins.has(k);
  // Split at every point shared with another way.
  const uses = new Map<string, number>();
  for (const w of ways) w.points.forEach((p, i) => uses.set(key(p), (uses.get(key(p)) ?? 0) + (i === 0 || i === w.points.length - 1 ? 1 : 2)));
  ways = ways.flatMap((w) => {
    const out: typeof ways = [];
    let from = 0;
    for (let i = 1; i < w.points.length; i++) if (i === w.points.length - 1 || uses.get(key(w.points[i]))! > 2 || pinned(key(w.points[i]))) { out.push({ ...w, points: w.points.slice(from, i + 1), z: w.z?.slice(from, i + 1) }); from = i; }
    return out;
  });
  // Driveways through a building: a covered drop-off or a ramp to a basement, not a road.
  const before = ways.length;
  ways = ways.filter((w) => { if (w.cls !== 'service' || w.bridge || w.needed) return true; const l = new Line(w.points); const n = Math.max(2, Math.ceil(l.long / 2)); let hit = 0; for (let i = 0; i < n; i++) if (indoors(l.point(((i + 0.5) * l.long) / n))) hit++; return hit / n < 0.2; });
  log(`driveways through buildings dropped ${before - ways.length}`);
  // Driveways that lead nowhere, tip by tip.
  let dropped = 0;
  for (;;) {
    const at = new Map<string, number>([...pins.keys()].map((k) => [k, 1]));
    for (const w of ways) for (const p of [w.points[0], w.points[w.points.length - 1]]) at.set(key(p), (at.get(key(p)) ?? 0) + 1);
    const keep = ways.filter((w) => w.cls !== 'service' || w.needed || (at.get(key(w.points[0]))! > 1 && at.get(key(w.points[w.points.length - 1]))! > 1));
    if (keep.length === ways.length) break;
    dropped += ways.length - keep.length; ways = keep;
  }
  log(`stubs dropped ${dropped}`);
  // What no street leads to.
  {
    const root = new Map<string, string>();
    const find = (k: string): string => { let q = k; while ((root.get(q) ?? q) !== q) q = root.get(q)!; root.set(k, q); return q; };
    const tips = (w: (typeof ways)[0]) => [key(w.points[0]), key(w.points[w.points.length - 1])];
    for (const w of ways) { const [a, b] = tips(w).map(find); if (a !== b) root.set(a, b); }
    const linked = new Set(ways.filter((w) => w.cls !== 'service').flatMap((w) => tips(w).map(find)));
    const n = ways.length;
    ways = ways.filter((w) => linked.has(find(tips(w)[0])));
    log(`loose driveways dropped ${n - ways.length}`);
  }

  // Driveways are roads only where they lead from one street to another, by the shortest way; the rest (drop-offs, loops back to the same street) goes. A car park's entrance keeps its way out.
  {
    const streetsAt = new Map<string, Set<string>>([...pins.keys()].map((k) => [k, new Set([`built elsewhere ${k}`])]));
    for (const w of ways) if (w.cls !== 'service') for (const p of [w.points[0], w.points[w.points.length - 1]]) { const k = key(p); streetsAt.set(k, (streetsAt.get(k) ?? new Set()).add(w.name ?? w.id.split('/').slice(0, 2).join('/'))); }
    const next = new Map<string, { to: string; w: (typeof ways)[0]; l: number }[]>();
    const drives = ways.filter((w) => w.cls === 'service');
    for (const w of drives) { const [a, b] = [key(w.points[0]), key(w.points[w.points.length - 1])]; const l = long(w.points); next.set(a, [...(next.get(a) ?? []), { to: b, w, l }]); next.set(b, [...(next.get(b) ?? []), { to: a, w, l }]); }
    const stay = new Set<(typeof ways)[0]>();
    /** The shortest ways over driveways from `from` to the first spot on each street that `ok` takes. */
    const reach = (from: string, ok: (s: string) => boolean, avoid?: (typeof ways)[0]) => {
      const best = new Map<string, { l: number; via: (typeof ways)[0][] }>([[from, { l: 0, via: [] }]]);
      const open = [from];
      const done = new Set<string>();
      const found = new Map<string, { l: number; via: (typeof ways)[0][] }>();
      while (open.length) {
        open.sort((a, b) => best.get(b)!.l - best.get(a)!.l);
        const k = open.pop()!;
        if (done.has(k)) continue;
        done.add(k);
        const me = best.get(k)!;
        const here = streetsAt.get(k);
        if (here && (k !== from || avoid)) { for (const s of here) if (ok(s) && !found.has(s)) found.set(s, me); continue; }
        for (const e of next.get(k) ?? []) { if (e.w === avoid) continue; const l = me.l + e.l; if (l < (best.get(e.to)?.l ?? Infinity)) { best.set(e.to, { l, via: [...me.via, e.w] }); open.push(e.to); } }
      }
      return found;
    };
    const pairs = new Map<string, { l: number; via: (typeof ways)[0][] }>();
    for (const [k, mine] of streetsAt) if (next.has(k)) for (const [s, way] of reach(k, (o) => !mine.has(o))) for (const m of mine) { const id = [m, s].sort().join('|'); if (way.l < (pairs.get(id)?.l ?? Infinity)) pairs.set(id, way); }
    for (const { l, via } of pairs.values()) if (l < 420) for (const w of via) stay.add(w);
    for (const w of drives) if (w.needed) { stay.add(w); for (const p of [w.points[0], w.points[w.points.length - 1]]) { const k = key(p); if (streetsAt.has(k)) continue; const near = [...reach(k, () => true, w).values()].sort((a, b) => a.l - b.l)[0]; for (const v of near?.via ?? []) stay.add(v); } }
    const n = drives.length;
    ways = ways.filter((w) => w.cls !== 'service' || stay.has(w));
    log(`driveways that lead nowhere dropped ${n - stay.size} of ${n}`);
  }
  // Street ends too short to be a street of their own: a few meters up to somebody's gate.
  {
    const at = new Map<string, (typeof ways)[0][]>();
    for (const w of ways) for (const p of [w.points[0], w.points[w.points.length - 1]]) at.set(key(p), [...(at.get(key(p)) ?? []), w]);
    const gone = new Set<(typeof ways)[0]>();
    for (const w of ways) for (const p of [w.points[0], w.points[w.points.length - 1]]) {
      if (at.get(key(p))!.length > 1 || pinned(key(p)) || w.bridge || w.cls !== 'minor') continue;
      const tail = [w];
      let k = key(p);
      for (;;) { const c = tail[tail.length - 1]; const far = key(c.points[0]) === k ? key(c.points[c.points.length - 1]) : key(c.points[0]); const on = at.get(far)!; if (on.length !== 2 || pinned(far)) break; const n = on.find((e) => e !== c); if (!n || n.cls !== 'minor' || tail.includes(n)) break; tail.push(n); k = far; }
      if (tail.reduce((s, e) => s + long(e.points), 0) < NET.tail) for (const e of tail) gone.add(e);
    }
    ways = ways.filter((w) => !gone.has(w));
    log(`short street ends dropped ${gone.size}`);
  }

  type W = (typeof ways)[0];
  const ends = new Map<string, { w: W; start: boolean }[]>();
  for (const w of ways) { for (const start of [true, false]) { const k = key(start ? w.points[0] : w.points[w.points.length - 1]); ends.set(k, [...(ends.get(k) ?? []), { w, start }]); } }
  const out = (e: { w: W; start: boolean }) => { const p = e.start ? e.w.points : [...e.w.points].reverse(); let i = 1; let l = 0; while (i < p.length - 1 && l + dist(p[i - 1], p[i]) < 9) { l += dist(p[i - 1], p[i]); i++; } return headingOf(p[0], p[i]); };
  const lanesOf = (w: W) => w.lanes ?? (w.oneway ? Math.max(1, Math.round(w.w / 3.9)) : 2);

  // Forks: one one-way road on one side, two or more on the other, all nearly in line.
  const forks = new Map<string, { stem: { w: W; start: boolean }; arms: { w: W; start: boolean }[] }>();
  for (const [k, list] of ends) {
    const l = list.filter((e) => e.w.cls !== 'service');
    if (l.length < 3 || pinned(k) || l.some((e) => !e.w.oneway || e.w.roundabout)) continue;
    const into = l.filter((e) => !e.start);
    const from = l.filter((e) => e.start);
    const [stem, arms] = into.length === 1 ? [into[0], from] : from.length === 1 ? [from[0], into] : [null, []];
    if (!stem) continue;
    const h = out(stem);
    if (arms.every((a) => Math.abs(turnOf(h + Math.PI, out(a))) < (NET.fork * Math.PI) / 180)) forks.set(k, { stem, arms });
  }
  log(`forks ${forks.size}`);

  // Chains of pieces that go on into each other.
  const joined = new Map<string, { w: W; start: boolean }>();
  const nameOf = (e: { w: W; start: boolean }) => `${ways.indexOf(e.w)}|${e.start}`;
  for (const [k, list] of ends) {
    if (forks.has(k)) continue;
    const opts: { a: (typeof list)[0]; b: (typeof list)[0]; cost: number }[] = [];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const [a, b] = [list[i], list[j]];
      if (a.w === b.w || !!a.w.oneway !== !!b.w.oneway && list.length > 2 || (a.w.oneway && b.w.oneway && a.start === b.start)) continue;
      if ((a.w.cls === 'service') !== (b.w.cls === 'service') || !!a.w.roundabout !== !!b.w.roundabout) continue;
      const t = (Math.abs(turnOf(out(a) + Math.PI, out(b))) * 180) / Math.PI;
      if (list.length > 2 && t > NET.bend) continue;
      if (!!a.w.oneway !== !!b.w.oneway) continue;
      opts.push({ a, b, cost: t + (a.w.cls === b.w.cls ? 0 : 15) + (a.w.name === b.w.name ? 0 : 6) });
    }
    opts.sort((x, y) => x.cost - y.cost);
    const taken = new Set<unknown>();
    for (const { a, b } of opts) if (!taken.has(a) && !taken.has(b)) { taken.add(a); taken.add(b); joined.set(nameOf(a), b); joined.set(nameOf(b), a); }
  }
  interface Chain { pts: P[]; parts: { way: W; l: number }[]; nodes: number[]; loop: boolean; cls: Way['cls']; oneway: boolean; name?: string }
  const chains: Chain[] = [];
  const seen = new Set<W>();
  for (const w of ways) {
    if (seen.has(w)) continue;
    // Back to the first piece.
    let [cur, start] = [w, true] as [W, boolean];
    const guard = new Set<W>([w]);
    let loop = false;
    for (;;) { const p = joined.get(nameOf({ w: cur, start })); if (!p) break; if (guard.has(p.w)) { loop = p.w === w; break; } guard.add(p.w); [cur, start] = [p.w, !p.start]; }
    if (loop) [cur, start] = [w, true];
    const pts: P[] = [(start ? cur.points : [...cur.points].reverse())[0]];
    const parts: Chain['parts'] = [];
    const nodes = [0];
    let flip = false;
    for (;;) {
      seen.add(cur);
      const p = start ? cur.points : [...cur.points].reverse();
      if (cur.oneway && !start) flip = true;
      pts.push(...p.slice(1)); nodes.push(pts.length - 1); parts.push({ way: cur, l: long(cur.points) });
      const n = joined.get(nameOf({ w: cur, start: !start }));
      if (!n || seen.has(n.w)) break;
      [cur, start] = [n.w, n.start];
    }
    if (flip) { pts.reverse(); parts.reverse(); const m = pts.length - 1; nodes.forEach((v, i) => (nodes[i] = m - v)); nodes.reverse(); }
    const by = new Map<string, number>();
    for (const q of parts) by.set(q.way.cls, (by.get(q.way.cls) ?? 0) + q.l);
    chains.push({ pts, parts, nodes, loop: loop && key(pts[0]) === key(pts[pts.length - 1]), cls: [...by].sort((a, b) => b[1] - a[1])[0][0] as Way['cls'], oneway: !!parts[0].way.oneway, name: parts.map((q) => q.way.name).find(Boolean) });
  }
  log(`pieces ${ways.length} -> streets ${chains.length}`);

  // How wide along it: short changes go, the rest stay.
  const profile = (c: Chain): { l0: number; l1: number; w: number; lanes: number; turns?: string; way: string }[] => {
    let s = 0;
    const list = c.parts.map(({ way, l }) => { const lanes = lanesOf(way); const e = { l0: s, l1: s + l, w: way.cls === 'service' ? (way.oneway ? 4.6 : 6) : Math.max(way.cls === 'minor' ? (way.oneway ? SMALL.oneway : SMALL.both) : 0, way.lanes ? way.lanes * LANE + 0.7 : way.oneway ? lanes * LANE + 0.7 : SMALL.both), lanes: way.cls === 'minor' && !way.oneway ? Math.max(2, lanes) : lanes, turns: way.turns, way: way.id }; s += l; return e; });
    for (;;) {
      const runs: { a: number; b: number }[] = [];
      list.forEach((e, i) => { const r = runs[runs.length - 1]; if (r && Math.abs(list[r.a].w - e.w) < 0.3) r.b = i; else runs.push({ a: i, b: i }); });
      if (runs.length < 2) break;
      const L = runs.map((r) => list[r.b].l1 - list[r.a].l0);
      let k = -1;
      const forked = (i: number) => (i === 0 && forks.has(key(c.pts[0]))) || (i === runs.length - 1 && forks.has(key(c.pts[c.pts.length - 1])));
      L.forEach((l, i) => { if (l < (forked(i) ? 70 : 38) && (k < 0 || l < L[k])) k = i; });
      if (k < 0) break;
      const n = k === 0 ? 1 : k === runs.length - 1 ? k - 1 : L[k - 1] >= L[k + 1] ? k - 1 : k + 1;
      for (let i = runs[k].a; i <= runs[k].b; i++) { list[i].w = list[runs[n].a].w; list[i].lanes = list[runs[n].a].lanes; }
    }
    return list;
  };
  const profs = chains.map(profile);

  const lean = chains.map((_, ci) => { const by = new Map<number, number>(); for (const e of profs[ci]) by.set(e.w, (by.get(e.w) ?? 0) + e.l1 - e.l0); return [...by].sort((a, b) => b[1] - a[1])[0][0]; });

  // Both sides of an avenue: far enough apart for a middle strip.
  const cell = 40;
  const grid = new Map<string, { p: P; h: number; c: number; l: number }[]>();
  const samples = chains.map((c, ci) => {
    const ln = new Line(c.pts);
    const n = Math.max(1, Math.round(ln.long / 8));
    return Array.from({ length: n + 1 }, (_, i) => { const l = (ln.long * i) / n; const e = { p: ln.point(l), h: ln.heading(l), c: ci, l }; if (c.oneway && c.cls !== 'service' && !c.loop) { const k = `${Math.floor(e.p[0] / cell)},${Math.floor(e.p[1] / cell)}`; grid.set(k, [...(grid.get(k) ?? []), e]); } return e; });
  });
  let paired = 0;
  const isPaired: boolean[] = [];
  const shifts = chains.map((c, ci) => {
    if (!c.oneway || c.cls === 'service' || c.loop) return samples[ci].map(() => 0);
    const raw = samples[ci].map((e) => {
      let best: number | null = null;
      const [x, y] = [Math.floor(e.p[0] / cell), Math.floor(e.p[1] / cell)];
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const o of grid.get(`${x + i},${y + j}`) ?? []) {
        if (o.c === ci || Math.cos(o.h - e.h) > -0.94) continue;
        const [dx, dy] = [o.p[0] - e.p[0], o.p[1] - e.p[1]];
        const left = -Math.sin(e.h) * dx + Math.cos(e.h) * dy;
        if (Math.abs(Math.cos(e.h) * dx + Math.sin(e.h) * dy) > 6 || left < 2 || left > NET.pair) continue;
        // Its own share: the strip's middle stays where the map has it, so the strip runs straight past turning lanes.
        const need = lean[ci] + NET.median - left;
        if (best === null || need > best) best = need;
      }
      return best;
    });
    const hits = raw.filter((v) => v !== null).length;
    paired += hits;
    isPaired[ci] = hits > raw.length * 0.4;
    // Where there's no other side (over a crossing), as before and after it.
    const full = raw.map((v, i) => { if (v !== null) return Math.max(0, v / 2); for (let k = 1; k < 7; k++) { const q = raw[i - k] ?? raw[i + k]; if (q !== null && q !== undefined) return Math.max(0, q / 2); } return 0; });
    return full.map((_, i) => { let [a, n] = [0, 0]; for (let k = -4; k <= 4; k++) if (full[i + k] !== undefined) { a += full[i + k]; n++; } return a / n; });
  });
  log(`avenue samples with an other side ${paired}`);

  // Lines, the biggest roads first; the rest attach to them.
  const nodeAt = new Map<string, P>([...pins.keys()].map((k) => [k, k.split(',').map(Number) as P]));
  const order = chains.map((_, i) => i).sort((a, b) => RANK[chains[b].cls] - RANK[chains[a].cls] || Number(chains[b].loop) - Number(chains[a].loop) || long(chains[b].pts) - long(chains[a].pts));
  const lines: Line[] = [];
  const stationsOf: { key: string; s: number }[][] = [];
  const chainOf = new Map<W, number>();
  chains.forEach((c, i) => c.parts.forEach((q) => chainOf.set(q.way, i)));
  // Side by side at a fork: where each arm's middle lies, to the left of the stem's.
  const forkEnd = new Map<string, { o: number; h: number; stem: number; rank: number }>();
  for (const [k, f] of forks) {
    const sc = chainOf.get(f.stem.w)!;
    const h = out(f.stem) + Math.PI; // away from the stem
    const ws = f.stem.start ? profs[sc][0].w : profs[sc][profs[sc].length - 1].w;
    const arms = f.arms.map((a) => ({ a, t: turnOf(h, out(a)), c: chainOf.get(a.w)!, w: a.start ? profs[chainOf.get(a.w)!][0].w : profs[chainOf.get(a.w)!][profs[chainOf.get(a.w)!].length - 1].w })).sort((x, y) => y.t - x.t);
    const total = Math.max(ws, 0);
    // An avenue's side lies beside its line, not on it: how far its middle is to the left of that, looking away from the stem.
    const middle = (c: number, w: number, along: boolean) => (isPaired[c] ? ((lean[c] - w) / 2) * (along ? 1 : -1) : 0);
    const own = middle(sc, ws, !f.stem.start);
    arms.forEach((m, i) => {
      const f0 = arms.length === 1 ? 0.5 : i / (arms.length - 1);
      const o = own + total / 2 - m.w / 2 - f0 * (total - m.w) - middle(m.c, m.w, m.a.start);
      forkEnd.set(`${m.c}|${m.a.start ? 0 : 1}|${k}`, { o, h, stem: sc, rank: Math.abs(m.t) });
    });
  }
  for (const ci of order) {
    const c = chains[ci];
    const ln = new Line(c.pts);
    const sh = samples[ci];
    const shift = (l: number) => { const t = (l / ln.long) * (sh.length - 1); const i = Math.min(sh.length - 2, Math.floor(t)); return i < 0 ? 0 : shifts[ci][i] + (shifts[ci][i + 1] - shifts[ci][i]) * (t - i); };
    const moved = shifts[ci].some((v) => v > 0.05);
    const nodeSet = new Map(c.nodes.map((i) => [i, key(c.pts[i])]));
    let pts: P[] = [];
    let marks: number[] = [];
    c.pts.forEach((p, i) => {
      if (i > 0 && moved) { const n = Math.floor((ln.at[i] - ln.at[i - 1]) / 15); for (let q = 1; q <= n; q++) { const l = ln.at[i - 1] + ((ln.at[i] - ln.at[i - 1]) * q) / (n + 1); pts.push(ln.point(l, -shift(l))); } }
      const k = nodeSet.get(i);
      const fixed = k && nodeAt.get(k);
      if ((i === 0 || i === c.pts.length - 1) && fixed) pts.push(fixed);
      else pts.push(moved ? ln.point(ln.at[i], -shift(ln.at[i])) : p);
      if (k) marks.push(pts.length - 1);
    });
    const nodeKeys = c.nodes.map((i) => key(c.pts[i]));
    // Forks: come in beside the stem, in line with it.
    for (const end of [0, 1]) {
      const k = nodeKeys[end ? nodeKeys.length - 1 : 0];
      const f = forkEnd.get(`${ci}|${end}|${k}`);
      if (!f) continue;
      const node = nodeAt.get(k) ?? (end ? pts[pts.length - 1] : pts[0]);
      const stem = lines[f.stem];
      const h = stem ? stem.heading(stem.find(node).s) : f.h;
      const hh = Math.abs(turnOf(h, f.h)) < Math.PI / 2 ? h : h + Math.PI;
      const tip: P = [node[0] - Math.sin(hh) * f.o, node[1] + Math.cos(hh) * f.o];
      if (end) pts.reverse();
      // Where its own way crosses the line beside the stem.
      let l = 0; let i = 1; while (i < pts.length - 1 && l + dist(pts[i - 1], pts[i]) < Math.min(48, long(pts) * 0.4)) { l += dist(pts[i - 1], pts[i]); i++; }
      const [a, b] = [pts[i], pts[Math.min(pts.length - 1, i + 1)]];
      const g = i < pts.length - 1 ? headingOf(b, a) : headingOf(pts[i], tip);
      const den = Math.sin(hh - g);
      let elbow: P | null = null;
      if (Math.abs(den) > 0.02) { const t = ((tip[0] - a[0]) * Math.sin(hh) - (tip[1] - a[1]) * Math.cos(hh)) / Math.sin(hh - g); const q: P = [a[0] + Math.cos(g) * t, a[1] + Math.sin(g) * t]; const u = (q[0] - tip[0]) * Math.cos(hh) + (q[1] - tip[1]) * Math.sin(hh); if (u > 8 && u < 110) elbow = q; }
      const u = elbow ? null : Math.min(24, dist(tip, a) * 0.35);
      if (!elbow) elbow = [tip[0] + Math.cos(hh) * u!, tip[1] + Math.sin(hh) * u!];
      const far = (elbow[0] - tip[0]) * Math.cos(hh) + (elbow[1] - tip[1]) * Math.sin(hh);
      // Only near the fork: further on the street goes where it goes.
      let gone = 0;
      const rest = pts.slice(i).filter((q, n, arr) => { if (n) gone += dist(arr[n - 1], q); return n === arr.length - 1 || gone > far + 10 || (q[0] - tip[0]) * Math.cos(hh) + (q[1] - tip[1]) * Math.sin(hh) > far + 1; });
      pts = [tip, elbow, ...rest];
      if (end) pts.reverse();
      marks = [];
    }
    const loopy = c.loop;
    let line: Line;
    if (loopy) {
      // A circle, if it nearly is one.
      let [sx, sy] = [0, 0]; const q = pts.slice(0, -1); const dense = new Line(pts); const m = 72; for (let i = 0; i < m; i++) { const e = dense.point((dense.long * i) / m); sx += e[0] / m; sy += e[1] / m; }
      const r = q.reduce((s, e) => s + dist(e, [sx, sy]), 0) / q.length;
      const off = Math.max(...q.map((e) => Math.abs(dist(e, [sx, sy]) - r)));
      if (off < Math.max(2.5, r * 0.09)) { const h0 = Math.atan2(pts[0][1] - sy, pts[0][0] - sx); const area = q.reduce((s, e, i) => { const n = q[(i + 1) % q.length]; return s + e[0] * n[1] - n[0] * e[1]; }, 0); const N = 90; line = new Line(Array.from({ length: N + 1 }, (_, i) => { const g = h0 + (Math.sign(area) * 2 * Math.PI * i) / N; return [sx + Math.cos(g) * r, sy + Math.sin(g) * r] as P; })); }
      else line = new Line(rounded([lerp(pts[0], pts[1], 0.5), ...pts.slice(1, -1), pts[0], lerp(pts[0], pts[1], 0.5)], 300));
    } else line = new Line(rounded(simplify(pts, c.cls === 'service' ? 0.5 : moved ? 0.3 : NET.tol), c.cls === 'service' ? 40 : 400));
    lines[ci] = line;
    stationsOf[ci] = nodeKeys.map((k, i) => {
      const raw = c.pts[c.nodes[i]];
      const guess = nodeAt.get(k) ?? ln.point(ln.at[c.nodes[i]], -shift(ln.at[c.nodes[i]]));
      const f = i === 0 && !loopy ? 0 : i === nodeKeys.length - 1 && !loopy ? line.long : line.find(guess, loopy ? undefined : (ln.at[c.nodes[i]] / (ln.long || 1)) * line.long).s;
      if (!nodeAt.has(k)) nodeAt.set(k, forkEnd.has(`${ci}|${i === 0 ? 0 : 1}|${k}`) ? (moved ? guess : raw) : line.point(f));
      return { key: k, s: f };
    });
  }
  const result: Street[] = chains.map((c, ci) => {
    const line = lines[ci];
    const total = long(c.pts);
    // The pieces' own lengths, on the new line: from node to node.
    const st = stationsOf[ci];
    const parts: Part[] = profs[ci].map((e, i) => ({ from: Math.min(st[i]?.s ?? (e.l0 / total) * line.long, line.long), to: Math.min(st[i + 1]?.s ?? line.long, line.long), w: e.w, lanes: e.lanes, turns: e.turns, way: e.way }));
    // Heights, carried over from node to node.
    let z: Street['z'];
    if (c.parts.some((q) => q.way.z?.some((h) => Math.abs(h) > 0.05))) {
      z = [];
      const at = new Line(c.pts).at;
      let i = 0;
      for (let k = 0; k < c.parts.length; k++) {
        const { way } = c.parts[k];
        const n = way.points.length;
        const flip = key(way.points[0]) !== key(c.pts[c.nodes[k]]);
        for (let q = 0; q < n; q++) { const h = way.z ? way.z[flip ? n - 1 - q : q] : 0; const [l0, l1] = [at[c.nodes[k]], at[c.nodes[k + 1]]]; const l = at[c.nodes[k] + q]; const [s0, s1] = [st[k].s, st[k + 1].s]; z.push({ s: s0 + ((l - l0) / (l1 - l0 || 1)) * (s1 - s0), z: h }); }
        i += n;
      }
      void i;
    }
    const raised = z ? offGround(z, line.long) : [];
    const tips: Street['tips'] = [pins.get(st[0].key) ?? null, pins.get(st[st.length - 1].key) ?? null];
    return { id: ci, cls: c.cls, oneway: c.oneway, line, parts, name: c.name, loop: c.loop, raised, ...(c.cls === 'minor' && Math.max(...parts.map((q) => q.w)) <= SMALL.both + 0.1 && c.parts.reduce((s, q) => s + (q.way.highway === 'residential' || q.way.highway === 'living_street' || q.way.oneway && !q.way.lanes ? q.l : 0), 0) > total / 2 && { small: true }), ...(z && { z }), ...((tips[0] || tips[1]) && { tips }), ...(isPaired[ci] && { lean: lean[ci] }), ends: [st[0].key, st[st.length - 1].key], nodes: st };
  });
  for (const [k, p] of spread(result, (k) => pins.has(k), log, stays)) nodeAt.set(k, p);
  center(result, (k) => works.has(k));
  shoulders(result);
  return { streets: result, nodeAt, forks: [...forks.keys()] };
}

/** Room beside the lanes up on ramps and flyovers, as far as the streets beside them leave any. */
function shoulders(all: Street[]) {
  const boxes = all.map((st) => st.line.p.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]));
  const found = all.map((st) => {
    if (!st.raised.length || !st.oneway || !st.z?.some((e) => e.z > 1)) return null;
    const step = 2;
    const n = Math.ceil(st.line.long / step);
    const at = (i: number) => (i / n) * st.line.long;
    const room = Array.from({ length: n + 1 }, (_, i) => {
      const s = at(i);
      const z = heightIn(st.z, s);
      const t = Math.max(0, Math.min(1, (z - SHOULDER.from) / (SHOULDER.full - SHOULDER.from)));
      const part = st.parts.find((e) => s <= e.to) ?? st.parts[st.parts.length - 1];
      let most = (part.lanes > 1 ? SHOULDER.more : SHOULDER.one) * t;
      if (most <= 0) return 0;
      for (const e of [leftEdge(st, s), rightEdge(st, s)]) {
        const p = st.line.point(s, e);
        all.forEach((on, k) => {
          const b = boxes[k];
          if (on === st || p[0] < b[0] - 14 || p[0] > b[2] + 14 || p[1] < b[1] - 14 || p[1] > b[3] + 14) return;
          const f = on.line.find(p);
          const other = heightIn(on.z, f.s);
          // Far under it or over it there's nothing in the way.
          if (Math.abs(other - z) > 3) return;
          const gap = Math.max(f.o - leftEdge(on, f.s), rightEdge(on, f.s) - f.o, f.s < 0.05 || f.s > on.line.long - 0.05 ? f.d : -Infinity);
          // Where it runs on into the other one, or joins it, they're one road.
          if (gap < -0.5 && Math.abs(other - z) < 0.3) return;
          most = Math.min(most, other > SHOULDER.from ? (gap - SHOULDER.both) / 2 : gap - SHOULDER.clear);
        });
      }
      return Math.max(0, most);
    });
    const slow = SHOULDER.ease * (st.line.long / n);
    for (let i = 1; i <= n; i++) room[i] = Math.min(room[i], room[i - 1] + slow);
    for (let i = n - 1; i >= 0; i--) room[i] = Math.min(room[i], room[i + 1] + slow);
    return Math.max(...room) > 0.05 ? room.map((m, i) => ({ s: at(i), m })) : null;
  });
  found.forEach((room, i) => { if (room) all[i].room = room; });
}
/** That room at a station (m, each side). */
export function roomAt(st: Street, s: number): number {
  if (!st.room) return 0;
  const r = st.room;
  const x = Math.max(0, Math.min(r.length - 1.0001, (s / st.line.long) * (r.length - 1)));
  const i = Math.floor(x);
  return r[i].m + (r[i + 1].m - r[i].m) * (x - i);
}

/** Where it leaves the ground, as stretches. */
function offGround(z: { s: number; z: number }[], long: number): [number, number][] {
  const out: [number, number][] = [];
  let from: number | null = null;
  for (let s = 0; ; s = Math.min(long, s + 1)) { const up = Math.abs(heightIn(z, s)) > 0.06; if (up && from === null) from = s; if (!up && from !== null) { out.push([from, s]); from = null; } if (s >= long) break; }
  if (from !== null) out.push([from, long]);
  return out;
}
export function heightIn(z: { s: number; z: number }[] | undefined, s: number): number {
  if (!z?.length) return 0;
  let i = z.findIndex((e) => e.s >= s); if (i < 0) i = z.length - 1; if (i === 0) return z[0].z;
  const [a, b] = [z[i - 1], z[i]];
  return a.z + (b.z - a.z) * Math.max(0, Math.min(1, (s - a.s) / (b.s - a.s || 1)));
}

/** The width at a station, going over from one part to the next in a taper before it. */
export function widthAt(st: Street, s: number): number {
  const w = plainWidth(st, s);
  if (!st.tips) return w;
  const [a, b] = st.tips;
  const R = Math.min(30, st.line.long * 0.45);
  if (a && s < R) { const t = 1 - s / R; return w + (a - w) * (t * t * (3 - 2 * t)); }
  if (b && st.line.long - s < R) { const t = 1 - (st.line.long - s) / R; return w + (b - w) * (t * t * (3 - 2 * t)); }
  return w;
}
function plainWidth(st: Street, s: number): number {
  const p = st.parts;
  let i = p.findIndex((e) => s <= e.to); if (i < 0) i = p.length - 1;
  const w = p[i].w;
  const TAPER = 26;
  // Towards every wider part near it, not only the next: a short one between them is no reason for a step.
  return p.reduce((most, q) => {
    // Nothing between them where they overlap: a very short part can end before it begins.
    const d = Math.max(0, q.from > s ? q.from - s : s - q.to);
    if (q.w <= w + 0.2 || d >= TAPER) return most;
    const t = 1 - d / TAPER;
    return Math.max(most, w + (q.w - w) * (t * t * (3 - 2 * t)));
  }, w);
}

/** Its edges, in meters to the left of its line. */
export const leftEdge = (st: Street, s: number) => (st.lean ? st.lean / 2 : widthAt(st, s) / 2) + roomAt(st, s);
export const rightEdge = (st: Street, s: number) => (st.lean ? st.lean / 2 - widthAt(st, s) : -widthAt(st, s) / 2) - roomAt(st, s);
