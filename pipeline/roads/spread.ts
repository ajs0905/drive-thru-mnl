/**
 * Room for the ramps: a street beside one moves over, so that its lanes keep their whole width and the wall, its curb and
 * the island in front of it stand outside them. What lies on its other side moves on with it, and it all eases back to
 * where the map has it. A ramp itself only gives way a little.
 */
import { Line, simplify, type P } from '../../src/geometry/line';
import { heightIn, leftEdge, rightEdge, SHOULDER, type Street } from './network';

/**
 * Between a ramp's asphalt and the next lane's (m): `along` its wall, `front` round the island where the wall starts, from
 * `ahead` of there (its blocks stand on it), slimming down over `slim`. A wall starts `wall` m up; at `free` m a car fits under.
 * `median`: what stays between two streets on the ground, if there was that much; `sidewalk`: in front of a building that stays. `ease`: how fast a street moves over, m per m.
 */
export const SPREAD = { along: 1, front: 2.45, ahead: 9, slim: 45, wall: 0.4, free: 4, median: 2.5, sidewalk: 1.8, ease: 0.042, step: 3, give: 0.15 };

/** No street moves over by more than this (m). */
const MOST = 7;

interface Strand { st: Street; s: number[]; p: P[]; h: number[]; v: P[]; still: boolean }

/** Moves a street's line by `v`, given at even steps along it, and everything that's told by station with it. Gives its nodes' new places. */
function shiftBy(st: Street, v: P[]): [string, P][] {
  const long = st.line.long;
  const by = (s: number): P => { const x = Math.min(v.length - 1.0001, (s / long) * (v.length - 1)); const j = Math.floor(x); return [v[j][0] + (v[j + 1][0] - v[j][0]) * (x - j), v[j][1] + (v[j + 1][1] - v[j][1]) * (x - j)]; };
  const at = [...new Set([...v.map((_, i) => (i / (v.length - 1)) * long), ...st.line.at])].sort((x, y) => x - y).filter((s, i, l) => !i || i === l.length - 1 || s - l[i - 1] > 0.4);
  const pts = at.map((s): P => { const [p, d] = [st.line.point(s), by(s)]; return [p[0] + d[0], p[1] + d[1]]; });
  const raw = new Line(pts);
  const line = new Line(simplify(pts, 0.03));
  const to = (s: number) => { let i = 1; while (i < at.length - 1 && at[i] < s) i++; const t = (s - at[i - 1]) / (at[i] - at[i - 1] || 1); return ((raw.at[i - 1] + (raw.at[i] - raw.at[i - 1]) * Math.max(0, Math.min(1, t))) / raw.long) * line.long; };
  st.nodes = st.nodes.map((n) => ({ ...n, s: to(n.s) }));
  st.parts = st.parts.map((e) => ({ ...e, from: to(e.from), to: to(e.to) }));
  if (st.z) st.z = st.z.map((e) => ({ s: to(e.s), z: e.z }));
  st.raised = st.raised.map(([a, b]) => [to(a), to(b)]);
  st.line = line;
  return st.nodes.map((n) => [n.key, line.point(n.s)]);
}

/**
 * An avenue's side lies beside its line. Where it runs on as a road that's built elsewhere (C5), which lies round its
 * own line, it comes over bit by bit, so the two are one road at the joint.
 */
export function center(all: Street[], pinned: (key: string) => boolean) {
  for (const st of all) {
    if (!st.lean || st.loop) continue;
    const long = st.line.long;
    const run = Math.min(90, long * 0.7);
    const off = ([0, long] as const).map((s) => (pinned(st.nodes[s ? st.nodes.length - 1 : 0].key) ? -(leftEdge(st, s) + rightEdge(st, s)) / 2 : 0));
    if (off.every((o) => Math.abs(o) < 0.1) || off.some((o) => Math.abs(o) > MOST)) continue;
    const n = Math.max(4, Math.round(long / SPREAD.step));
    const ease = (d: number) => { const t = Math.max(0, 1 - d / run); return t * t * (3 - 2 * t); };
    shiftBy(st, Array.from({ length: n + 1 }, (_, i): P => { const s = (i / n) * long; const h = st.line.heading(Math.max(0.01, Math.min(long - 0.01, s))); const o = off[0] * ease(s) + off[1] * ease(long - s); return [-Math.sin(h) * o, Math.cos(h) * o]; }));
  }
}

/**
 * Lanes that come in beside a street's own: where one street runs into another that gets wider there by about its lanes,
 * those are the new ones. It comes down beside the other's lanes and stays there, it doesn't cross them to the middle
 * (that left an island with an elbow in the lane). The same the other way round where it leaves.
 */
export function settle(all: Street[], pinned: (key: string) => boolean, log: (s: string) => void = () => {}): Set<Street> {
  const done = new Set<Street>();
  const partAt = (st: Street, s: number) => st.parts.find((e) => s <= e.to) ?? st.parts[st.parts.length - 1];
  for (const A of all) {
    if (A.cls === 'service' || !A.oneway || A.loop) continue;
    const n = Math.max(2, Math.round(A.line.long / 2));
    const v = Array.from({ length: n + 1 }, (): P => [0, 0]);
    let any = false;
    for (const node of A.nodes) for (const B of all) {
      if (B === A || B.cls === 'service' || !B.oneway || B.loop || pinned(node.key)) continue;
      const at = B.nodes.find((e) => e.key === node.key);
      if (!at || at.s < 5 || at.s > B.line.long - 5) continue;
      const [hB, hA] = [B.line.heading(at.s), A.line.heading(Math.max(0.1, Math.min(A.line.long - 0.1, node.s)))];
      if (Math.cos(hB - hA) < 0.85) continue;
      const [w0, w1] = [partAt(B, at.s - 3).w, partAt(B, at.s + 3).w];
      for (const way of [-1, 1] as const) {
        // Coming in it's wider from here on; going out it was wider up to here.
        const [thin, wide] = way < 0 ? [w0, w1] : [w1, w0];
        const own = node.s + way * 4;
        if (own < 0 || own > A.line.long) continue;
        const wa = partAt(A, own).w;
        if (wide < thin + Math.min(wa - 1.5, 3) || wide > thin + wa + 5) continue;
        const middle = (s: number) => (leftEdge(A, s) + rightEdge(A, s)) / 2;
        const place = (i: number) => { const s = (i / n) * A.line.long; const f = B.line.find(A.line.point(s, middle(s))); return { s, f }; };
        const i0 = Math.round((node.s / A.line.long) * n);
        const probe = place(Math.max(0, Math.min(n, i0 + way * 25)));
        const side = Math.sign(probe.f.o - (leftEdge(B, probe.f.s) + rightEdge(B, probe.f.s)) / 2) || -1;
        if (B.lean && side > 0) continue;
        // Its middle's place in the wide street: in the outermost lanes.
        const outer = B.lean ? wide - B.lean / 2 : wide / 2;
        for (const dir of [way, -way] as const) {
          for (let i = dir === way ? i0 : i0 + dir; i >= 0 && i <= n && Math.abs(i - i0) * (A.line.long / n) < 110; i += dir) {
            const { s, f } = place(i);
            const w = partAt(A, s).w;
            const goal = outer - w / 2;
            const short = goal - side * f.o;
            if (short <= 0) break;
            const h = B.line.heading(f.s);
            const d: P = [-Math.sin(h) * side * short, Math.cos(h) * side * short];
            if (Math.hypot(d[0], d[1]) > Math.hypot(v[i][0], v[i][1])) v[i] = d;
          }
        }
        any = true;
        log(`  lanes beside: ${A.name ?? A.id} into ${B.name ?? B.id} at ${B.line.point(at.s).map(Math.round).join(', ')}, ${thin.toFixed(1)} m to ${wide.toFixed(1)} m`);
      }
    }
    if (!any || !v.some((e) => Math.hypot(e[0], e[1]) > 0.3)) continue;
    // Bends in softly.
    for (let k = 0; k < 14; k++) { const o = v.map((e): P => [e[0], e[1]]); for (let i = 1; i < n; i++) v[i] = [(o[i - 1][0] + 2 * o[i][0] + o[i + 1][0]) / 4, (o[i - 1][1] + 2 * o[i][1] + o[i + 1][1]) / 4]; }
    shiftBy(A, v);
    done.add(A);
  }
  return done;
}

export function spread(all: Street[], pinned: (key: string) => boolean, log: (s: string) => void = () => {}, stays: P[][] = []): Map<string, P> {
  const beside0 = settle(all, pinned, log);
  const strands = all.map((st): Strand => {
    const n = Math.max(1, Math.round(st.line.long / SPREAD.step));
    const s = Array.from({ length: n + 1 }, (_, i) => (i / n) * st.line.long);
    return { st, s, p: s.map((e) => st.line.point(e)), h: s.map((e) => st.line.heading(Math.max(0.01, Math.min(st.line.long - 0.01, e)))), v: s.map((): P => [0, 0]), still: !!st.loop };
  });
  const boxes = all.map((st) => st.line.p.reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [Infinity, Infinity, -Infinity, -Infinity]));
  const close = (p: P, k: number, r: number) => p[0] > boxes[k][0] - r && p[0] < boxes[k][2] + r && p[1] > boxes[k][1] - r && p[1] < boxes[k][3] + r;
  const edge = (st: Street, s: number, out: number) => (out > 0 ? leftEdge(st, s) : -rightEdge(st, s));

  // Two edges side by side: `a` at its sample i, on its `out` side, wants `need` m to the near edge of `b`.
  interface Pair { a: number; i: number; out: 1 | -1; b: number; j: number; t: number; need: number; gap: number; give: number }
  const pairs: Pair[] = [];
  /** The street next to a point of another one, running along with it: where, and the gap between the two edges. */
  const beside = (a: number, i: number, out: 1 | -1, b: number) => {
    const [A, B] = [strands[a], strands[b]];
    const c = A.p[i];
    if (!close(c, b, 26)) return null;
    const f = B.st.line.find(c);
    if (f.d > 26 || f.s < 0.3 || f.s > B.st.line.long - 0.3) return null;
    const dh = B.st.line.heading(f.s) - A.h[i];
    if (Math.abs(Math.cos(dh)) < 0.9) return null;
    const n: P = [-Math.sin(A.h[i]) * out, Math.cos(A.h[i]) * out];
    const near = Math.cos(dh) > 0 ? -out : out; // which of its sides faces us
    const mid = B.st.line.point(f.s, (leftEdge(B.st, f.s) + rightEdge(B.st, f.s)) / 2);
    const own = A.st.line.point(A.s[i], (leftEdge(A.st, A.s[i]) + rightEdge(A.st, A.s[i])) / 2);
    if ((mid[0] - own[0]) * n[0] + (mid[1] - own[1]) * n[1] <= 0.3) return null;
    const e = B.st.line.point(f.s, near * edge(B.st, f.s, near));
    const gap = (e[0] - c[0]) * n[0] + (e[1] - c[1]) * n[1] - edge(A.st, A.s[i], out);
    const x = (f.s / B.st.line.long) * (B.s.length - 1);
    const j = Math.min(B.s.length - 2, Math.floor(x));
    return { j, t: x - j, gap, s: f.s };
  };
  strands.forEach((A, a) => {
    if (A.st.cls === 'service' || !A.st.raised.length || !A.st.z?.some((e) => e.z > 1.5)) return;
    // Where its walls start, seen from the ground up.
    const z = A.s.map((s) => heightIn(A.st.z, s));
    const foot: { s: number; up: 1 | -1 }[] = [];
    for (let i = 1; i < z.length; i++) if (z[i - 1] < SPREAD.wall !== z[i] < SPREAD.wall) foot.push({ s: A.s[i - 1] + ((SPREAD.wall - z[i - 1]) / (z[i] - z[i - 1])) * (A.s[i] - A.s[i - 1]), up: z[i] > z[i - 1] ? 1 : -1 });
    A.s.forEach((s, i) => {
      let need = 0;
      for (const f of foot) { const d = (s - f.s) * f.up; if (d < -SPREAD.ahead || (d > 0 && z[i] < SPREAD.wall * 0.8)) continue; const t = Math.max(0, Math.min(1, (d - 1) / SPREAD.slim)); need = Math.max(need, SPREAD.along + (SPREAD.front - SPREAD.along) * (1 - t * t * (3 - 2 * t))); }
      if (!need || z[i] > SPREAD.free || z[i] < -0.05) return;
      const part = A.st.parts.find((e) => s <= e.to) ?? A.st.parts[A.st.parts.length - 1];
      const room = A.st.oneway ? (part.lanes > 1 ? SHOULDER.more : SHOULDER.one) * Math.max(0, Math.min(1, (z[i] - SHOULDER.from) / (SHOULDER.full - SHOULDER.from))) : 0;
      for (const out of [1, -1] as const) all.forEach((on, b) => {
        if (b === a || on.cls === 'service') return;
        const e = beside(a, i, out, b);
        if (!e || e.gap > 12 || e.gap < -7 || Math.abs(heightIn(on.z, e.s)) > 0.1) return;
        pairs.push({ a, i, out, b, j: e.j, t: e.t, need: need + room, gap: e.gap, give: SPREAD.give });
      });
    });
  });
  const ramps = pairs.length;
  // Streets on the ground keep what's between them.
  strands.forEach((A, a) => { if (A.st.cls === 'service') return; A.s.forEach((s, i) => { if (Math.abs(heightIn(A.st.z, s)) > 0.1) return; for (const out of [1, -1] as const) all.forEach((on, b) => {
    if (b <= a || on.cls === 'service') return;
    const e = beside(a, i, out, b);
    const own = beside0.has(A.st) || beside0.has(on);
    if (!e || e.gap > 9 || e.gap < (own ? -4 : 0.3) || Math.abs(heightIn(on.z, e.s)) > 0.1) return;
    pairs.push({ a, i, out, b, j: e.j, t: e.t, need: own ? SPREAD.median : Math.min(e.gap, SPREAD.median), gap: e.gap, give: 0.5 });
  }); }); });

  // Buildings that stay: there's a sidewalk in front of them, so what comes from the other side gives way instead.
  const fronts: { a: number; i: number; n: P; room: number }[] = [];
  if (stays.length) strands.forEach((A, a) => { if (A.st.cls === 'service') return; A.s.forEach((s, i) => { for (const out of [1, -1] as const) {
    const n: P = [-Math.sin(A.h[i]) * out, Math.cos(A.h[i]) * out];
    const p = A.st.line.point(s, out * edge(A.st, s, out));
    let gap = Infinity;
    for (const r of stays) r.forEach((q, k) => { const e = r[(k + 1) % r.length]; const [x, y] = [e[0] - q[0], e[1] - q[1]]; const den = n[0] * y - n[1] * x; if (Math.abs(den) < 1e-9) return; const u = ((q[0] - p[0]) * y - (q[1] - p[1]) * x) / den; const v = ((q[0] - p[0]) * n[1] - (q[1] - p[1]) * n[0]) / den; if (v >= 0 && v <= 1 && u > -0.5 && u < gap) gap = u; });
    if (gap < 9) fronts.push({ a, i, n, room: Math.max(0, gap - SPREAD.sidewalk) });
  } }); });

  const joints = new Map<string, [number, number][]>();
  strands.forEach((A, a) => A.st.nodes.forEach((n) => joints.set(n.key, [...(joints.get(n.key) ?? []), [a, Math.round((n.s / A.st.line.long) * (A.s.length - 1))]])));
  const fixed = new Set([...joints].filter(([k, l]) => pinned(k) || l.some(([a]) => strands[a].still)).map(([k]) => k));

  // Two streets that meet not far off can only be so far apart here: they start out together there.
  const spots = strands.map((A) => A.st.nodes.map((n) => ({ key: n.key, s: n.s })).sort((x, y) => x.s - y.s));
  const REACH = 160;
  const roundabout = (q: Pair): number => {
    const B = strands[q.b];
    const goal = B.s[q.j] + q.t * (B.s[q.j + 1] - B.s[q.j]);
    const far = new Map<string, number>();
    const todo: { key: string; d: number }[] = spots[q.a].map((n) => ({ key: n.key, d: Math.abs(n.s - strands[q.a].s[q.i]) })).filter((e) => e.d < REACH);
    let best = REACH;
    while (todo.length) {
      todo.sort((x, y) => y.d - x.d);
      const e = todo.pop()!;
      if ((far.get(e.key) ?? Infinity) <= e.d || e.d >= best) continue;
      far.set(e.key, e.d);
      for (const [a, i] of joints.get(e.key) ?? []) {
        const s = strands[a].s[i];
        if (a === q.b) best = Math.min(best, e.d + Math.abs(goal - s));
        const l = spots[a]; const k = l.findIndex((n) => n.key === e.key);
        for (const m of [k - 1, k + 1]) if (l[m]) todo.push({ key: l[m].key, d: e.d + Math.abs(l[m].s - l[k].s) });
      }
    }
    return best;
  };
  for (const q of pairs) if (q.need > q.gap) q.need = Math.min(q.need, Math.max(q.gap, 0) + SPREAD.ease * 0.8 * Math.max(0, roundabout(q) - 4));
  const size = (v: P) => Math.hypot(v[0], v[1]);
  const easeAll = () => {
    for (const A of strands) {
      const m = SPREAD.ease * (A.st.line.long / (A.s.length - 1));
      const lift = (i: number, k: number) => { const d: P = [A.v[k][0] - A.v[i][0], A.v[k][1] - A.v[i][1]]; const l = size(d); if (l > m && size(A.v[k]) > size(A.v[i])) A.v[i] = [A.v[i][0] + d[0] * (1 - m / l), A.v[i][1] + d[1] * (1 - m / l)]; };
      for (let i = 1; i < A.v.length; i++) lift(i, i - 1);
      for (let i = A.v.length - 2; i >= 0; i--) lift(i, i + 1);
    }
  };
  const join = () => { for (const [k, l] of joints) { let v: P = [0, 0]; if (!fixed.has(k)) for (const [a, i] of l) if (size(strands[a].v[i]) > size(v)) v = strands[a].v[i]; for (const [a, i] of l) strands[a].v[i] = [v[0], v[1]]; } };
  const soften = (k: number) => { for (const A of strands) { if (!A.v.some((v) => size(v) > 0.01)) continue; const o = A.v.map((v): P => [v[0], v[1]]); for (let i = 1; i < o.length - 1; i++) A.v[i] = [o[i][0] + k * ((o[i - 1][0] + o[i + 1][0]) / 2 - o[i][0]), o[i][1] + k * ((o[i - 1][1] + o[i + 1][1]) / 2 - o[i][1])]; } };
  const left = (q: Pair) => {
    const [A, B] = [strands[q.a], strands[q.b]];
    const n: P = [-Math.sin(A.h[q.i]) * q.out, Math.cos(A.h[q.i]) * q.out];
    const w: P = [B.v[q.j][0] * (1 - q.t) + B.v[q.j + 1][0] * q.t - A.v[q.i][0], B.v[q.j][1] * (1 - q.t) + B.v[q.j + 1][1] * q.t - A.v[q.i][1]];
    return { n, d: q.need - q.gap - (w[0] * n[0] + w[1] * n[1]) };
  };
  for (let round = 0; round < 260; round++) {
    for (const q of pairs) {
      const { n, d } = left(q);
      if (d <= 0.01) continue;
      const [A, B] = [strands[q.a], strands[q.b]];
      const [x, y] = B.still ? [d * 0.6, 0] : A.still ? [0, d * 0.6] : [d * 0.6 * q.give, d * 0.6 * (1 - q.give)];
      A.v[q.i] = [A.v[q.i][0] - n[0] * x, A.v[q.i][1] - n[1] * x];
      for (const [j, t] of [[q.j, 1 - q.t], [q.j + 1, q.t]] as const) if (t > 0.15) B.v[j] = [B.v[j][0] + n[0] * y, B.v[j][1] + n[1] * y];
    }
    for (const f of fronts) { const v = strands[f.a].v[f.i]; const d = v[0] * f.n[0] + v[1] * f.n[1] - f.room; if (d > 0) strands[f.a].v[f.i] = [v[0] - f.n[0] * d, v[1] - f.n[1] * d]; }
    for (const A of strands) if (A.still) A.v = A.v.map((): P => [0, 0]);
    soften(0.35);
    easeAll();
    join();
    // Back to where the map has it, as far as nothing's in the way.
    for (const A of strands) A.v = A.v.map((v): P => { const l = size(v); const k = l ? Math.max(0, Math.min(MOST, l) - 0.006) / l : 0; return [v[0] * k, v[1] * k]; });
  }
  soften(0.6); soften(0.6); join();
  const short = pairs.slice(0, ramps).map((q) => ({ q, d: left(q).d })).filter((e) => e.d > 0.25).sort((x, y) => y.d - x.d);

  const moved = new Map<string, P>();
  strands.forEach((A) => { if (A.v.some((v) => size(v) > 0.02)) for (const [k, p] of shiftBy(A.st, A.v)) moved.set(k, p); });
  const most = strands.map((A) => ({ id: A.st.id, name: A.st.name, d: Math.max(...A.v.map(size)), z: !!A.st.raised.length, at: A.p[A.v.reduce((b, v, i) => (size(v) > size(A.v[b]) ? i : b), 0)] })).filter((e) => e.d > 0.3).sort((x, y) => y.d - x.d);
  log(`room for the ramps: ${most.length} streets move over, at most ${most[0]?.d.toFixed(1) ?? 0} m; ${short.length} places still short of it${short.length ? `, by ${short[0].d.toFixed(2)} m at most` : ''}`);
  return moved;
}
