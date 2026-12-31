/**
 * Where a ramp leaves the road beside it, or joins it: the painted triangle in front of the nose, and the short dashes
 * where the lanes run side by side. All of it is measured along the road beside the ramp (`u`, meters along, and meters
 * across from its line), so it follows that road's curve:
 *
 *  - One side is the line of the lane next to the ramp, the other the ramp's own edge line. Widest at the nose, they
 *    close in a straight line into a point. Both move over a little for it, and back past the nose.
 *  - Up to the ramp's low edge the asphalt slopes from that line, so there's no step in it (`slope`).
 *  - Filled with V stripes from the island to where the two lines meet, all as thick and as far apart as each other.
 *  - Where an island begins before they meet nothing merges, so there's only a line to that island.
 *  - From the point on there's one line, broken in short dashes.
 *  - Every other line within reach of these ends there (`Gore.keep`).
 */
import { lerp, turnOf, type P } from '../../src/geometry/line';
import { DECK_CURB, DECK_RAIL_FROM } from '../../src/geometry/road';
import { NOSE_FOOT, STREET_Y } from '../../src/geometry/streets';
import type { Run, Stop } from './marks';
import { heightIn, leftEdge, rightEdge, roomAt, type Street } from './network';
import { APRON, type Inside } from './surface';

export const GORE = {
  /** The triangle's lines and the dashes' width (m). */
  line: 0.15, dash: 0.18,
  /** How wide it should be at the nose (m). The lane's line moves over for it as long as that lane keeps `lane`, and the ramp's by `inset` at most, `give` at least so it's on the ground before it leaves the ramp; if it's still under `narrow` it takes the next line. */
  wide: 2.3, narrow: 1.3, lane: 2.95, inset: 0.75, give: 0.6,
  /** Its length: this many meters for each meter of width, between these; and over how far those lines go back to their own places past the nose. */
  slope: 7, short: 12, long: 22, least: 8, ease: 42,
  /** Stripes: thickness, about how many fill a triangle, one every so many meters at least and at most, none where it's narrower than `room` (m). */
  stripe: 0.3, stripes: 8, every: [1.5, 2.4], room: 0.6,
  /** The island: how far it reaches past the nose, its distance from the painted lines, the narrowest it gets, and how far in from the ramp's edge its walls stand on the lane's side (m). */
  isleOn: 7.6, isleClear: 0.42, isleLeast: 0.45, isleFront: 0.7, wallFoot: 0.36,
  /** Separators, on the island between its front and the wall: at most so many, one every so many meters, only where it's at least this wide (m). */
  blocks: 3, blockEvery: 1.75, blockRoom: 1.05,
  /** The nose: where the ramp is this high (m), its wall well visible. From there the asphalt beside it comes up to its edge over `climb` m, beginning `clear` m from the lane's line. Over `step` its own edge line stays on it. */
  nose: 0.48, step: 0.1, climb: 1.5, clear: 0.15,
  /** Over how far (m) a lane that ends at a merge is closed off. */
  ends: 34,
  /** An island this close past the nose (m) before the two meet: they don't merge there, so no triangle. */
  isle: 60,
  /** Past the point: the gap before the first dash, how far on they go (m), and one dash and its gap. */
  gap: 2, taper: 45, period: 4,
  /** An edge line's distance from the asphalt's edge (marks.ts MARK.edge). */
  edge: 0.32,
};

/** A line of its own: its points and their height, width (m), and how many dashes (0: no gaps). */
export interface Paint { p: P[]; z: number[]; w: number; n: number }
export interface Gore {
  lines: Paint[];
  /** Stripes: four corners each and their height, the long sides first to second and fourth to third. */
  hatch: { p: P[]; z: number[] }[];
  /** The asphalt sloping up to the ramp's edge: the points along the lane's line, those along the ramp's edge, and how high these are. */
  /** `under`: how many of its pieces from the start lie wholly under the island. */
  slope: { a: P[]; b: P[]; z: number[]; under: number } | null;
  /** The curb island round the wall's end: rows across it from behind to its front, each with the same eight points (foot, lip and back of the curb on the lane's side, the sidewalk's two, and the curb on the ramp's side), their heights over the street, and how high its top is in the middle, and whether it lies over the whole slope beside the ramp there. */
  isle: { p: P[][]; z: number[][]; top: (j: number) => number; covers: (j: number) => boolean } | null;
  /** The striped concrete blocks in a row from it on, and the sign on it where traffic has to choose a side. */
  blocks: { p: P; rot: number; z: number; tilt: P }[];
  sign: { p: P; rot: number; z: number } | null;
  /** The painted triangle and the island behind it, a little more: nothing is painted across it. */
  body: P[];
  /** No other line in here. */
  keep: P[][];
  /** For the search and the log. */
  ramp: number; beside: number; tip: P; nose: P; splits: boolean; wide: number; long: number;
}

/** The lanes' lines of a one-way street at a station, from its left edge to its right, both edge lines included. */
function lanesOf(st: Street, s: number): number[] {
  const part = st.parts.find((e) => s <= e.to) ?? st.parts[st.parts.length - 1];
  const lw = (part.w - 0.7) / part.lanes;
  const l = leftEdge(st, s);
  const top = (st.lean ?? part.w) / 2 - 0.35;
  return [l - GORE.edge, ...Array.from({ length: part.lanes - 1 }, (_, k) => top - (k + 1) * lw), rightEdge(st, s) + GORE.edge];
}

/** The runs without what lies inside the shapes; what's left of a broken line gets whole dashes again. */
export function outside(runs: Run[], streets: Map<number, Street>, shut: Inside, boxes: [number, number, number, number][]): Run[] {
  return runs.flatMap((r) => {
    const line = streets.get(r.st)!.line;
    const [a, b] = [line.point(r.a, r.o), line.point(r.b, r.o)];
    const [lo, hi]: P[] = [[Math.min(a[0], b[0]) - 60, Math.min(a[1], b[1]) - 60], [Math.max(a[0], b[0]) + 60, Math.max(a[1], b[1]) + 60]];
    if (!boxes.some((q) => q[0] < hi[0] && q[2] > lo[0] && q[1] < hi[1] && q[3] > lo[1])) return [r];
    const n = Math.max(1, Math.ceil((r.b - r.a) / 0.5));
    const parts: [number, number][] = [];
    let from: number | null = null;
    let cut = false;
    for (let i = 0; i <= n; i++) {
      const s = r.a + ((r.b - r.a) * i) / n;
      const free = !shut.has(line.point(s, r.o));
      if (!free) cut = true;
      if (free && from === null) from = s;
      if (from !== null && (!free || i === n)) { const to = free ? s : s - (r.b - r.a) / n; if (to - from >= 7) parts.push([from, to]); from = null; }
    }
    return cut ? parts.map(([c, d]) => ({ ...r, a: c, b: d, n: r.n ? Math.max(1, Math.round((d - c) / 8.4)) : 0 })) : [r];
  });
}

/** Every ramp's end on the ground, both its sides. */
export function gores(streets: Street[], main: Inside, stops: Map<number, Stop[]>, runs: Run[], shut: Inside): Gore[] {
  const out: Gore[] = [];
  const boxes = new Map(streets.map((q) => [q.id, q.line.p.reduce((b, [x, y]) => [Math.min(b[0], x - 25), Math.min(b[1], y - 25), Math.max(b[2], x + 25), Math.max(b[3], y + 25)], [Infinity, Infinity, -Infinity, -Infinity])]));
  for (const st of streets) {
    if (!st.oneway || st.loop) continue;
    // Where only these two meet there's no junction to stay clear of.
    const own = new Set(st.nodes.map((n) => n.key));
    for (const [a, b] of st.raised) for (const dir of [1, -1] as const) {
      // `dir`: the way up along the street. Its foot, and its nose where it's too high to drive onto from the side.
      const foot = dir > 0 ? a : b;
      if (foot < 0.6 || foot > st.line.long - 0.6) continue;
      let nose = foot;
      while (nose > a - 0.1 && nose < b + 0.1 && Math.abs(heightIn(st.z, nose)) < APRON) nose += dir * 0.5;
      if (nose <= a - 0.1 || nose >= b + 0.1 || heightIn(st.z, nose) < APRON) continue;
      for (const side of [1, -1] as const) {
        // Of its lanes: the room beside them (`SHOULDER`) begins further up.
        const edge = (s: number) => (side > 0 ? leftEdge(st, s) - roomAt(st, s) : rightEdge(st, s) + roomAt(st, s));
        const from = st.line.point(nose, edge(nose));
        let best: Gore | null = null;
        for (const on of streets) {
          const box = boxes.get(on.id)!;
          if (on === st || !on.oneway || on.loop || from[0] < box[0] || from[0] > box[2] || from[1] < box[1] || from[1] > box[3]) continue;
          const g = build(st, on, side, dir, nose, edge, main, (stops.get(on.id) ?? []).filter((m) => !m.at.every((k) => own.has(k))), runs, shut);
          if (g && (!best || g.wide * Math.min(30, g.long) > best.wide * Math.min(30, best.long))) best = g;
        }
        if (best) out.push(best);
      }
    }
  }
  return out;
}

function build(st: Street, on: Street, side: 1 | -1, dir: 1 | -1, nose: number, edge: (s: number) => number, main: Inside, stops: Stop[], runs: Run[], shut: Inside): Gore | null {
  const long = on.line.long;
  const start = on.line.find(st.line.point(nose, edge(nose)));
  if (start.s < 0.5 || start.s > long - 0.5 || start.d > 25) return null;
  if (Math.cos(turnOf(st.line.heading(nose), on.line.heading(start.s))) < 0.93) return null;
  if (Math.abs(heightIn(on.z, start.s)) > 0.3) return null;
  const mid = (s: number) => (leftEdge(on, s) + rightEdge(on, s)) / 2;
  /** Which side of it the ramp is on. */
  const q = Math.sign(on.line.find(st.line.point(nose, (leftEdge(st, nose) + rightEdge(st, nose)) / 2)).o - mid(start.s)) as 1 | -1;
  if (q !== -side) return null;
  const away = -dir;
  const at = (j: number) => start.s + away * j;
  const inOn = (j: number) => at(j) > 0.3 && at(j) < long - 0.3;
  const rim = (u: number) => (q > 0 ? leftEdge(on, u) : rightEdge(on, u));
  /** Its lines from the ramp's side on. */
  const linesAt = (u: number) => { const l = lanesOf(on, u); return q > 0 ? l : [...l].reverse(); };
  /** How far (m) a spot on it is outside the ramp's edge, and how high the ramp is there; null past the ramp's end. */
  const off = (p: P): { d: number; z: number; s: number } | null => {
    const f = st.line.find(p, undefined);
    if (f.s < 0.05 || f.s > st.line.long - 0.05) return null;
    return { d: (f.o - edge(f.s)) * side, z: heightIn(st.z, f.s), s: f.s };
  };

  // The nose: where the asphalt between the two begins, coming down along the ramp's wall or an island.
  let j0 = -1;
  for (let j = 0; j < 75 && inOn(j); j += 0.5) {
    const u = at(j);
    const e = off(on.line.point(u, rim(u)));
    if (!e) break;
    const m = e.d > 0.3 ? on.line.point(u, rim(u) + q * (e.d / 2)) : on.line.point(u, rim(u) - q * (Math.max(0, -e.d) + 0.4));
    // Where the ramp runs right against the lane there's little room for the slope up to it: then only where it's lower.
    const beside = e.d + GORE.edge + 0.9;
    const most = e.d < -1 ? GORE.nose : Math.max(0.15, Math.min(GORE.nose, 0.72 * beside - 0.38));
    if (!main.has(m) || e.z > most) { if (j0 >= 0) break; } else if (j0 < 0) j0 = j;
    if (j0 >= 0 && j - j0 > 6) break;
  }
  if (j0 < 0) return null;
  const u0 = at(j0);
  const e0 = off(on.line.point(u0, rim(u0)));
  if (!e0 || e0.d > 4.5) return null;

  // The lane's line on the other side: its road's edge line, or the first lane line clear of the ramp. What it's short of, the lane and the ramp give.
  const cand = linesAt(u0);
  let pick = -1;
  let [shift, inset] = [0, 0];
  for (let k = 0; k < cand.length - 1 && pick < 0; k++) {
    const wide = e0.d + (rim(u0) - cand[k]) * q + GORE.edge;
    const lane = Math.abs(cand[k + 1] - cand[k]);
    if (lane < GORE.lane) continue;
    const less = e0.z > 0.06 ? Math.max(GORE.give, Math.min(GORE.inset, GORE.wide - wide)) : 0;
    const more = Math.max(0, Math.min(GORE.wide - wide - less, lane - GORE.lane));
    if (wide + more + less >= GORE.narrow) [pick, shift, inset] = [k, more, less];
  }
  if (pick < 0) return null;
  // Where the road gets wider for the lanes that come in, the line stays between those and its own: it doesn't go out with the edge.
  const own0 = cand[pick];
  const base = (u: number) => { const l = linesAt(u); const o = l[Math.min(pick, l.length - 1)]; return away * (u - u0) > 0 && (o - own0) * q > 0 ? own0 : o; };
  /** From the lane's line in its own place to the ramp's edge line in its own; null past the ramp's end. */
  const natural = (j: number) => { const p = on.line.point(at(j), base(at(j))); const e = off(p); return e ? e.d + GORE.edge : null; };
  const wide0 = (natural(j0) ?? 0) + shift + inset;
  if (wide0 < GORE.narrow || wide0 > 6) return null;

  // Not over a junction or a line to wait at, nor past the end of the road beside it.
  let room = away > 0 ? long - u0 - 1 : u0 - 1;
  for (const m of stops) if (!m.pass) { if (u0 > m.a - 2 && u0 < m.b + 2) return null; const near = away > 0 ? m.a - 6 - u0 : u0 - (m.b + 6); if (near > -6) room = Math.min(room, Math.max(0, near)); }
  const run = Math.min(room, Math.max(GORE.short, Math.min(GORE.long, wide0 * GORE.slope)));
  if (run < GORE.least) return null;
  const part0 = (j: number, to: number) => Math.max(0, Math.min(1, (j - j0) / (to - j0)));
  // An island before they meet: nothing merges here. One line goes on from the ramp's edge to that island.
  let island = -1;
  for (let j = j0 + 1; j < j0 + GORE.isle && inOn(j); j += 0.5) { const n = natural(j); if (n === null || n < 0.9) break; if (!main.has(on.line.point(at(j), base(at(j)) + q * (n / 2)))) { island = j; break; } }
  if (island >= 0) {
    if (island - j0 < 4) return null;
    // From a little up the ramp, so it runs on from that line without a gap.
    const js = [j0 - 1.5, ...Array.from({ length: Math.ceil(island - j0) + 1 }, (_, i) => j0 + ((island - 0.6 - j0) * i) / Math.ceil(island - j0))];
    const o = (j: number) => { const t = part0(j, island); return base(at(j)) + q * (natural(j) ?? 0) * (1 - (t * t * (3 - 2 * t)) / 2); };
    const p = js.map((j) => on.line.point(at(j), o(j)));
    if (p.slice(1).some((e) => shut.has(e) || !main.has(e))) return null;
    const from = js.slice(1);
    const keep = [[...from.map((j) => on.line.point(at(j), o(j) + 1)), ...from.reverse().map((j) => on.line.point(at(j), o(j) - 1))]];
    return { lines: [{ p, z: p.map((e) => { const f = off(e); return f && f.d > -9 && f.d < 0.05 ? Math.max(0, f.z) : 0; }), w: GORE.line, n: 0 }], hatch: [], slope: null, isle: null, blocks: [], sign: null, body: [], keep, ramp: st.id, beside: on.id, tip: p[p.length - 1], nose: p[0], splits: dir > 0, wide: 0, long: island - j0 };
  }
  const part = (j: number) => Math.max(0, Math.min(1, (j - j0) / run));
  /** How far both lines are from their own places past the nose: a smooth way back. */
  const eased = (j: number) => { const t = Math.max(0, Math.min(1, (j0 - j) / GORE.ease)); return 1 - t * t * (3 - 2 * t); };
  const moved = (j: number) => (j < j0 ? eased(j) : 1 - part(j));
  const lane = (j: number) => base(at(j)) - q * shift * moved(j);
  /** The ramp's edge: how far from the lane's line, and how high. */
  const rampAt = (j: number) => { const e = off(on.line.point(at(j), lane(j))); return e ? { x: e.d, z: Math.max(0, e.z) } : { x: Infinity, z: 0 }; };
  const sloped = (rampAt(j0).x > 0.5) && rampAt(j0).z > 0.06;
  const plain = (j: number) => {
    const n = natural(j);
    if (j < j0) return (n ?? 0) + (shift + inset) * moved(j);
    const t = wide0 * (1 - part(j));
    if (n === null) return t;
    // The ramp keeps its lanes; and where its edge is a step the line stays on it.
    const most = Math.min(t, n + shift * moved(j) + inset);
    const e = off(on.line.point(at(j), base(at(j)) + q * n));
    return !sloped && e && e.z > GORE.step ? Math.max(most, n + shift * moved(j) - GORE.edge + 0.15) : most;
  };
  // Without the corner at the nose and the small bends where one of those limits takes over.
  const gap = (j: number) => { const w = Math.max(0, Math.min(1.3, (j - j0 + 9) / 4, (j0 + run - j) / 4)); if (w <= 0) return plain(j); let sum = 0; for (let k = -4; k <= 4; k++) sum += plain(j + k * w); return sum / 9; };
  let tip = j0;
  const last = j0 + run;
  while (tip < last && gap(tip) > 0.04) {
    const u = at(tip);
    if (tip < last - 1 && (!main.has(on.line.point(u, lane(tip) + q * 0.1)) || !main.has(on.line.point(u, lane(tip) + q * Math.max(0.1, gap(tip) - 0.1))))) return null;
    tip += 0.5;
  }
  if (tip - j0 < GORE.least || gap(tip) > 0.3) return null;
  // Not on a crossing or a line to wait at.
  for (let j = j0; j <= tip; j += 1) if ([0, 0.5, 1].some((t) => shut.has(on.line.point(at(j), lane(j) + q * gap(j) * t)))) return null;

  const steps = (from: number, to: number, step = 2) => { const n = Math.max(1, Math.ceil((to - from) / step)); return Array.from({ length: n + 1 }, (_, i) => from + ((to - from) * i) / n); };
  const spot = (j: number, x: number) => on.line.point(at(j), lane(j) + q * x);
  const { isleClear: clearOf } = GORE;
  // As far out as it's wide enough for a round front, not a thin tip.
  let front = j0 + Math.min(GORE.isleOn, (tip - j0) * 0.42);
  while (front > j0 + 0.8 && gap(front) - 2 * clearOf < GORE.isleFront) front -= 0.2;
  let foot = front;
  while (foot > j0 - 12 && inOn(foot) && rampAt(foot).z < DECK_RAIL_FROM) foot -= 0.1;
  const hasIsle = e0.z > 0.06 && gap(j0) - 2 * clearOf >= GORE.isleLeast && rampAt(foot).z >= DECK_RAIL_FROM && main.has(spot(j0, gap(j0) / 2));
  /** Where the slope begins, clear of the lane's line as long as there's room; beside an island under that, so its curb stands on level asphalt. */
  const clear = (x: number, j: number) => { const t = hasIsle ? Math.max(0, Math.min(1, 1 - (j - front) / 2)) : 0; return Math.min(GORE.clear + (GORE.isleClear + 0.06 - GORE.clear) * t, (0.4 + 0.2 * t) * Math.max(0, x)); };
  /** How high the asphalt lies `x` m from the lane's line: up the slope to the ramp's edge, and on the ramp as high as that. */
  const height = (j: number, x: number) => { const r = rampAt(j); if (r.z <= 0) return 0; if (x >= r.x - 0.01) return r.z; const from = clear(r.x, j); return sloped && x > from ? r.z * ((x - from) / (r.x - from)) * Math.max(0, Math.min(1, (j - j0 + 1) / GORE.climb)) : 0; };
  /** `x`: the line's distance from the lane's, where it lies on the ramp or the slope. */
  const line = (js: number[], o: (j: number) => number, w: number, n = 0, x: (j: number) => number = () => 0): Paint => ({ p: js.map((j) => on.line.point(at(j), o(j))), z: js.map((j) => height(j, x(j))), w, n });
  const lines: Paint[] = [];

  // Past the nose both go back to their own places: the lane's to the curb, or till there's a lane between it and the wall again; the ramp's to its edge.
  const room0 = away > 0 ? u0 - 1 : long - u0 - 1;
  const same = (r: Run, u: number) => r.st === on.id && Math.abs(r.o - base(u)) < 0.3 && u > r.a && u < r.b;
  let back = shift > 0.05 ? GORE.ease : 0;
  if (pick === 0) while (back < 80 && main.has(on.line.point(at(j0 - back), base(at(j0 - back)) + q * 0.55))) back += 1;
  else for (back = 1; back < 140 && back < room0; back += 1) { if (!main.has(on.line.point(at(j0 - back), lane(j0 - back) + q * 0.3))) break; if (back >= (shift > 0.05 ? GORE.ease : 1) && (natural(j0 - back) ?? 9) > GORE.lane && runs.some((r) => same(r, at(j0 - back)))) break; }
  back = Math.min(back, room0);
  /** From the lane's line to the curb along the ramp's wall, if there's one within a lane (m). */
  const toCurb = (j: number): number | null => { if (!inOn(j)) return null; let c = -1; while (c < 3 && main.has(on.line.point(at(j), lane(j) + q * c))) c += 0.02; return c < 3 ? c : null; };
  let foot0 = j0;
  // Where that curb has come over to the lane; or, with more room beside it, where it has settled.
  const till = (d: number) => { let j = j0; while (j > j0 - 30 && inOn(j - 1) && (toCurb(j) ?? 9) > d) j -= 0.5; return j; };
  foot0 = till(GORE.edge + 0.13);
  const wideBy = foot0 <= j0 - 29.5;
  if (wideBy) foot0 = till(2.4) - 4;
  /** It goes over to the curb from here on, over 9 m: before the curb if that's close by, else beside it. */
  const goes = wideBy ? foot0 : foot0 + 9;
  const walled = foot0 > j0 - 33 && inOn(foot0 - 8);
  // A whole lane between it and the wall that runs into the triangle ends before it: its line comes over from the wall.
  const shuts = dir < 0 && (natural(j0) ?? 0) > GORE.lane - 0.1;
  // Along that curb its own side line takes over.
  if (walled && !shuts) back = Math.min(room0, j0 - goes + 19);
  if (shuts) back = Math.min(GORE.ends, room0);
  const wallAt = shuts ? (toCurb(j0 - back) ?? natural(j0 - back) ?? GORE.lane) - GORE.edge : 0;
  const closing = (j: number) => { const t = Math.min(1, Math.max(0, (j0 - j) / back)); return j >= j0 || !shuts ? lane(j) : lane(j) + q * wallAt * t * t * (3 - 2 * t); };
  /** Beside the curb it keeps its distance from that, going over to it gently. */
  const push = walled && !shuts ? steps(j0 - back, Math.max(foot0, j0 - back + 1), 1).map((j) => ({ j, d: (toCurb(j) ?? 0) - GORE.edge })) : [];
  const over = (j: number) => {
    if (!push.length || j >= goes) return closing(j);
    const x = Math.max(0, Math.min(1, (j - j0 + back) / (Math.max(foot0, j0 - back + 1) - j0 + back))) * (push.length - 1);
    const i = Math.min(push.length - 2, Math.floor(x));
    const d = i < 0 ? push[0].d : push[i].d + (push[i + 1].d - push[i].d) * (x - i);
    const t = Math.max(0, Math.min(1, (goes - j) / 9));
    return closing(j) + q * d * t * t * (3 - 2 * t);
  };
  // A little further than the next line begins: one line for the eye.
  const more = 1.4;
  lines.push(line(steps(j0 - back - more, tip), over, GORE.line));
  const ramp = (j: number) => lane(j) + q * gap(j);
  const rise = e0.z > 0.06 ? Math.min(inset > 0.05 ? GORE.ease : 1, room0) : 0;
  lines.push(line(steps(j0 - rise - (rise > 1 ? more : 0), tip, 1), ramp, GORE.line, 0, (j) => gap(j) + GORE.line / 2));
  let slope: Gore['slope'] = null;
  if (sloped) { let far = j0; while (far < j0 + 60 && inOn(far + 1) && rampAt(far).z > 0.012 && rampAt(far).x > 0.04) far += 0.5; const js = steps(j0 - 1, far, 0.5); slope = { under: 0, a: js.map((j) => on.line.point(at(j), lane(j) + q * clear(rampAt(j).x, j))), b: js.map((j) => on.line.point(at(j), lane(j) + q * rampAt(j).x)), z: js.map((j) => height(j, rampAt(j).x - 0.02)) }; }

  // Stripes from the nose on, each arm from the middle to a line, its point towards the triangle's. Over the ramp's edge they step up with it.
  const hatch: Gore['hatch'] = [];
  // The island round the wall's end, inside the painted lines. Behind its front the wall stands in it, and both its sides
  // run out against the wall in a gentle curve, or join the sidewalk where there's one between the lane and the wall.
  const isle = hasIsle ? aroundWall() : null;
  if (slope && isle) while (slope.under < slope.a.length - 1 && isle.covers(j0 - 1 + (slope.under + 1) * 0.5)) slope.under++;
  function aroundWall(): NonNullable<Gore['isle']> {
    const smooth = (t: number) => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };
    const wall = rampAt(foot).x;
    /** The sidewalk's edge beside the wall, if there's one there. */
    const edge = (j: number): number | null => { const by = rampAt(j).x - 0.5; if (main.has(spot(j, by))) return null; for (let x = by; x > by - 3.5; x -= 0.04) if (main.has(spot(j, x))) return x + 0.04; return null; };
    let land = -Infinity;
    for (let j = foot + 1; j > foot - 14 && inOn(j - 6) && land < -1e9; j -= 0.5) if (edge(j) !== null) {
      // Past its round corner.
      let k = j;
      while (k > j - 6 && (edge(k) ?? 9) - (edge(k - 0.5) ?? 9) > 0.03) k -= 0.5;
      land = k - 0.5;
    }
    const joins = land > -1e9;
    let near = joins ? land : foot - Math.max(2.5, 3 * (wall - GORE.wallFoot - clearOf));
    const far = foot - Math.max(2.5, 4 * Math.abs(gap(foot) - clearOf - wall - DECK_CURB.wide));
    if (joins) near = Math.min(near, foot - 8 * Math.max(0, (edge(near) ?? 0) - clearOf));
    while (joins && near < land && edge(near) === null) near += 0.5;
    const from = joins ? Math.min(Math.max(near + 5, foot), front - 2) : foot + 0.5;
    const nearEnd = joins ? edge(near) ?? clearOf : 0;
    /** Its two edges, from the lane's line: on the lane's side, and on the ramp's. */
    const sideA = (j: number) => clearOf + ((joins ? nearEnd : rampAt(j).x - GORE.wallFoot) - clearOf) * smooth((from - j) / (from - near));
    // The ramp's own curb goes on from it (geometry/cityFlyovers.ts); then it's under that.
    const sideB = (j: number) => { const x = rampAt(j).x + DECK_CURB.wide - (DECK_CURB.wide + 0.06) * smooth((far - j) / 1.5); const t = smooth((foot - j) / (foot - far)); return t <= 0 ? gap(j) - clearOf : (gap(j) - clearOf) * (1 - t) + x * t; };
    const round = Math.max(0.15, (sideB(front) - sideA(front)) / 2);
    // In step with the asphalt that slopes up to the ramp, so neither pokes through the other.
    const first = j0 - 1 + Math.floor((Math.min(near, far - 0.8) + 0.2 - j0) / 0.5) * 0.5;
    const js = [...Array.from({ length: Math.max(0, Math.ceil((front - round - 0.05 - first) / 0.5)) }, (_, i) => first + i * 0.5), front - round, ...[0.92, 0.82, 0.7, 0.57, 0.44, 0.32, 0.21, 0.12, 0.05, 0].map((e) => front - round * e)];
    const cross = js.map((j) => { const [x, y] = [sideA(j), sideB(j)]; const u = Math.max(0, Math.min(1, (front - j) / round)); const h = ((y - x) / 2) * Math.sqrt(1 - (1 - u) ** 2); return { j, a: (x + y) / 2 - h, b: (x + y) / 2 + h, wide: y - x }; });
    /** The ground under it: as the asphalt lies in front of the wall; beside the wall the lane's on one side, the ramp's on the other. */
    const ground = (j: number, x: number, ramp: boolean) => {
      const r = rampAt(j);
      if (x >= r.x - 0.01) return r.z;
      // Where the asphalt slopes up to the ramp, that; else its own way up in front of the wall.
      const t = smooth((j - foot + 1.5) / 1.5);
      const own = r.z * Math.max(0, Math.min(1, (x - clearOf) / Math.max(0.1, r.x - clearOf)));
      return Math.max(height(j, x), own * t + (ramp ? r.z : 0) * (1 - t));
    };
    /** The same for its top on the lane's side: never under that, and even, so the paving has no creases where the asphalt starts to rise. */
    const even = (j: number, x: number) => {
      const r = rampAt(j).x;
      const by = (e: number) => ground(j + e, Math.min(x, r - 0.02) * (rampAt(j + e).x / r), false);
      const [around, high] = [[-1.2, -0.9, -0.6, -0.3, 0, 0.3, 0.6, 0.9, 1.2], new Map<number, number>()];
      const at1 = (e: number) => { const k = Math.round(e * 10); let v = high.get(k); if (v === undefined) { v = by(k / 10); high.set(k, v); } return v; };
      return around.reduce((sum, d) => sum + Math.max(...around.map((e) => at1(d + e))), 0) / around.length;
    };
    // Round its outline: `d` m in from the edge.
    const outline = [...cross.map((c): P => [c.j, c.a]), ...cross.slice(0, -1).reverse().map((c): P => [c.j, c.b])];
    const inward = (i: number, d: number): P => { const [p, n] = [outline[Math.max(0, i - 1)], outline[Math.min(outline.length - 1, i + 1)]]; const l = Math.hypot(n[0] - p[0], n[1] - p[1]) || 1; return [outline[i][0] - ((n[1] - p[1]) / l) * d, outline[i][1] + ((n[0] - p[0]) / l) * d]; };
    // A little over the sidewalk it joins, so that doesn't show through.
    const [rise, top] = [STREET_Y.curb - STREET_Y.road + 0.01, STREET_Y.walk - STREET_Y.road + 0.01];
    const rows = cross.map((c, i) => {
      const k = outline.length - 1 - i;
      const [lip, curb] = [Math.min(0.09, c.wide * 0.12), Math.min(0.28, c.wide * 0.33)];
      const [a1, a2, b1, b2] = [inward(i, lip), inward(i, curb), inward(k, lip), inward(k, curb)];
      const mid = (a2[0] + b2[0]) / 2;
      const inside = (x: number) => Math.max(Math.min(a2[1], b2[1]), Math.min(Math.max(a2[1], b2[1]), x));
      // It goes under the sidewalk it joins.
      const under = joins && c.j < near ? 0.05 * Math.min(1, (near - c.j) / 0.6) : 0;
      const put = ([j, x]: P, ramp: boolean, up: number) => ({ p: spot(j, x), z: (up > 0 && x < rampAt(j).x - 0.01 && (!ramp || j > foot + 0.1) ? even(j, x) : ground(j, x, ramp)) + up - (ramp ? 0 : under) });
      return [put([c.j, c.a], false, -NOSE_FOOT), put(a1, false, rise), put(a2, false, rise), put([mid, inside(rampAt(mid).x - GORE.wallFoot)], false, top), put([mid, inside(rampAt(mid).x)], true, top), put(b2, true, rise), put(b1, true, rise), put([c.j, c.b], true, -NOSE_FOOT)];
    });
    const covers = (j: number) => j <= front - round && sideA(j) < clear(rampAt(j).x, j) + 0.3 && sideB(j) > rampAt(j).x - 0.02;
    return { covers, p: rows.map((r) => r.map((e) => e.p)), z: rows.map((r) => r.map((e) => e.z)), top: (j) => { const x = gap(j) / 2; return (x < rampAt(j).x - 0.01 ? even(j, x) : ground(j, x, false)) + top; } };
  }
  const turned = (j: number) => { const [a, b] = [spot(j - 0.4, gap(j - 0.4) / 2), spot(j + 0.4, gap(j + 0.4) / 2)]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };
  const blocks: Gore['blocks'] = [];
  /** How wide the island is there, and how it lies: along its own top. */
  const isleWide = (j: number) => gap(j) - 2 * clearOf;
  const lying = (j: number) => { const rot = turned(j); const up = (isle!.top(j + 0.5) - isle!.top(j - 0.5)); return { rot, z: isle!.top(j), tilt: [Math.cos(rot) * up, Math.sin(rot) * up] as P }; };
  // Whole ones only: none hangs over the curb, or stands in the wall's end. The sign has its place in front of them.
  if (isle) for (let j = front - (dir > 0 ? 2.6 : 1.9); blocks.length < GORE.blocks && j > foot + 1.35; j -= GORE.blockEvery) if (Math.min(isleWide(j - 0.7), isleWide(j + 0.7)) >= GORE.blockRoom) blocks.push({ p: spot(j, gap(j) / 2), ...lying(j) });
  // The same on an island that starts further out, on level ground: a strip of sidewalk between the two.
  const onLand = (j: number, half: number) => inOn(j) && [-half, 0, half].every((x) => !main.has(spot(j, (natural(j) ?? 0) / 2 + shift * moved(j) / 2 + x)));
  const middle = (j: number) => spot(j, ((natural(j) ?? 0) + shift * moved(j)) / 2);
  const facing = (j: number) => { const [a, b] = [middle(j - 0.5), middle(j + 0.5)]; return Math.atan2(b[1] - a[1], b[0] - a[0]); };
  const level = STREET_Y.walk - STREET_Y.road;
  const strip = !isle && [2.5, 5, 9].every((d) => onLand(j0 - d, 0.35));
  if (strip) for (let j = j0 - (dir > 0 ? 3.2 : 2.4); blocks.length < 2; j -= GORE.blockEvery) { if (j < j0 - 14) break; if (!onLand(j - 0.75, 0.42) || !onLand(j + 0.75, 0.42)) continue; blocks.push({ p: middle(j), rot: facing(j), z: level, tilt: [0, 0] }); }
  // Facing whoever has to go left or right of it.
  const sign = strip && dir > 0 ? { p: middle(j0 - 1.2), rot: facing(j0 - 1.2), z: level } : isle && dir > 0 ? { p: spot(front - 0.9, gap(front - 0.9) / 2), rot: turned(front - 0.9), z: isle.top(front - 0.9) } : null;

  const first = isle ? front + 0.3 : j0 + (sloped ? GORE.climb - 0.5 : 0.2);
  const every = Math.max(GORE.every[0], Math.min(GORE.every[1], (tip - first) / GORE.stripes));
  for (let j = first; j < tip; j += every) {
    const half = gap(j) / 2;
    if (2 * half < GORE.room) break;
    for (const arm of [0, 1] as const) {
      // Along the arm: from the middle (0) to its line (1); its back side, or its front side `thick` further on.
      const along = (t: number, more: number) => { const jj = j + half * (1 - t) + more; const g = gap(jj); return { jj, x: arm ? g / 2 + (g / 2) * t : (g / 2) * (1 - t) }; };
      const c = (t: number, more: number): { p: P; z: number } => { const { jj, x } = along(t, more); return { p: on.line.point(at(jj), lane(jj) + q * x), z: height(jj, x) }; };
      // As far along as makes the stripe itself `stripe` thick, however it lies.
      const [m0, m1, m2] = [c(0, 0).p, c(1, 0).p, c(0.5, GORE.stripe).p];
      const [dx, dy] = [m1[0] - m0[0], m1[1] - m0[1]];
      const thick = (GORE.stripe * GORE.stripe * Math.hypot(dx, dy)) / Math.max(0.01, Math.abs(dx * (m2[1] - (m0[1] + m1[1]) / 2) - dy * (m2[0] - (m0[0] + m1[0]) / 2)));
      /** Where a side comes over a line `to` from the lane's; null where it doesn't. */
      const meets = (more: number, to: (jj: number) => number): number | null => {
        const past = (t: number) => { const e = along(t, more); return e.x > to(e.jj); };
        if (past(0) === past(1)) return null;
        let [a, b] = [0, 1];
        for (let k = 0; k < 14; k++) { const m = (a + b) / 2; if (past(m) === past(0)) a = m; else b = m; }
        return (a + b) / 2;
      };
      // Cut where the slope begins and where the ramp's edge lies, on each side exactly there, so it lies on both all along.
      const cuts: [number, number][] = [[0, 0], [1, 1]];
      for (const to of sloped ? [(jj: number) => clear(rampAt(jj).x, jj), (jj: number) => rampAt(jj).x] : [(jj: number) => rampAt(jj).x]) {
        const [a, b] = [meets(0, to), meets(thick, to)];
        if (a !== null && b !== null) cuts.push([a, b]);
      }
      cuts.sort((a, b) => a[0] - b[0]);
      for (let k = 1; k < cuts.length; k++) {
        const [a, b] = [cuts[k - 1], cuts[k]];
        if (b[0] - a[0] < 0.005) continue;
        const four = [c(a[0], 0), c(b[0], 0), c(b[1], thick), c(a[1], thick)];
        hatch.push({ p: four.map((e) => e.p), z: four.map((e) => e.z) });
      }
    }
  }

  // Past the point: one line in short dashes, as long as there's a lane on both its sides.
  let end = tip;
  while (end - tip < GORE.taper && inOn(end + 2)) {
    const u = at(end + 1);
    const o = base(u);
    if (![2.1, -2.1].every((k) => main.has(on.line.point(u, o + k)))) break;
    if (stops.some((m) => !m.pass && u > m.a - 5 && u < m.b + 5)) break;
    // Two lanes side by side from here: their own line takes over.
    if (end - tip > 20 && runs.some((r) => r.st === on.id && r.n && Math.abs(r.o - o) < 0.3 && u > r.a + 1 && u < r.b)) break;
    end += 1;
  }
  const dashes = end - tip > 4;
  if (dashes && end - tip > GORE.period) lines.push(line(steps(tip + GORE.gap, end), (j) => base(at(j)), GORE.dash, Math.round((end - tip - GORE.gap) / GORE.period)));

  const ring = (js: number[], lo: (j: number) => number, hi: (j: number) => number): P[] => [...js.map((j) => on.line.point(at(j), hi(j))), ...[...js].reverse().map((j) => on.line.point(at(j), lo(j)))];
  const keep: P[][] = [];
  // Along the lane's line past the nose, over to the ramp's wall; and the ramp's own edge line as far as it's moved.
  if (shuts) keep.push(ring(steps(j0 - back, j0, 2), (j) => closing(j) - q * 0.9, (j) => closing(j) + q * 0.9), ring(steps(j0 - 0.6 * back, j0, 2), (j) => lane(j) - q * 0.4, (j) => closing(j) + q * 0.4));
  else if (back > 0) keep.push(ring(steps(j0 - back, j0, 4), (j) => Math.min(lane(j) * q, base(at(j)) * q) * q - q * 0.75, (j) => lane(j) + q * Math.max(0.25, Math.min(3.4, (natural(j) ?? 0) + shift * moved(j) - GORE.edge - 0.02))));
  if (push.length) keep.push(ring(steps(j0 - back, j0, 2), (j) => over(j) - q * 0.5, (j) => over(j) + q * 0.45));
  if (rise > 0) keep.push(ring(steps(j0 - rise, j0 + 1, 2), (j) => base(at(j)) + q * ((natural(j) ?? 0) - 0.15), (j) => ramp(j) + q * 0.12));
  keep.push(ring(steps(j0, tip, 2), (j) => lane(j) - q * 1.1, (j) => lane(j) + q * Math.max(gap(j) + 0.15, (natural(j) ?? 0) + shift * moved(j) + 0.15)));
  keep.push(ring(steps(j0 + 0.6 * (tip - j0), tip, 2), (j) => lane(j) - q * 1.1, (j) => ramp(j) + q * 0.9));
  keep.push(ring(steps(tip, dashes ? end + 1.5 : tip + 2, 4), (j) => base(at(j)) - q * 1.6, (j) => base(at(j)) + q * 1.6));
  const body = ring(steps(j0 - (walled ? 12 : back), tip - 1.5, 1), (j) => over(j) - q * 0.12, (j) => lane(j) + q * (Math.max(gap(j), rampAt(j).x < 9 ? rampAt(j).x : 0) + 0.12));
  return { lines, hatch, slope, isle, blocks, sign, body, keep, ramp: st.id, beside: on.id, tip: on.line.point(at(tip), base(at(tip))), nose: on.line.point(u0, lerp([lane(j0), 0], [ramp(j0), 0], 0.5)[0]), splits: dir > 0, wide: gap(j0), long: tip - j0 };
}
