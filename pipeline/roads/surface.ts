/** One outline for all the asphalt: every street's band, rounded where two meet, put together; curbs and sidewalks come from that outline. */
import { booleanOpD, ClipperD, ClipType, EndType, FillRule, inflatePathsD, JoinType, PolyTreeD } from 'clipper2-ts';
import { dist, headingOf, Line, simplify, smooth, turnOf, type P } from '../../src/geometry/line';
import { heightIn, leftEdge, RANK, rightEdge, roomAt, type Street } from './network';

export type Rings = P[][];
type D = { x: number; y: number }[][];
const to = (r: Rings): D => r.map((q) => q.map(([x, y]) => ({ x, y })));
const from = (d: D): Rings => d.map((q) => q.map((p) => [p.x, p.y] as P));
const op = (t: ClipType, a: Rings, b: Rings | null) => (a.length ? from(booleanOpD(t, to(a) as never, b ? (to(b) as never) : null, FillRule.NonZero, 3) as unknown as D) : []);
export const union = (a: Rings, b: Rings = []) => op(ClipType.Union, [...a, ...b], null);
export const minus = (a: Rings, b: Rings) => (b.length ? op(ClipType.Difference, a, b) : a);
export const both = (a: Rings, b: Rings) => op(ClipType.Intersection, a, b);
/** `tol`: how far its round corners may be off a true arc. */
export const grow = (a: Rings, r: number, tol = 0.02) => (a.length ? from(inflatePathsD(to(a) as never, r, JoinType.Round, EndType.Polygon, 2, 3, tol) as unknown as D) : []);
export const simple = (l: P[], tol: number): P[] => simplify(l, tol);
/** Open lines made `w` wide, with round bends. */
export const stroke = (l: P[][], w: number) => (l.length ? union(from(inflatePathsD(to(l) as never, w / 2, JoinType.Round, EndType.Butt, 2, 3, 0.02) as unknown as D)) : []);
export const close = (a: Rings, r: number) => grow(grow(a, r), -r);
export const area = (r: Rings) => r.reduce((s, q) => s + q.reduce((t, p, i) => { const n = q[(i + 1) % q.length]; return t + (p[0] * n[1] - n[0] * p[1]) / 2; }, 0), 0);

/** Without the points a straight edge doesn't need (within `tol` meters). */
export function lean(r: Rings, tol = 0.03): Rings {
  return r.flatMap((q) => {
    if (q.length < 4) return q.length > 2 ? [q] : [];
    let far = 0;
    q.forEach((p, i) => { if (dist(p, q[0]) > dist(q[far], q[0])) far = i; });
    const out = [...simplify(q.slice(0, far + 1), tol).slice(0, -1), ...simplify([...q.slice(far), q[0]], tol).slice(0, -1)];
    return out.length > 2 ? [out] : [];
  });
}

/** The slight corners of an outline (4 to 40 degrees) as short curves. Not where `keep` says. */
export function gentle(r: Rings, keep: (p: P) => boolean): Rings {
  return r.map((q) => q.flatMap((p, i) => {
    const [a, b] = [q[(i + q.length - 1) % q.length], q[(i + 1) % q.length]];
    const way = turnOf(headingOf(a, p), headingOf(p, b));
    const t = Math.abs(way);
    const [da, db] = [dist(a, p), dist(p, b)];
    // Land that sticks out into a road with a corner gets a long curve; the other way round it would take asphalt away.
    const cut = Math.min(way < 0 && t > 0.2 ? 14 : 5, da * 0.45, db * 0.45);
    if (t < 0.07 || t > (way < 0 ? 0.95 : 0.7) || cut < 0.5 || keep(p)) return [p];
    const [u, v]: P[] = [[p[0] + ((a[0] - p[0]) * cut) / da, p[1] + ((a[1] - p[1]) * cut) / da], [p[0] + ((b[0] - p[0]) * cut) / db, p[1] + ((b[1] - p[1]) * cut) / db]];
    const n = Math.max(2, Math.ceil(t / 0.05));
    return Array.from({ length: n + 1 }, (_, k): P => { const s = k / n; const [x, y, z] = [(1 - s) ** 2, 2 * s * (1 - s), s * s]; return [u[0] * x + p[0] * y + v[0] * z, u[1] * x + p[1] * y + v[1] * z]; });
  }));
}

/** Tight round corners, an island's end, in finer steps: an arc of a few straight bits looks chipped. Not where `keep` says. */
export function rounder(r: Rings, keep: (p: P) => boolean = () => false, passes = 2): Rings {
  const once = (q: P[]): P[] => {
    const n = q.length;
    if (n < 5) return q;
    const at = (i: number) => q[(i + n) % n];
    const turn = q.map((p, i) => Math.abs(turnOf(headingOf(at(i - 1), p), headingOf(p, at(i + 1)))));
    const arc = (i: number) => turn[(i + n) % n] > 0.15 && turn[(i + n) % n] < 1.1;
    return q.flatMap((p, i): P[] => {
      const b = at(i + 1);
      const d = dist(p, b);
      if (d > 1.5 || d < 0.06 || !(arc(i) && arc(i + 1)) && !((arc(i) && arc(i - 1)) || (arc(i + 1) && arc(i + 2))) || keep(p)) return [p];
      // Four points make the one between: the outer two no farther off than these are from each other.
      const pull = (o: P, e: P): P => { const m = dist(o, e) || 1; const k = Math.min(1, d / m); return [e[0] + (o[0] - e[0]) * k, e[1] + (o[1] - e[1]) * k]; };
      const [a, c] = [pull(at(i - 1), p), pull(at(i + 2), b)];
      return [p, [(9 * (p[0] + b[0]) - a[0] - c[0]) / 16, (9 * (p[1] + b[1]) - a[1] - c[1]) / 16]];
    });
  };
  return r.map((q) => { let out = q; for (let k = 0; k < passes; k++) out = once(out); return out; });
}

export const group2 = (r: Rings): Rings[] => { const outs = r.filter((q) => area([q]) > 0.01).map((q) => [q]); for (const h of r) if (area([h]) < -0.01) outs.find((o) => new Inside(o).has(h[0]))?.push(h); return outs; };
type Box = [number, number, number, number];
const boxOf = (r: Rings): Box => { const b: Box = [Infinity, Infinity, -Infinity, -Infinity]; for (const q of r) for (const [x, y] of q) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); } return b; };
/** A shape in squares, to look at one spot of it without the rest. */
function squares(r: Rings, size = 60): (b: Box) => Rings {
  const cells: { b: Box; r: Rings }[] = [];
  const cut = (q: Rings, b: Box) => {
    if (!q.length) return;
    const [w, h] = [b[2] - b[0], b[3] - b[1]];
    if (w <= size && h <= size) { cells.push({ b: boxOf(q), r: q }); return; }
    const halves: Box[] = w > h ? [[b[0], b[1], (b[0] + b[2]) / 2, b[3]], [(b[0] + b[2]) / 2, b[1], b[2], b[3]]] : [[b[0], b[1], b[2], (b[1] + b[3]) / 2], [b[0], (b[1] + b[3]) / 2, b[2], b[3]]];
    for (const e of halves) cut(both(q, [[[e[0], e[1]], [e[2], e[1]], [e[2], e[3]], [e[0], e[3]]]]), e);
  };
  cut(r, boxOf(r));
  return (b) => cells.filter((c) => c.b[0] < b[2] && c.b[2] > b[0] && c.b[1] < b[3] && c.b[3] > b[1]).flatMap((c) => c.r);
}
/** How many separate places a piece touches a shape at. */
const touches = (q: Rings, near: (b: Box) => Rings) => { const e = grow(q, 0.08); return group2(grow(both(e, union(near(boxOf(e)))), 0.01)).filter((p) => area(p) > 0.012).length; };
/** How far the outline itself turns in a corner piece: a real corner does. Where a road (or a bit of land) is just as wide as the round is big, the pieces are only what's left beside a circle on a straight edge. */
const turns = (q: Rings, own: (p: P) => boolean) => { let t = 0; for (const r of lean(q, 0.02)) r.forEach((p, i) => { if (own(p)) t += turnOf(headingOf(r[(i + r.length - 1) % r.length], p), headingOf(p, r[(i + 1) % r.length])); }); return Math.abs(t) > 0.45; };
/** The corners the land sticks out with, as the asphalt that makes them round. Not a narrow bit of land between two roads: that would open a way through. */
const landCorners = (asphalt: Rings, R: number) => { const shut = close(asphalt, R); const within = squares(grow(shut, -0.05)); const islands = asphalt.filter((q) => area([q]) < 0 && area([q]) > -120).map((q) => [...q].reverse()); const near = squares(asphalt); return group2(minus(shut, asphalt)).filter((q) => area(q) > 0.02 && area(q) < 2.6 * R * R && touches(q, near) < 2 && (() => { const e = new Inside(union(within(boxOf(q)))); return turns(q, (p) => e.has(p)); })() && !islands.some((h) => area(both(q, [h])) > 0.4 * area([h]))).flat(); };
/** The corners the asphalt sticks out with, to take off. Not a narrow neck, which has road at both its ends. */
const roadCorners = (asphalt: Rings, R: number) => { const open = grow(grow(asphalt, -R), R + 0.01); const near = squares(open); return group2(minus(asphalt, open)).filter((q) => area(q) > 0.02 && area(q) < 0.9 * R * R && touches(q, near) < 2 && (() => { const e = new Inside(grow(union(near(boxOf(grow(q, 1)))), 0.05)); return turns(q, (p) => !e.has(p)); })()).flat(); };

/** A street's asphalt from `a` to `b`. In a bend tighter than the street is wide the inside would fold over itself: piece by piece there. */
export function band(st: Street, a: number, b: number): Rings {
  const s = st.line.stations(a, b, 5);
  const [l, r] = [s.map((e) => st.line.point(e, leftEdge(st, e))), s.map((e) => st.line.point(e, rightEdge(st, e)))];
  const folds = (q: P[]) => q.some((p, i) => i > 0 && dist(p, q[i - 1]) > 0.02 && Math.cos(headingOf(q[i - 1], p) - st.line.heading((s[i - 1] + s[i]) / 2)) < 0.2);
  if (!folds(l) && !folds(r)) return [[...l, ...[...r].reverse()]];
  return union(s.slice(1).flatMap((_, i) => { const q = [l[i], l[i + 1], r[i + 1], r[i]]; const k = area([q]); return Math.abs(k) < 1e-4 ? [] : [k > 0 ? q : q.reverse()]; }));
}
const disc = (c: P, r: number): Rings => [Array.from({ length: 40 }, (_, i) => [c[0] + Math.cos((i / 40) * 2 * Math.PI) * r, c[1] + Math.sin((i / 40) * 2 * Math.PI) * r] as P)];

/** The sidewalk on a neighborhood's street (m). */
export const SMALL_WALK = 1.6;
/** The least round any corner of the land or of the asphalt gets (m). */
const ROUND = { land: 4, road: 2.6 };
export const CORNER = { avenue: 9, street: 6.5, lane: 5, drive: 3 };
const corner = (a: Street, b: Street) => { const [lo, hi] = [Math.min(RANK[a.cls], RANK[b.cls]), Math.max(RANK[a.cls], RANK[b.cls])]; if (lo === 0) return CORNER.drive; if (lo === 2) return CORNER.avenue; const w = Math.min(a.parts[0].w, b.parts[0].w); return w < 6 ? CORNER.lane : hi === 2 ? CORNER.street + 1 : CORNER.street; };

/** The asphalt runs on under a ramp until that's this high (m): well over the curbs beside it, so no land comes through it. */
export const APRON = 0.5;
/**
 * The curb along the foot of a ramp's wall: how far past the ramp's edge it reaches at its start and at least (the wall
 * itself takes 0.6), the lane beside keeps `lane`, it changes by at most `ease` a meter, comes out from under the wall
 * at `start` a meter, and goes back under the bridge over its last `end` m.
 */
export const WALL_CURB = { wide: 0.85, least: 0.62, lane: 3.1, ease: 0.03, start: 0.35, end: 12 };
/** A low ramp from `a` to `b` (its lower end first or last) with its walls and the curb along them. `beside`: the streets next to it. */
function wallStrip(st: Street, a: number, b: number, beside: Inside): { wall: Rings; curb: Rings } {
  const at = st.line.stations(a, b, 1);
  const up = heightIn(st.z, a) < heightIn(st.z, b);
  const side = (edge: typeof leftEdge, out: 1 | -1): { thin: P[]; all: P[] } => {
    /** The ramp's edge, counted outwards. */
    const wall = at.map((s) => out * edge(st, s));
    const own = (i: number) => wall[i] - roomAt(st, at[i]);
    // One even line along it, straight past where the ramp gets wider higher up.
    const pts = at.map((s, i): P => [s, wall[i] + WALL_CURB.least]);
    pts[up ? 0 : pts.length - 1][1] = own(up ? 0 : at.length - 1) + WALL_CURB.wide;
    const hull: P[] = [];
    for (const q of pts) { while (hull.length > 1) { const [m, n] = [hull[hull.length - 2], hull[hull.length - 1]]; if ((n[0] - m[0]) * (q[1] - m[1]) - (n[1] - m[1]) * (q[0] - m[0]) >= 0) hull.pop(); else break; } hull.push(q); }
    const over = (s: number) => { let k = 1; while (k < hull.length - 1 && hull[k][0] < s) k++; const [m, n] = [hull[k - 1], hull[k]]; return m[1] + ((n[1] - m[1]) * (s - m[0])) / (n[0] - m[0] || 1); };
    // The lane beside it comes first.
    const most = at.map((s, i) => { let w = 0; while (w < WALL_CURB.lane + 2 && beside.has(st.line.point(s, out * (wall[i] + 0.2 + w)))) w += 0.1; return w < 0.15 || w > WALL_CURB.lane + 1.9 ? Infinity : wall[i] + Math.max(0.15, w + 0.2 - WALL_CURB.lane); });
    const all = at.map((s, i) => {
      let x = over(s);
      for (let k = 0; k < at.length; k++) x = Math.min(x, most[k] + WALL_CURB.ease * Math.abs(at[k] - s));
      const [low, high] = up ? [s - a, b - s] : [b - s, s - a];
      x = Math.min(x, wall[i] + 0.15 + WALL_CURB.start * low);
      const t = smooth(1 - high / WALL_CURB.end);
      return x + (wall[i] - 0.5 - x) * t;
    });
    return { all: all.map((x, i) => st.line.point(at[i], out * x)), thin: all.map((x, i) => st.line.point(at[i], out * Math.min(x, wall[i] + 0.15))) };
  };
  const [l, r] = [side(leftEdge, 1), side(rightEdge, -1)];
  const ring = (q: P[]) => union([area([q]) < 0 ? q.reverse() : q]);
  return { wall: ring([...l.thin, ...r.thin.reverse()]), curb: ring([...l.all, ...r.all.reverse()]) };
}
/** From this height (m) on there's room for a car under a ramp. */
const UNDER = 4;
/** Where a street's asphalt lies: on the ground, and on under its ramps till they're `APRON` up. */
export function grounded(st: Street): [number, number][] {
  if (!st.raised.length) return [[0, st.line.long]];
  const runs: [number, number][] = [];
  let from: number | null = null;
  for (let s = 0; ; s = Math.min(st.line.long, s + 0.5)) {
    const low = Math.abs(heightIn(st.z, s)) < APRON;
    if (low && from === null) from = s;
    if ((!low || s >= st.line.long) && from !== null) { if (s - from > 1) runs.push([from, s]); from = null; }
    if (s >= st.line.long) return runs;
  }
}

/** The open lines' parts outside (or inside) the shapes. */
export function cutLines(lines: P[][], shapes: Rings, inside = false): P[][] {
  if (!lines.length) return [];
  const c = new ClipperD(3);
  c.addOpenSubjectPaths(to(lines) as never);
  if (shapes.length) c.addClipPaths(to(shapes) as never);
  const open: { x: number; y: number }[][] = [];
  c.execute(inside ? ClipType.Intersection : ClipType.Difference, FillRule.NonZero, new PolyTreeD(), open as never);
  return from(open);
}

/** `fixed`: the bands of roads built elsewhere (C5): corners round into them, no sidewalk runs over them. */
export function surface(list: Street[], fixed: { p: P[]; w: number }[] = [], patch: { p: P[]; w: number }[] = [], tapers: P[][] = []) {
  const ribbon = ({ p, w }: { p: P[]; w: number }) => { const l = new Line(p); const s = l.stations(0, l.long, 20); return [...s.map((e) => l.point(e, w / 2)), ...s.map((e) => l.point(e, -w / 2)).reverse()]; };
  const bands = new Map<number, Rings>();
  for (const st of list) {
    const runs = st.loop ? [[0, st.line.long / 2 + 1], [st.line.long / 2 - 1, st.line.long]] as [number, number][] : grounded(st);
    bands.set(st.id, union(runs.flatMap(([a, b]) => band(st, a, b))));
  }
  const patches = union(patch.map(ribbon));
  const joined = union(patches, tapers);
  // Beside a ramp too low to drive under (its deck is 1.2 m deep), the street ends at a curb along the ramp's wall.
  const lowDecks = union(list.filter((st) => st.raised.length).flatMap((st) => {
    const next = union(list.flatMap((o) => (o === st ? [] : bands.get(o.id)!)));
    const beside = new Inside(next);
    const out: Rings = [];
    let from: number | null = null;
    for (let s = 0; s <= st.line.long + 1; s += 1) {
      const h = s <= st.line.long ? heightIn(st.z, s) : 0;
      const low = h > APRON && h < UNDER;
      if (low && from === null) from = s;
      if (low || from === null) continue;
      if (s - 1 - from > 3) { const strip = wallStrip(st, from, s - 1, beside); out.push(...strip.wall, ...both(strip.curb, grow(next, 0.05))); }
      from = null;
    }
    return out;
  }));
  const others: Rings = minus(union(fixed.map(ribbon)), patches);
  // Corners: only from the two streets that make them, so a strip beside is never filled.
  const at = new Map<string, Street[]>();
  for (const st of list) for (const n of st.nodes) { const l = at.get(n.key) ?? []; if (!l.includes(st)) at.set(n.key, [...l, st]); }
  // A street that ends at one running through ends at that one's far curb, whatever angle it comes in at.
  for (const [k, l] of at) for (const st of l) {
    const n = st.nodes.find((e) => e.key === k)!;
    if (st.loop || (n.s > 0.5 && n.s < st.line.long - 0.5) || st.raised.some(([a, b]) => n.s > a - 1 && n.s < b + 1)) continue;
    for (const on of l) {
      const m = on.nodes.find((e) => e.key === k)!;
      if (on === st || on.cls === 'service' || (!on.loop && (m.s < 6 || m.s > on.line.long - 6))) continue;
      const from = on.line.find(st.line.point(n.s < 1 ? Math.min(16, st.line.long) : Math.max(0, st.line.long - 16)));
      if (Math.abs(from.o) < 5) continue;
      const wide = leftEdge(st, n.s) - rightEdge(st, n.s) + 14;
      const [edge, out] = from.o > 0 ? [rightEdge, -1] as const : [leftEdge, 1] as const;
      const spots = Array.from({ length: 13 }, (_, i) => m.s + wide * (i / 6 - 1)).map((e) => (on.loop ? (e + on.line.long) % on.line.long : e)).filter((e) => e >= 0 && e <= on.line.long);
      const quads = spots.slice(1).flatMap((e, i): Rings => { const d = spots[i]; if (Math.abs(e - d) > wide) return []; const q = [on.line.point(d, edge(on, d)), on.line.point(e, edge(on, e)), on.line.point(e, edge(on, e) + out * 24), on.line.point(d, edge(on, d) + out * 24)]; const a = area([q]); return Math.abs(a) < 0.01 ? [] : [a > 0 ? q : q.reverse()]; });
      // Only this end of it: a street that comes back elsewhere keeps that part.
      const tip = band(st, n.s < 1 ? 0 : Math.max(0, st.line.long - 24), n.s < 1 ? Math.min(24, st.line.long) : st.line.long);
      const rest = minus(bands.get(st.id)!, tip);
      bands.set(st.id, union(rest, minus(tip, union(quads))));
    }
  }
  const fills: Rings = [];
  const flares: Rings = [];
  const drives: Rings = [];
  for (const [k, l] of at) {
    if (l.length < 2) continue;
    for (let i = 0; i < l.length; i++) for (let j = i + 1; j < l.length; j++) {
      const [a, b] = [l[i], l[j]];
      const [sa, sb] = [a, b].map((s) => s.nodes.find((n) => n.key === k)!.s);
      const t = Math.abs(turnOf(a.line.heading(sa), b.line.heading(sb)));
      if (Math.min(t, Math.PI - t) < 0.42) continue;
      const R = corner(a, b);
      const c = a.line.point(sa);
      const zone = disc(c, Math.max(a.parts[0].w, b.parts[0].w) * 1.6 + R * 3);
      const two = union(both(bands.get(a.id)!, zone), both(bands.get(b.id)!, zone));
      // By a middle strip the corner is only as round as the strip is wide.
      const strip = (q: P[]) => [a, b].some((s) => { if (!s.lean) return false; const m: P = [q.reduce((e, p) => e + p[0], 0) / q.length, q.reduce((e, p) => e + p[1], 0) / q.length]; return s.line.find(m).o > s.lean / 2; });
      const got = minus(close(two, R), two).filter((q) => Math.abs(area([q])) > 0.05 && !strip(q));
      (a.cls === 'service' || b.cls === 'service' ? drives : fills).push(...got);
    }
  }
  // Where streets end into each other, a round end closes the outer corner. Not where one runs through: its own edge does.
  for (const [k, l] of at) {
    const ends = l.flatMap((st) => { const n = st.nodes.find((e) => e.key === k)!; return !st.loop && (n.s < 0.5 || n.s > st.line.long - 0.5) ? [{ st, s: n.s, h: st.line.heading(n.s) + (n.s < 0.5 ? 0 : Math.PI), r: (leftEdge(st, n.s) - rightEdge(st, n.s)) / 2 }] : []; });
    const on = (a: (typeof ends)[0], b: (typeof ends)[0]) => Math.abs(turnOf(a.h + Math.PI, b.h)) < 0.42;
    // Straight on into a narrower one: it gets narrower over a stretch, not at once.
    for (const e of ends) for (const o of ends) if (e !== o && e.st.cls !== 'service' && on(e, o) && (o.st.cls !== 'service' || Math.abs(e.r - o.r) < 1.5)) {
      const run = Math.min(o.st.cls === 'service' ? 10 : 26, o.st.line.long * 0.5);
      const way = o.s < 0.5 ? 1 : -1;
      const sides = ([leftEdge, rightEdge] as const).map((f) => { const q = e.st.line.point(e.s, f(e.st, e.s)); const h = o.st.line.heading(o.s); const c = o.st.line.point(o.s); return -(q[0] - c[0]) * Math.sin(h) + (q[1] - c[1]) * Math.cos(h); }).sort((x, y) => y - x);
      if (run < (o.st.cls === 'service' ? 5 : 8) || Math.abs(sides[0]) > 30 || Math.abs(sides[1]) > 30) continue;
      const steps = Array.from({ length: 9 }, (_, i) => i / 8);
      const line = (k: 0 | 1) => steps.map((t) => { const at = o.s + way * t * run; const own = (k ? rightEdge : leftEdge)(o.st, at); return o.st.line.point(at, (k ? Math.min : Math.max)(own, sides[k] + (own - sides[k]) * smooth(t))); });
      // From a bit inside the wider one: the two may not end quite square to each other.
      const h = o.st.line.heading(o.s);
      const inside = (p: P): P => [p[0] - way * 0.5 * Math.cos(h), p[1] - way * 0.5 * Math.sin(h)];
      const [l0, l1] = [line(0), line(1)];
      const q = [inside(l0[0]), ...l0, ...l1.reverse()]; q.push(inside(l1[l1.length - 1]));
      if (area([q]) < 0) q.reverse();
      (o.st.cls === 'service' ? drives : flares).push(q);
    }
    if (ends.length < 2 || ends.length < l.filter((st) => st.cls !== 'service').length) continue;
    for (const e of ends) {
      const same = ends.filter((o) => o !== e && RANK[o.st.cls] === RANK[e.st.cls]);
      if (!same.length || same.some((a) => same.some((b) => b !== a && on(a, b)))) continue;
      const r = Math.min(e.r, Math.max(...same.map((o) => o.r)));
      (e.st.cls === 'service' ? drives : fills).push(...disc(e.st.line.point(e.s, (leftEdge(e.st, e.s) + rightEdge(e.st, e.s)) / 2), r));
    }
  }
  const streets = list.filter((s) => s.cls !== 'service');
  // Islands too small to stand on are only in the way.
  const long = (q: P[]) => Math.max(...q.map((p) => dist(p, q[0])));
  const free = minus(minus(close(union(union(streets.flatMap((s) => bands.get(s.id)!), union(joined, flares)), fills), 1.05), others), lowDecks);
  // What's left between a ramp and the curb is no lane if no car fits.
  const plain = minus(free, both(minus(free, grow(grow(free, -1.35), 1.4)), grow(lowDecks, 5))).filter((q) => { const a = area([q]); return a > 120 || a < -90 || (a < -14 && long(q) > 16); }); // nor scraps of asphalt left over beside another road
  const side = union(list.filter((s) => s.cls === 'service').flatMap((s) => bands.get(s.id)!), drives);
  // No square corners: the land's inside a bend, the asphalt's where a street ends.
  const ease = (r: Rings) => union(r, minus(grow(landCorners(union(r, others), ROUND.land), 0.06), others));
  // Twice: what the first time leaves of a thin bit of land is a corner by then.
  const eased = ease(ease(plain));
  const trimmed = minus(eased, roadCorners(union(union(eased, side), others), ROUND.road));
  // Without the hairs cutting and joining leaves.
  const fast = new Inside(grow(union(others, lowDecks), 0.6));
  const smoothed = lean(gentle(lean(minus(grow(grow(grow(trimmed, 0.15), -0.3), 0.15), others), 0.05), (p) => fast.has(p)), 0.01);
  // Right up to the roads built elsewhere: no sliver of land between their asphalt and ours.
  const main = rounder(lean(minus(union(smoothed, minus(both(close(union(smoothed, others), 0.4), grow(others, 0.8)), others)), others), 0.01).filter((q) => { const a = area([q]); return a > 120 || a < 0; }), (p) => fast.has(p));
  const nearSide = squares(side);
  // Only what belongs to a driveway, not crumbs the rounding leaves along the streets.
  const drive = lean(group2(minus(minus(close(union(main, side), 0.5), others), main)).filter((q) => area(q) > 0.5 && area(both(grow(q, 0.2), union(nearSide(boxOf(q))))) > 0.4).flat());
  const all = union(main, drive);
  // Alleys have narrow sidewalks, the rest wide ones.
  const alleys = streets.filter((s) => s.small).flatMap((s) => bands.get(s.id)!);
  const wide = streets.filter((s) => !s.small).flatMap((s) => bands.get(s.id)!);
  const near = union(both(grow(union(wide), 3.2), grow(main, 3.2)), both(grow(union(alleys), SMALL_WALK), grow(main, SMALL_WALK)));
  const corners = both(grow(union(fills), 3.2), grow(main, 1.5));
  // Its back without the spikes and slits two streets' strips leave where they meet.
  const back = grow(grow(grow(union(near, corners), 0.4), -0.8), 0.4);
  const walk = group2(minus(lean(back), union(all, others))).filter((q) => area(q) > 8).flat();
  return { bands, main, side: drive, all, walk, alleys: union(alleys), others };
}

/** Fast "is it inside" for a set of rings. */
export class Inside {
  private rows = new Map<number, [P, P][]>();
  constructor(r: Rings) { for (const q of r) for (let i = 0; i < q.length; i++) { const [a, b] = [q[i], q[(i + 1) % q.length]]; for (let y = Math.floor(Math.min(a[1], b[1]) / 4); y <= Math.floor(Math.max(a[1], b[1]) / 4); y++) { const l = this.rows.get(y); if (l) l.push([a, b]); else this.rows.set(y, [[a, b]]); } } }
  has(p: P): boolean { let n = false; for (const [a, b] of this.rows.get(Math.floor(p[1] / 4)) ?? []) if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) n = !n; return n; }
}
export { dist };
