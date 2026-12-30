/**
 * What's painted, measured along the same lines the asphalt is made from: meters along a street (`s`) and to its left (`o`).
 * First where a junction interrupts each street, then the lines, crossings and arrows in between, so nothing is cut off:
 * a line's dashes are shared out over its whole length.
 */
import { turnOf, withoutCrumbs, type P } from '../../src/geometry/line';
import { heightIn, leftEdge, RANK, rightEdge, roomAt, type Part, type Street } from './network';
import { gores, outside } from './gores';
import { area, band, cutLines, grounded, grow, Inside, lean, stroke, union, type Rings, type surface } from './surface';

export const MARK = { period: 9, solid: 22, zebra: 3.6, off: 0.9, gap: 1.3, stop: 0.5, edge: 0.32, least: 7 };
/** Where a junction interrupts a street: from `a` to `b`. `pass`: the street has the right of way, its lines run on. */
export interface Stop { a: number; b: number; lit: boolean; at: string[]; pass: boolean; walkA: boolean; walkB: boolean }
/** A line along a street: `n` dashes, or 0 for one without gaps. */
export interface Run { st: number; o: number; a: number; b: number; n: number; yellow: boolean }
export interface Bar { st: number; s: number; lo: number; hi: number }
export interface Arrow { st: number; s: number; o: number; ways: number }
export interface Walk { st: number; s: number }
export const TURN = { left: 1, ahead: 2, right: 4 } as const;

/** Where a street is up on one side, from where its ramp first covers the line along the curb there; not out into a junction. */
const upFrom = (st: Street, edge: typeof leftEdge, main: Inside): [number, number][] => st.raised.map(([a, b]) => {
  const out = edge === leftEdge ? 1 : -1;
  const up = (s: number) => Math.abs(heightIn(st.z, s)) > 0.004 && !main.has(st.line.point(s, edge(st, s) + out * 0.5));
  let [c, d] = [a, b];
  while (c > 0.3 && a - c < 15 && up(c - 0.25)) c -= 0.25;
  while (d < st.line.long - 0.3 && d - b < 15 && up(d + 0.25)) d += 0.25;
  return [c, d];
});

export function markings(list: Street[], sf: ReturnType<typeof surface>, signals: P[], walks: [P, P][]) {
  const runs: Run[] = [];
  const bars: Bar[] = [];
  const arrows: Arrow[] = [];
  const zebras: Walk[] = [];
  const [main, all] = [new Inside(sf.main), new Inside(sf.all)];
  const streets = list.filter((s) => s.cls !== 'service');
  const width = (st: Street, s: number) => leftEdge(st, s) - rightEdge(st, s);
  const at = new Map<string, { st: Street; s: number }[]>();
  for (const st of list) for (const n of st.nodes) { const l = at.get(n.key) ?? []; if (!l.some((e) => e.st === st)) at.set(n.key, [...l, { st, s: n.s }]); }
  const forks = new Set<string>();
  /** Per street, where junctions with other streets interrupt it; and per node where it's clear of everything that meets it there. */
  const stops = new Map<number, Stop[]>();
  const clear = new Map<string, [number, number]>();
  const up = (st: Street, s: number) => st.raised.some(([a, b]) => s > a - 0.5 && s < b + 0.5);

  for (const st of list) {
    const long = st.line.long;
    const found: Stop[] = [];
    for (const n of st.nodes) {
      const others = at.get(n.key)!.filter((e) => e.st !== st);
      if (!others.length) continue;
      // A fork isn't a junction: the lanes go on.
      const flat = others.every((o) => { const t = Math.abs(turnOf(st.line.heading(n.s), o.st.line.heading(o.s))); return Math.min(t, Math.PI - t) < 0.42; });
      if (flat && st.cls !== 'service' && others.every((o) => o.st.cls !== 'service')) { forks.add(n.key); continue; }
      const span = (inside: Inside, list: typeof others): [number, number] => {
        const open = (s: number) => inside.has(st.line.point(s, leftEdge(st, s) + 0.45)) || inside.has(st.line.point(s, rightEdge(st, s) - 0.45));
        const reach = Math.max(...list.map((o) => width(o.st, o.s))) / 2 + (st.cls === 'service' ? 1 : 2);
        const run = (dir: 1 | -1) => { let [s, last] = [n.s, n.s + dir * (reach - 1.5)]; for (; s >= 0 && s <= long && Math.abs(s - n.s) < 60; s += dir * 0.25) { if (open(s)) last = s; else if (Math.abs(s - n.s) > reach && Math.abs(s - last) > 2.5) break; } return last + dir * 0.25; };
        return [Math.max(0, run(-1)), Math.min(long, run(1))];
      };
      if (up(st, n.s)) { const r = Math.max(...others.map((o) => width(o.st, o.s))) / 2 + 1; clear.set(`${st.id}|${n.key}`, [Math.max(0, n.s - r), Math.min(long, n.s + r)]); continue; }
      const real = others.filter((o) => o.st.cls !== 'service');
      if (st.cls === 'service' || !real.length) { clear.set(`${st.id}|${n.key}`, span(all, others)); continue; }
      const [a, b] = span(main, real);
      clear.set(`${st.id}|${n.key}`, [a, b]);
      const q = st.line.point(n.s);
      const lit = signals.some((g) => Math.hypot(g[0] - q[0], g[1] - q[1]) < 32);
      const weigh = (o: { st: Street; s: number }) => RANK[o.st.cls] * 10 + Math.min(9, Math.round(width(o.st, o.s) / 4));
      const top = Math.max(...real.map(weigh));
      const mine = weigh({ st, s: n.s });
      const ends = n.s < 1 || n.s > long - 1;
      const allEnd = real.every((o) => o.s < 1 || o.s > o.st.line.long - 1);
      const pass = !!st.loop || (!lit && !ends && (mine > top + 1 || (allEnd && mine >= top - 1)));
      found.push({ a, b, lit, at: [n.key], pass, walkA: false, walkB: false });
    }
    found.sort((x, y) => x.a - y.a);
    const merged: Stop[] = [];
    for (const f of found) { const l = merged[merged.length - 1]; if (l && f.a - l.b < 12 && l.pass === f.pass) { l.b = Math.max(l.b, f.b); l.lit ||= f.lit; l.at.push(...f.at); } else merged.push({ ...f }); }
    // A crossing on the map near an end of it, or lights: a zebra there.
    const near = (s: number, dir: number) => walks.some(([p, q]) => {
      const e = st.line.point(s);
      if (Math.hypot(p[0] - e[0], p[1] - e[1]) > 45) return false;
      const [a, b] = [st.line.find(p), st.line.find(q)];
      if (a.o * b.o > 0 || a.d > 25 || b.d > 25) return false;
      const m = (a.s + b.s) / 2;
      return (m - s) * dir > -9 && (m - s) * dir < 16;
    });
    for (const m of merged) { if (m.pass) continue; m.walkA = m.a > 6 && (m.lit || near(m.a, -1)); m.walkB = m.b < long - 6 && (m.lit || near(m.b, 1)); }
    // Two crossings one right behind the other on a short bit of street: the one cars wait at stays.
    const real2 = merged.filter((m) => !m.pass);
    real2.forEach((m, i) => { const next = real2[i + 1]; if (next && m.walkB && next.walkA && next.a - m.b < 2 * (MARK.off + MARK.zebra + MARK.gap) + 8) m.walkB = false; });
    stops.set(st.id, merged);
  }

  // Where two streets run over the same asphalt (a merge, a fork's arms) the bigger one's lines are the road's.
  const boxes4 = streets.map((q) => q.line.p.reduce((b, [x, y]) => [Math.min(b[0], x - 12), Math.min(b[1], y - 12), Math.max(b[2], x + 12), Math.max(b[3], y + 12)], [Infinity, Infinity, -Infinity, -Infinity]));
  const over = new Map(streets.map((st, i) => [st.id, streets.filter((q, j) => j !== i && boxes4[i][0] < boxes4[j][2] && boxes4[i][2] > boxes4[j][0] && boxes4[i][1] < boxes4[j][3] && boxes4[i][3] > boxes4[j][1] && (RANK[q.cls] > RANK[st.cls] || (RANK[q.cls] === RANK[st.cls] && (q.line.long > st.line.long || (q.line.long === st.line.long && q.id < st.id)))))]));
  const boxOf = new Map(streets.map((q, i) => [q.id, boxes4[i]]));
  const onOther = (st: Street, p: P) => over.get(st.id)!.some((q) => { const b = boxOf.get(q.id)!; if (p[0] < b[0] || p[0] > b[2] || p[1] < b[1] || p[1] > b[3]) return false; const f = q.line.find(p); return f.s > 0.01 && f.s < q.line.long - 0.01 && !up(q, f.s) && f.o < leftEdge(q, f.s) + 0.9 && f.o > rightEdge(q, f.s) - 0.9; });
  /** The stretches of a lane line that are its street's own asphalt, with room beside it for a car. */
  const freeOf = (st: Street, o: number, a: number, b: number): [number, number][] => {
    const good = (s: number) => up(st, s) || (o < leftEdge(st, s) - 1.2 && o > rightEdge(st, s) + 1.2 && main.has(st.line.point(s, o + 2.4)) && main.has(st.line.point(s, o - 2.4)) && !onOther(st, st.line.point(s, o)));
    const out: [number, number][] = [];
    let from: number | null = null;
    const n = Math.ceil((b - a) / 0.75);
    for (let i = 0; i <= n; i++) { const s = a + ((b - a) * i) / n; const yes = good(s); if (yes && from === null) from = s; if (from !== null && (!yes || i === n)) { const to = yes ? s : a + ((b - a) * (i - 1)) / n; if (to - from >= 7) out.push([from, to]); from = null; } }
    return out;
  };
  const past = MARK.off + MARK.zebra + MARK.gap;
  const lineAt = (m: Stop, side: 'A' | 'B') => (side === 'A' ? m.a - (m.walkA ? past : MARK.off) : m.b + (m.walkB ? past : MARK.off));

  for (const st of streets) {
    const long = st.line.long;
    const js = stops.get(st.id)!.filter((m) => !m.pass);
    // The free stretches between junctions.
    const free: { a: number; b: number; stopB: boolean; stopA: boolean }[] = [];
    let from = 0; let openA = false;
    for (const m of js) { const to = lineAt(m, 'A'); if (to - from > 4) free.push({ a: from, b: to, stopA: openA, stopB: true }); from = lineAt(m, 'B'); openA = true; }
    if (long - from > 4) free.push({ a: from, b: long, stopA: openA, stopB: false });

    // Crossings and the lines to wait at.
    for (const m of js) for (const side of ['A', 'B'] as const) {
      const walk = side === 'A' ? m.walkA : m.walkB;
      const dir = side === 'A' ? -1 : 1;
      const e = side === 'A' ? m.a : m.b;
      if (side === 'A' ? m.a < 5 : m.b > long - 5) continue;
      const [L, R] = [leftEdge(st, e), rightEdge(st, e)];
      if (walk) zebras.push({ st: st.id, s: e + dir * (MARK.off + MARK.zebra / 2) });
      // Who comes to it: on a one-way street from one side only, else the right-hand half.
      if ((st.oneway && side === 'B') || st.loop) continue;
      if (!m.lit && L - R < MARK.least) continue;
      const [l, r] = [L - MARK.edge, R + MARK.edge];
      const [lo, hi] = st.oneway ? [r, l] : side === 'A' ? [r, (l + r) / 2 - 0.12] : [(l + r) / 2 + 0.12, l];
      const s = lineAt(m, side) - (dir * MARK.stop) / 2;
      // As far as the asphalt goes there: wider or narrower than the street where a corner or a taper starts.
      const reach = (o: number, out: 1 | -1) => { let q = o; while (Math.abs(q - o) < 3 && !main.has(st.line.point(s, q + out * 0.2))) q -= out * 0.1; if (q === o) while (Math.abs(q - o) < 1.6 && main.has(st.line.point(s, q + out * (MARK.edge + 0.1)))) q += out * 0.1; return q; };
      const [x, y] = [st.oneway || side === 'A' ? reach(lo, -1) : lo, st.oneway || side === 'B' ? reach(hi, 1) : hi];
      if (y - x > 1.6) bars.push({ st: st.id, s, lo: x, hi: y });
    }

    // Lane lines: where the number of lanes stays the same it's one line.
    const partAt = (s: number): Part => st.parts.find((e) => s <= e.to) ?? st.parts[st.parts.length - 1];
    for (const run of free) {
      const cuts = [run.a, ...st.parts.map((e) => e.to).filter((s) => s > run.a + 1 && s < run.b - 1), run.b];
      const lines = new Map<string, [number, number][]>();
      for (let i = 1; i < cuts.length; i++) {
        const { w, lanes } = partAt((cuts[i - 1] + cuts[i]) / 2);
        if (w < MARK.least) continue;
        const add = (k: string) => { const l = lines.get(k) ?? []; const z = l[l.length - 1]; if (z && Math.abs(z[1] - cuts[i - 1]) < 0.1) z[1] = cuts[i]; else l.push([cuts[i - 1], cuts[i]]); lines.set(k, l); };
        const lw = (w - 0.7) / lanes;
        if (st.oneway) for (let k = 1; k < lanes; k++) add(`w|${((st.lean ?? w) / 2 - 0.35 - k * lw).toFixed(2)}`);
        else { const half = Math.max(1, Math.floor(lanes / 2)); add('y|0'); for (let k = 1; k < half; k++) { const o = (k * (w / 2 - 0.35)) / half; add(`l|${o.toFixed(2)}`); add(`r|${(-o).toFixed(2)}`); } }
      }
      for (const [key, spans] of lines) {
        const kind = key.slice(0, 1); const o = Number(key.slice(2));
        for (const [from, to] of spans) for (const [a, b] of freeOf(st, o, from, to)) {
          const [endA, endB] = [Math.abs(a - run.a) < 0.1 && run.stopA, Math.abs(b - run.b) < 0.1 && run.stopB];
          // Up to a line to wait at there are no gaps in it.
          const solidB = endB && (st.oneway || kind !== 'l') ? Math.min(MARK.solid, (b - a) * 0.4) : 0;
          const solidA = endA && !st.oneway && kind !== 'r' ? Math.min(MARK.solid, (b - a) * 0.4) : 0;
          const yellow = kind === 'y';
          // Too little left for a whole dash and its gaps: all of it without a gap.
          if ((solidA || solidB) && b - a - solidA - solidB < 8) { runs.push({ st: st.id, o, a, b, n: 0, yellow }); continue; }
          if (solidA) runs.push({ st: st.id, o, a, b: a + solidA, n: 0, yellow });
          if (solidB) runs.push({ st: st.id, o, a: b - solidB, b, n: 0, yellow });
          runs.push({ st: st.id, o, a: a + solidA, b: b - solidB, n: Math.max(1, Math.round((b - a - solidA - solidB) / 8.4)), yellow });
        }
      }
      // Arrows, only where the map says which lane goes where.
      const part = partAt(run.b - 1);
      const turns = part.turns?.split('|');
      if (run.stopB && st.oneway && turns?.length === part.lanes) for (const back of run.b - run.a > 60 ? [9, 33] : run.b - run.a > 26 ? [9] : []) {
        const lw = (part.w - 0.7) / part.lanes;
        turns.forEach((t, k) => { const ways = (/left/.test(t) ? TURN.left : 0) + (/through/.test(t) ? TURN.ahead : 0) + (/right/.test(t) ? TURN.right : 0); if (ways) arrows.push({ st: st.id, s: run.b - back, o: leftEdge(st, run.b - back) - 0.35 - (k + 0.5) * lw, ways }); });
      }
    }
    // Up on a bridge there's no curb: its edge lines run with it.
    if (st.cls !== 'service') for (const side of [leftEdge, rightEdge]) for (const [a, b] of upFrom(st, side, main)) if (b - a > 4) { const m = (a + b) / 2; const o = side(st, m) - (side === leftEdge ? 1 : -1) * roomAt(st, m); runs.push({ st: st.id, o: o - (side === leftEdge ? 1 : -1) * MARK.edge, a, b, n: 0, yellow: false }); }
  }

  // Edge lines: along the asphalt's own outline, a hand in from the curb. Not on alleys, over a crossing, into a stop line or across a driveway.
  const wide = union(streets.filter((s) => width(s, 0) >= MARK.least).flatMap((s) => [...sf.bands.get(s.id)!, ...s.raised.flatMap(([a, b]) => band(s, a, b))]));
  const no: Rings = [];
  // Lanes that come in or leave beside a street's own: their dashes go on till they meet those of the road they came on.
  for (const r of runs) {
    const st = list[r.st];
    if (!r.n || r.yellow || !st.oneway) continue;
    for (const [end, way] of [[r.a, -1], [r.b, 1]] as const) {
      // Not at a line to wait at.
      if (stops.get(st.id)!.some((m) => !m.pass && end > m.a - 12 && end < m.b + 12)) continue;
      let [k, met] = [0, false];
      while (k < 60) {
        const s = end + way * (k + 1);
        // As far as the lines beside it on the same street go.
        if (s < 0 || s > st.line.long || stops.get(st.id)!.some((m) => !m.pass && s > m.a - 4 && s < m.b + 4)) { met = runs.some((o) => o !== r && o.st === r.st && o.n > 0 && Math.abs(o.o - r.o) < 4.2 && Math.abs((way < 0 ? o.a : o.b) - s) < 6); break; }
        const p = st.line.point(s, r.o);
        if (![1.7, -1.7].every((o) => main.has(st.line.point(s, r.o + o)))) break;
        // The next line: straight on, that's where it goes; anything else in the way, it stays as it was.
        const next = runs.find((o) => { if (o === r || (o.n < 1 && o.st === r.st)) return false; const f = list[o.st].line.find(p); return f.d < 12 && f.s > o.a - 0.5 && f.s < o.b + 0.5 && Math.abs(f.o - o.o) < 2.2; });
        if (next) { const l = list[next.st].line; const f = l.find(p); met = next.n > 0 && !next.yellow && Math.abs(f.o - next.o) < 0.7 && Math.cos(l.heading(f.s) - st.line.heading(s)) > 0.985 && Math.min(Math.abs(f.s - next.a), Math.abs(f.s - next.b)) < 3; break; }
        k++;
      }
      if (met && k > 3) { if (way < 0) r.a -= k; else r.b += k; r.n = Math.max(1, Math.round((r.b - r.a) / 8.4)); }
    }
  }
  for (const st of streets) for (const m of stops.get(st.id)!) if (!m.pass) for (const [w, e, d] of [[m.walkA, m.a, -1], [m.walkB, m.b, 1]] as const) if (w) {
    const [a, b] = [e + d * (MARK.off - 0.3), e + d * (MARK.off + MARK.zebra + 0.3)].sort((x, y) => x - y);
    no.push([st.line.point(a, leftEdge(st, a) + 0.1), st.line.point(b, leftEdge(st, b) + 0.1), st.line.point(b, rightEdge(st, b) - 0.1), st.line.point(a, rightEdge(st, a) - 0.1)]);
  }
  for (const b of bars) { const st = list[b.st]; no.push([[-0.75, 1], [0.75, 1], [0.75, -1], [-0.75, -1]].map(([u, v]) => st.line.point(b.s + u, v > 0 ? b.hi + 0.9 : b.lo - 0.9))); }
  const outline = lean(grow(sf.main, -MARK.edge), 0.012).map((q) => withoutCrumbs([...q, q[0]]));
  const ups: Rings = [];
  // A ramp has its own from where it leaves the ground: none of the asphalt under it.
  for (const st of streets) for (const [edge, out] of [[leftEdge, 1], [rightEdge, -1]] as const) for (const [a, b] of grounded(st)) for (const [c, d] of upFrom(st, edge, main)) {
    const [e, f] = [Math.max(a, c), Math.min(b, d)];
    if (f - e < 0.5) continue;
    // On past where the asphalt under it ends.
    const at = st.line.stations(e > c ? Math.max(0, e - 3) : e, f < d ? Math.min(st.line.long, f + 3) : f, 4);
    const q = [...at.map((s) => st.line.point(s, edge(st, s) + out * 0.4)), ...at.map((s) => st.line.point(s, (leftEdge(st, s) + rightEdge(st, s)) / 2 - out * 0.1)).reverse()];
    ups.push(area([q]) < 0 ? q.reverse() : q);
  }
  const size = (l: P[]) => l.reduce((t, p, i) => (i ? t + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0);
  const start = cutLines(outline, union([...grow(sf.side, 0.7), ...grow(sf.others, 0.7), ...no.map(up2), ...ups.map(up2)]));
  // Not on an alley; one that only comes near the other side of a strip makes no hole.
  const alleys = grow(sf.alleys, 3.2);
  const open = mend([...cutLines(start, alleys), ...cutLines(start, alleys, true).filter((l) => size(l) < 3)]);
  const edge = mend(cutLines(open, grow(wide, 9.5), true)).filter((l) => size(l) > 5.5);

  // Where ramps leave and join: the painted triangle and its short dashes, and no other line in their way.
  const noses = gores(streets, main, stops, runs, new Inside(no.map(up2)));
  // A line to wait at ends where such a triangle or its island begins.
  const bodies = new Inside(union(noses.filter((g) => g.body.length).map((g) => up2(g.body))));
  for (const b of bars) {
    const st = list[b.st];
    const n = Math.ceil((b.hi - b.lo) / 0.1);
    const free = Array.from({ length: n + 1 }, (_, i) => b.lo + ((b.hi - b.lo) * i) / n).filter((o) => !bodies.has(st.line.point(b.s, o)));
    if (free.length <= n) { let [from, best] = [0, [0, 0]]; for (let i = 1; i <= free.length; i++) if (i === free.length || free[i] - free[i - 1] > 0.15) { if (i - 1 - from > best[1] - best[0]) best = [from, i - 1]; from = i; } if (free.length) [b.lo, b.hi] = [free[best[0]], free[best[1]]]; }
  }
  const keep = union(noses.flatMap((g) => g.keep.map(up2)));
  const near = noses.flatMap((g) => g.keep.map((q): [number, number, number, number] => [Math.min(...q.map((p) => p[0])), Math.min(...q.map((p) => p[1])), Math.max(...q.map((p) => p[0])), Math.max(...q.map((p) => p[1]))]));
  const lanes = keep.length ? outside(runs, new Map(streets.map((s) => [s.id, s])), new Inside(keep), near) : runs;
  // A line goes on through the edge of such a space if nothing's painted beside it there: a hole of a few meters is no end.
  const clearOf = [...keep, ...noses.filter((g) => g.body.length).map((g) => up2(g.body))];
  const painted = new Inside(grow(union(stroke(noses.flatMap((g) => g.lines.map((l) => l.p)), 0.15), noses.filter((g) => g.body.length).map((g) => up2(g.body))), 0.6));
  const curbs = keep.length ? mend([...cutLines(edge, clearOf), ...cutLines(edge, clearOf, true).filter((l) => size(l) < 4 && !l.some((p) => painted.has(p)) && !painted.has([(l[0][0] + l[l.length - 1][0]) / 2, (l[0][1] + l[l.length - 1][1]) / 2]))]).filter((l) => size(l) > 5.5) : edge;

  // Yellow boxes: avenues crossing at lights, only on the junction's own asphalt.
  const parent = new Map<string, string>();
  const root = (k: string): string => { const p = parent.get(k) ?? k; return p === k ? k : root(p); };
  for (const [, l] of stops) for (const m of l) if (!m.pass) for (const k of m.at) { const [a, b] = [root(k), root(m.at[0])]; if (a !== b) parent.set(a, b); }
  const groups = new Map<string, { st: Street; m: Stop }[]>();
  for (const st of streets) for (const m of stops.get(st.id)!) if (!m.pass) { const k = root(m.at[0]); groups.set(k, [...(groups.get(k) ?? []), { st, m }]); }
  const boxes: P[][] = [];
  for (const [, l] of groups) {
    if (!l.some((e) => e.m.lit) || !l.some((e) => e.st.cls === 'major') || l.length < 2) continue;
    // Nothing of it on a crossing or past the end of the junction.
    const legs = l.filter((e) => e.st.line.long > 60);
    const shut = new Inside((legs.length > 1 ? legs : l).flatMap(({ st, m }) => ([[m.a, -1], [m.b, 1]] as const).filter(([e]) => e > 1 && e < st.line.long - 1).map(([e, d]) => { const [u, v] = [e + d * 0.2, e + d * (past + 6)]; const q = [st.line.point(u, leftEdge(st, u) + 2), st.line.point(v, leftEdge(st, v) + 2), st.line.point(v, rightEdge(st, v) - 2), st.line.point(u, rightEdge(st, u) - 2)]; return up2(q); })));
    const big = [...l].sort((a, b) => RANK[b.st.cls] - RANK[a.st.cls] || width(b.st, b.m.a) - width(a.st, a.m.a));
    const heads = big.map(({ st, m }) => st.line.heading((m.a + m.b) / 2));
    if (!heads.some((h) => Math.abs(Math.sin(h - heads[0])) > 0.6)) continue;
    const mids = l.map(({ st, m }) => { const s = (m.a + m.b) / 2; return st.line.point(s, (leftEdge(st, s) + rightEdge(st, s)) / 2); });
    const c: P = [mids.reduce((s, p) => s + p[0], 0) / mids.length, mids.reduce((s, p) => s + p[1], 0) / mids.length];
    // Turned like the streets coming in, not like a bend in the middle; square, so a quarter turn is the same.
    const ways = big.flatMap(({ st, m }) => ([[m.a - 6, m.a - 1], [m.b + 1, m.b + 6]] as const).filter(([e, f]) => e > 0 && f < st.line.long).map(([e, f]) => ({ h: st.line.heading((e + f) / 2), w: width(st, e) })));
    const off = (h: number) => ways.reduce((s, o) => s + o.w * Math.abs(Math.sin(2 * (o.h - h))), 0);
    const turn = ways.length ? ways.reduce((a, b) => (off(b.h) < off(a.h) - 1e-9 ? b : a)).h : heads[0];
    const [u, v]: P[] = [[Math.cos(turn), Math.sin(turn)], [-Math.sin(turn), Math.cos(turn)]];
    const reach = [1.5, 1.5, 1.5, 1.5];
    const at = (a: number, b: number): P => [c[0] + u[0] * a + v[0] * b, c[1] + u[1] * a + v[1] * b];
    const quad = () => [at(reach[0], reach[2]), at(-reach[1], reach[2]), at(-reach[1], -reach[3]), at(reach[0], -reach[3])];
    const fits = () => { const q = quad(); return q.every((a, i) => { const b = q[(i + 1) % 4]; const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.4); for (let k = 0; k <= n; k++) { const p: P = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]; if (shut.has(p) || [[0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7]].some(([x, y]) => !main.has([p[0] + x, p[1] + y]))) return false; } return true; }); };
    if (!fits()) continue;
    const grows = [true, true, true, true];
    while (grows.some(Boolean)) for (let i = 0; i < 4; i++) if (grows[i]) { reach[i] += 0.25; if (reach[i] > 40 || !fits()) { reach[i] -= 0.25; grows[i] = false; } }
    const [w, d] = [reach[0] + reach[1], reach[2] + reach[3]];
    if (Math.min(w, d) >= 9 && Math.max(w, d) < Math.min(w, d) * 2.6) boxes.push(quad());
  }
  return { runs: lanes, bars, arrows, zebras, edge: curbs, gores: noses, stops, clear, boxes, forks, lineAt, group: root };
}
/** Lines that go on where another ends as one: an outline has to start somewhere, that's no end. */
function mend(l: P[][]): P[][] {
  const key = (p: P) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
  const from = new Map(l.map((q, i) => [key(q[0]), i]));
  const gone = new Set<number>();
  return l.map((q, i) => {
    if (gone.has(i)) return [];
    let all = q;
    for (let k = from.get(key(all[all.length - 1])); k !== undefined && k !== i && !gone.has(k); k = from.get(key(all[all.length - 1]))) { gone.add(k); all = [...all, ...l[k].slice(1)]; l[k] = []; }
    l[i] = all;
    return all;
  }).filter((q, i) => q.length > 1 && !gone.has(i));
}
const up2 = (q: P[]): P[] => { let a = 0; q.forEach((p, i) => { const n = q[(i + 1) % q.length]; a += p[0] * n[1] - n[0] * p[1]; }); return a > 0 ? q : [...q].reverse(); };

export function hull(p: P[]): P[] {
  const s = [...p].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (q: P[]) => { const o: P[] = []; for (const e of q) { while (o.length > 1 && (o[o.length - 1][0] - o[o.length - 2][0]) * (e[1] - o[o.length - 2][1]) - (o[o.length - 1][1] - o[o.length - 2][1]) * (e[0] - o[o.length - 2][0]) <= 0) o.pop(); o.push(e); } o.pop(); return o; };
  return [...half(s), ...half([...s].reverse())];
}
