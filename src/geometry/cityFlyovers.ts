/**
 * Every flyover of the city built like C5's (c5Works.ts): the same hollow beam with sloped sides, the same parapet
 * with its rail, the same round columns with a widening cap, in the same concrete. The shapes follow the road's own
 * width, and grow in where a ramp leaves the ground.
 */
import type { MapData, Pillar, Point, Road } from '../map/types';
import { unpack } from '../map/streets';
import { endIsland, GIRDER, PARA, PARAPET, LOW_PARAPET, pier, STEEL } from './c5Works';
import { rgb, thin, type Civil, type P2, type P3 } from './civil';
import { Line } from './line';
import type { RGB } from './meshBuilder';
import { pointInRing } from './polygon';
import { curbGrowth, DECK_CURB, DECKS, deckJoins, dedupeWithZ, DECK_RAIL_END, DECK_RAIL_FROM, DECK_SIDES_FROM, halfOf, railHeight, withRailEnds } from './road';

const TOP = 0.2;
/** Lower than this (m) a ramp stands on walls. */
const OPEN = 2.4;
/** C5's beam is made for this half width; how much of the parapet stands outside the asphalt. */
const [HALF, OUT] = [4.75, 0.55];
/** The black and white paint at a barrier's start: each stripe (twice that on Low), and all of it (m). */
const STRIPE = { each: 0.6, long: 4.8 };
const [DARK, LIGHT] = ['#55534d', '#e6e2d6'];

/** Which flyover each column carries. */
export function carriedBy(map: Pick<MapData, 'roads' | 'pillars'>): Map<Pillar, { w: number; h: number; mid: Point }> {
  const out = new Map<Pillar, { w: number; h: number; mid: Point }>();
  const decks = map.roads.filter((r) => r.z && !r.part && r.cls !== 'path' && r.points.length > 1 && Math.max(...r.z) > 1.5).map((r) => ({ r, line: new Line(r.points) }));
  for (const p of map.pillars ?? []) {
    if (p.size < 1.5) continue;
    let best: { d: number; r: Road; s: number; line: Line } | null = null;
    for (const { r, line } of decks) { const f = line.find(p.cap ?? p.p); if (f.d < r.w && (!best || f.d < best.d)) best = { d: f.d, r, s: f.s, line }; }
    if (!best) continue;
    const mid = best.line.point(best.s);
    const half = halfOf(best.r);
    out.set(p, { w: 2 * (typeof half === 'number' ? half : half(mid)), h: best.line.heading(best.s), mid });
  }
  return out;
}

export function cityFlyovers(c: Civil, map: MapData, lite: boolean) {
  const joins = deckJoins(map.roads);
  // A wall that starts out on the asphalt, with no island of its own yet (pipeline/roads/gores.ts).
  const noses = (map.streets?.noses ?? []).map((n) => unpack(n.p));
  const asphalt = [...(map.streets?.main ?? []), ...(map.streets?.side ?? [])].map((q) => { const rings = q.map((r) => unpack(r)); const xs = rings[0].map((p) => p[0]); const ys = rings[0].map((p) => p[1]); return { rings, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }; });
  const on = (p: Point) => asphalt.some(({ rings, box }) => p[0] > box[0] && p[0] < box[2] && p[1] > box[1] && p[1] < box[3] && pointInRing(p, rings[0]) && !rings.slice(1).some((h) => pointInRing(p, h)));
  const bare = (p: Point) => on(p) && !noses.some((n) => n.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 5));
  for (const r of map.roads) if (r.z && !r.part && r.cls !== 'path' && Math.max(...r.z) >= DECK_SIDES_FROM) flyover(c, r, joins.get(r.id), lite, bare);
  const n = lite ? 8 : 14;
  for (const [p, on] of carriedBy(map)) {
    const top = p.top;
    // A round island round the foot of those standing in the road.
    if (p.curb) c.loft('cast', [c.ring(p.p[0], p.p[1], 0, 1.4, n), c.ring(p.p[0], p.p[1], 0.44, 1.4, n), c.ring(p.p[0], p.p[1], 0.5, 1.32, n)], '#d2d0c8');
    if (top < 2.4) { c.loft('cast', [c.ring(p.p[0], p.p[1], 0, 0.9, n), c.ring(p.p[0], p.p[1], top + 0.1, 0.9, n)], '#e2e0d8', false, false, true); continue; }
    if (!p.cap) { pier(c, p.p[0], p.p[1], 0, top, 0.72, on.h + Math.PI / 2, Math.max(1.05, on.w * 0.25), 1.5); continue; }
    // Beside the deck: a beam from a column to under its far side, as over C5's covered lane.
    const [dx, dy] = [on.mid[0] - p.p[0], on.mid[1] - p.p[1]];
    const l = Math.hypot(dx, dy) || 1;
    const far = on.w * 0.3;
    c.sweep('cast', [[p.p[0] - (dx / l) * 0.9, p.p[1] - (dy / l) * 0.9, top], [on.mid[0] + (dx / l) * far, on.mid[1] + (dy / l) * far, top]], [[-0.7, -1.2], [-0.7, 0], [0.7, 0], [0.7, -1.2]], { closed: true, color: '#e2e0d8' });
    c.loft('cast', [c.ring(p.p[0], p.p[1], 0, 0.72, n), c.ring(p.p[0], p.p[1], top - 1.1, 0.72, n)], '#e2e0d8', false, false, true);
  }
}

/** A face seen from both sides. */
function both(c: Civil, a: P3, b: P3, d: P3, color: RGB) {
  c.quad('cast', a, b, d, d, [[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]], color);
  c.quad('cast', a, d, b, b, [[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]], color);
}

/** Points where a barrier's painted stripes change, on from where it starts. */
function stripes(path: P3[], each: number) {
  const low = (p: P3) => p[2] - TOP <= DECK_RAIL_FROM + 0.001;
  const starts = path.flatMap((p, i) => (Math.abs(p[2] - TOP - DECK_RAIL_FROM) < 0.001 ? [1, -1].filter((d) => path[i + d] && !low(path[i + d])).map((d) => ({ p, d })) : []));
  for (const { p, d } of starts) {
    let [i, walked, want] = [path.indexOf(p), 0, each];
    while (path[i + d] && want < STRIPE.long + 0.01) {
      const [a, b] = [path[i], path[i + d]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (walked + l < want + 0.02) { walked += l; i += d; if (Math.abs(walked - want) < 0.03) want += each; continue; }
      const t = (want - walked) / l;
      const q: P3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      path.splice(d > 0 ? i + 1 : i, 0, q);
      if (d > 0) i += 1;
      walked = want;
      want += each;
    }
  }
}

function flyover(c: Civil, r: Road, join: { before?: Point; after?: Point } | undefined, lite: boolean, bare: (p: Point) => boolean) {
  const once = dedupeWithZ(r.points, r.z!);
  if (once.pts.length < 2) return;
  const { pts, zs } = withRailEnds(once.pts, once.zs);
  const whole = pts.map((p, i): P3 => [p[0], p[1], zs[i] + TOP]);
  const kept = new Set(thin(whole, lite ? 0.09 : 0.03));
  const few = whole.filter((p, i) => kept.has(p) || p[2] < 3.2 || i === 0 || i === whole.length - 1);
  // In pieces short enough to follow the hills (C5Works.tsx moves each corner up by the ground there).
  const path = few.flatMap((p, i): P3[] => { const q = few[i + 1]; if (!q) return [p]; const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 14)); return Array.from({ length: n }, (_, k): P3 => [0, 1, 2].map((e) => p[e] + ((q[e] - p[e]) * k) / n) as P3); });
  const each = lite ? STRIPE.each * 2 : STRIPE.each;
  stripes(path, each);
  // The way across at each point; at an end that runs on into the next piece, halfway to that one's.
  const right = path.map((_, i): P2 => {
    const [a, b] = [i ? path[i - 1] : join?.before ?? path[0], i < path.length - 1 ? path[i + 1] : join?.after ?? path[i]];
    const unit = (x: number, y: number): P2 => { const l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
    const p = path[i];
    const [u, v] = [unit(p[0] - a[0], p[1] - a[1]), unit(b[0] - p[0], b[1] - p[1])];
    const s = unit(u[0] + v[0], u[1] + v[1]);
    const k = 1 / Math.max(0.6, Math.abs(s[0] * (u[0] || v[0]) + s[1] * (u[1] || v[1])));
    return [s[1] * k, -s[0] * k];
  });
  const at = [0];
  for (let i = 1; i < path.length; i++) at.push(at[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  const of = halfOf(r);
  const halves = path.map((p) => (typeof of === 'number' ? of : of([p[0], p[1]])));
  const z = (i: number) => path[i][2] - TOP;
  const grown = curbGrowth(path.map((p) => [p[0], p[1]]), path.map((_, i) => z(i)));
  /** Does a piece carry a barrier? It starts at once, with its end block. */
  const up = (i: number) => i >= 0 && i + 1 < path.length && Math.max(z(i), z(i + 1)) > DECK_RAIL_FROM + 0.001;
  /** How much of the barrier's height there is. */
  const f = (i: number) => DECK_RAIL_END + (1 - DECK_RAIL_END) * railHeight(z(i), 1);
  const ends = path.flatMap((_, i) => (Math.abs(z(i) - DECK_RAIL_FROM) < 0.001 && up(i) !== up(i - 1) ? [at[i]] : []));
  /** A barrier's first meters are painted black and white. */
  const striped = (i: number): RGB | null => { const m = (at[i] + at[i + 1]) / 2; const d = Math.min(...ends.map((e) => Math.abs(e - m))); return d < STRIPE.long ? rgb(Math.floor(d / each) % 2 ? LIGHT : DARK) : null; };
  const spot = (i: number, o: number, up: number): P3 => [path[i][0] + right[i][0] * o, path[i][1] + right[i][1] * o, path[i][2] + up];
  /** A cross-section along the piece from i to i + 1, given at each end. */
  const skin = (i: number, one: P2[], two: P2[], color: RGB) => {
    // Which way round it runs tells which side is out.
    const area = (l: P2[]) => l.reduce((m, q, k) => { const e = l[(k + 1) % l.length]; return m + q[0] * e[1] - e[0] * q[1]; }, 0);
    const out = area(one) + area(two) > 0 ? 1 : -1;
    let v = 0;
    for (let k = 0; k + 1 < one.length; k++) {
      const [a, b, d, e] = [one[k], one[k + 1], two[k + 1], two[k]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 0.002 && Math.hypot(d[0] - e[0], d[1] - e[1]) < 0.002) continue;
      // The way it faces: out of the shape.
      const [p, q] = l < 0.002 ? [e, d] : [a, b];
      const [x, y] = [(q[1] - p[1]) * out, (p[0] - q[0]) * out];
      const w = Math.hypot(x, y) || 1;
      const n = (o: number): P3 => { const t = Math.hypot(...right[o]) || 1; return [(right[o][0] / t) * (x / w), (right[o][1] / t) * (x / w), y / w]; };
      c.quad('cast', spot(i, ...a), spot(i + 1, ...e), spot(i + 1, ...d), spot(i, ...b), [[at[i], v], [at[i + 1], v], [at[i + 1], v + l], [at[i], v + l]], color, [n(i), n(i + 1), n(i + 1), n(i)]);
      v += l;
    }
  };
  // The beam, as wide as this road, as deep as the map leaves room for under it.
  const shape = lite ? GIRDER.filter((_, k) => [1, 3, 5, 6, 8, 10].includes(k)) : GIRDER.slice(1, -1);
  const beam = (i: number): P2[] => shape.map(([x, y]): P2 => [x * ((halves[i] + OUT) / HALF), (y * (DECKS.drive.depth + TOP)) / 1.62]);
  const wall = lite ? LOW_PARAPET : PARAPET;
  // Without its underside: that stands on the beam.
  const barrier = (i: number, side: number): P2[] => (lite ? wall : wall.slice(1)).map(([x, y]): P2 => [side * (halves[i] + x + 0.5), y < 0 ? y : y * f(i)]);
  for (let i = 0; i + 1 < path.length; i++) {
    const [a, b] = [z(i), z(i + 1)];
    if (Math.max(a, b) < DECK_SIDES_FROM) continue;
    const open = Math.min(a, b) >= OPEN;
    const on = up(i);
    if (open) skin(i, [[halves[i] + OUT, 0], ...beam(i).reverse(), [-halves[i] - OUT, 0]], [[halves[i + 1] + OUT, 0], ...beam(i + 1).reverse(), [-halves[i + 1] - OUT, 0]], rgb('#dedbd1'));
    const paint = striped(i);
    for (const s of [1, -1]) {
      if (!open) {
        const [out, foot, deep] = on ? [OUT, OUT - 0.14, 0.24] : [0, 0, 0.06];
        if (on) { const edge = (j: number): P2[] => [[s * halves[j], -0.01], [s * (halves[j] + out), -0.01], [s * (halves[j] + out), -deep], [s * (halves[j] + foot), -deep]]; skin(i, edge(i), edge(i + 1), rgb('#dedbd1')); }
        const o = (j: number) => s * (halves[j] + foot);
        c.strip('wall', [spot(i, o(i), -path[i][2] - 0.1), spot(i + 1, o(i + 1), -path[i + 1][2] - 0.1)], [spot(i, o(i), 0.04 - deep), spot(i + 1, o(i + 1), 0.04 - deep)], { fit: true, from: at[i], color: '#ebe7dd' });
      }
      if (on) skin(i, barrier(i, s), barrier(i + 1, s), paint ?? rgb(PARA));
      // The curb along its foot.
      if (on && grown[i] + grown[i + 1] > 0) { const curb = (j: number): P2[] => { const [w, h] = [DECK_CURB.wide * grown[j], DECK_CURB.high * Math.min(1, 4 * grown[j]) + 0.015]; return [[s * (halves[j] - w), -0.02], ...(lite ? [] : [[s * (halves[j] - w + DECK_CURB.slant * grown[j]), h] as P2]), [s * (halves[j] + 0.03), h]]; }; skin(i, curb(i), curb(i + 1), rgb('#f6f4ec')); }
      // Its end, closed: the barrier's own shape, on a block down to the ground.
      for (const [e, starts] of [[i, !up(i - 1) && a <= DECK_RAIL_FROM + 0.001], [i + 1, !up(i + 1) && b <= DECK_RAIL_FROM + 0.001]] as const) if (on && starts) {
        const tops = barrier(e, s).filter(([, y]) => y > 0.02);
        {
          // Its island, where there's a lane right beside it.
          const o = path[e === i ? i + 1 : i];
          const l = Math.hypot(path[e][0] - o[0], path[e][1] - o[1]) || 1;
          const away: P2 = [(path[e][0] - o[0]) / l, (path[e][1] - o[1]) / l];
          const foot = spot(e, s * (halves[e] + 0.3), 0);
          const beside = spot(e, s * (halves[e] + 1.1), 0);
          if (bare([beside[0], beside[1]]) && bare([beside[0] + away[0] * 1.5, beside[1] + away[1] * 1.5])) endIsland(c, [foot[0], foot[1], TOP], away, 0.46);
        }
        const [x0, x1] = [Math.min(...tops.map(([x]) => x)), Math.max(...tops.map(([x]) => x))];
        const face = (p: P2[], color: RGB) => { for (let k = 1; k + 1 < p.length; k++) both(c, spot(e, ...p[0]), spot(e, ...p[k]), spot(e, ...p[k + 1]), color); };
        face([[x0, 0], ...(tops[0][0] - x0 < x1 - tops[0][0] ? tops : [...tops].reverse()), [x1, 0]], rgb(DARK));
        face([[x0, 0], [x1, 0], [x1, -path[e][2] - 0.1], [x0, -path[e][2] - 0.1]], rgb('#dedbd1'));
      }
    }
    // Where it opens up below, closed across.
    const next = i + 2 < path.length ? Math.min(z(i + 1), z(i + 2)) >= OPEN : open;
    if (next !== open) { const w = halves[i + 1] + OUT - 0.14; const y = path[i + 1][2]; c.quad('wall', spot(i + 1, -w, -y), spot(i + 1, w, -y), spot(i + 1, w, -0.24), spot(i + 1, -w, -0.24), [[0, 0], [2 * w, 0], [2 * w, 1], [0, 1]], rgb('#ebe7dd')); }
  }
  // The steel rail on top, where the parapet is whole.
  if (!lite) for (const s of [1, -1]) {
    for (let i = 0; i + 1 < path.length; i++) {
      if (!up(i) || Math.min(f(i), f(i + 1)) < 0.98) continue;
      c.bar('paint', spot(i, s * (halves[i] + 0.35), 1.14), spot(i + 1, s * (halves[i + 1] + 0.35), 1.14), 0.055, STEEL, 5);
      // Down into the concrete where the rail ends on a wall that goes on.
      for (const [e, o] of [[i, i - 1], [i + 1, i + 2]] as const) if (path[o] && !(up(Math.min(e, o)) && Math.min(f(e), f(o)) >= 0.98)) { const l = Math.hypot(path[o][0] - path[e][0], path[o][1] - path[e][1]) || 1; const t = Math.min(1, 0.7 / l); const [p, q] = [spot(e, s * (halves[e] + 0.35), 0), spot(o, s * (halves[o] + 0.35), 0)]; c.bar('paint', [p[0], p[1], p[2] + 1.14], [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t + 0.8], 0.055, STEEL, 5); }
      const n = Math.max(1, Math.round((at[i + 1] - at[i]) / 2.6));
      for (let k = 0; k < n; k++) { const [a, b] = [spot(i, s * (halves[i] + 0.35), 0), spot(i + 1, s * (halves[i + 1] + 0.35), 0)]; const t = (k + 0.5) / n; const q = [0, 1, 2].map((e) => a[e] + (b[e] - a[e]) * t); c.bar('paint', [q[0], q[1], q[2] + 0.84], [q[0], q[1], q[2] + 1.14], 0.045, STEEL, 4); }
    }
  }
}
