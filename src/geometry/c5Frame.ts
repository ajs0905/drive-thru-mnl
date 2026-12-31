/**
 * C5 by SM Aura as a row of cross-sections: every few meters along its northbound side, which
 * roads lie where across, and how high. The walls, slopes, medians and the covered lane
 * (c5Works.ts) and the outline of the lower ground (pipeline/levels.ts) are all built from
 * these, so they follow the real roads.
 */
import { drawnRoads, laneChains, onLane, type Lane } from './c5Lanes';
import type { C5Part, MapData, Point, Ring, Road } from '../map/types';

export interface Span {
  part: C5Part;
  /** Its left and right edge, in meters to the right of the northbound side's middle, and its height. */
  a: number;
  b: number;
  z: number;
  road: Road;
}

export interface Station {
  /** Meters along the northbound side. */
  s: number;
  p: Point;
  /** To the right of it, 1 m long. */
  n: Point;
  /** Every one of these roads crossed here, left to right. */
  spans: Span[];
  /** The covered lane runs on under a lid of level ground here, past where the road over it has turned off (`lids`). */
  lid?: true;
}

/** Meters between stations, and how far to both sides they look. */
export const FRAME = { every: 4, reach: 82 };

/** Roads of one part as one line, in the order they connect. */
export function partLine(roads: Road[], part: C5Part): Point[] {
  const left = roads.filter((r) => r.part === part).map((r) => r.points);
  if (!left.length) return [];
  const near = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.6;
  // The one nothing leads into comes first.
  let i = left.findIndex((r) => !left.some((q) => q !== r && near(q[q.length - 1], r[0])));
  const out: Point[] = [...left.splice(Math.max(0, i), 1)[0]];
  while ((i = left.findIndex((r) => near(r[0], out[out.length - 1]))) >= 0) out.push(...left.splice(i, 1)[0].slice(1));
  return out;
}

export function c5Stations(map: Pick<MapData, 'roads'>): Station[] {
  const { roads } = drawnRoads(map);
  const axis = partLine(roads, 'nb');
  const works = roads.filter((r) => r.part && r.part !== 'bridge' && r.part !== 'lower');
  if (axis.length < 2) return [];
  const acc = [0];
  for (let i = 1; i < axis.length; i++) acc.push(acc[i - 1] + Math.hypot(axis[i][0] - axis[i - 1][0], axis[i][1] - axis[i - 1][1]));
  const total = acc[acc.length - 1];
  const at = (s: number): Point => {
    const q = Math.min(total, Math.max(0, s));
    let i = 1;
    while (i < acc.length - 1 && acc[i] < q) i++;
    const t = (q - acc[i - 1]) / (acc[i] - acc[i - 1] || 1);
    return [axis[i - 1][0] + (axis[i][0] - axis[i - 1][0]) * t, axis[i - 1][1] + (axis[i][1] - axis[i - 1][1]) * t];
  };
  // As wide as each road is drawn there: where it gets a lane more or less that's over a stretch, and its walls and curbs go along.
  const wide = new Map<Road, { lane: Lane; from: number; at: number[] }>();
  for (const lane of laneChains(works, roads)) lane.roads.forEach((r, i) => { const at = [0]; for (let e = 1; e < r.points.length; e++) at.push(at[e - 1] + Math.hypot(r.points[e][0] - r.points[e - 1][0], r.points[e][1] - r.points[e - 1][1])); wide.set(r, { lane, from: lane.from[i], at }); });
  const halfAt = (r: Road, i: number, t: number) => { const o = wide.get(r); return o ? onLane(o.lane, o.from + o.at[i] + (o.at[i + 1] - o.at[i]) * t).half : r.w / 2; };
  const out: Station[] = [];
  for (let k = 0; k <= Math.floor(total / FRAME.every); k++) {
    const s = k * FRAME.every;
    const p = at(s);
    // The way it runs, over a longer piece, so stations don't cross each other out where the service roads are.
    const [f, g] = [at(s - 26), at(s + 26)];
    const l = Math.hypot(g[0] - f[0], g[1] - f[1]);
    const u: Point = [(g[0] - f[0]) / l, (g[1] - f[1]) / l];
    const n: Point = [u[1], -u[0]];
    const spans: Span[] = [];
    for (const r of works) for (let i = 0; i + 1 < r.points.length; i++) {
      const [a, b] = [r.points[i], r.points[i + 1]];
      const da = (a[0] - p[0]) * u[0] + (a[1] - p[1]) * u[1];
      const db = (b[0] - p[0]) * u[0] + (b[1] - p[1]) * u[1];
      if (da <= 0 === db <= 0) continue;
      const t = da / (da - db);
      const o = (a[0] + (b[0] - a[0]) * t - p[0]) * n[0] + (a[1] + (b[1] - a[1]) * t - p[1]) * n[1];
      if (Math.abs(o) > FRAME.reach) continue;
      // A road crossing at an angle is wider along the station.
      const w = halfAt(r, i, t) / Math.max(0.5, Math.abs((b[0] - a[0]) * u[0] + (b[1] - a[1]) * u[1]) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1));
      const z = r.z ? r.z[i] + (r.z[i + 1] - r.z[i]) * t : 0;
      if (spans.some((q) => q.part === r.part && Math.abs((q.a + q.b) / 2 - o) < 1)) continue;
      spans.push({ part: r.part!, a: o - w, b: o + w, z, road: r });
    }
    // Where a road joins, it lies wholly on the bigger one at first: only that one's edges count there.
    for (let i = spans.length - 1; i >= 0; i--) { const x = spans[i]; if (spans.some((y) => y !== x && y.b - y.a > x.b - x.a && y.a <= x.a + 0.05 && y.b >= x.b - 0.05 && Math.abs(y.z - x.z) < 0.35)) spans.splice(i, 1); }
    spans.sort((x, y) => x.a + x.b - y.a - y.b);
    out.push({ s, p, n, spans });
  }
  lids(out);
  return out;
}

/**
 * The covered lane stays covered from where the road over it turns off onto 26th Street, under that street, up to
 * where it comes up itself: one tunnel with one clean mouth, no slots between the roads up there. A flyover that
 * goes up over it stands on the lid.
 */
function lids(out: Station[]) {
  const last = out.findLastIndex((q) => covered(q));
  if (last < 0) return;
  const level = (q: Station) => { const l = spanOf(q, 'lane'); return !!l && l.z < LID && q.spans.every((x) => !['ramp', 'upper'].includes(x.part) || Math.abs(x.z) < 0.12); };
  for (let i = last + 1; i < out.length && level(out[i]); i++) out[i].lid = true;
}

/** The lane is at least this deep under its lid (m): room for a truck under the beams. */
const LID = -5.6;

export const across = (q: Station, o: number): Point => [q.p[0] + q.n[0] * o, q.p[1] + q.n[1] * o];
export const spanOf = (q: Station, part: C5Part) => q.spans.find((x) => x.part === part);

/** From the wall under a street's edge to that road (m). */
export const WALL_ROOM = 0.95;
/** Is the lane covered here, by the upper road or the lid after it? */
export const covered = (q: Station) => { if (q.lid) return true; const u = spanOf(q, 'upper'); const l = spanOf(q, 'lane'); return !!u && !!l && l.z < -6 && u.z > -0.75; };
/** Does this road lie on the ground (or on fill between walls) here, rather than over another road? */
export function grounded(q: Station, x: Span): boolean {
  if (x.part === 'upper') return !covered(q);
  // The way up to 26th Street is a street on BGC's own ground until it goes down.
  if (x.part === 'ramp') return x.z < -0.05;
  if (x.part === 'flyover') return x.z < 0.3 && !q.spans.some((o) => o !== x && o.z < -1);
  return true;
}
export const groundSpans = (q: Station) => q.spans.filter((x) => grounded(q, x));
/** Where BGC's street level ends and the wall down to the cut stands: just left of the lowest road's edge there. */
export const westEdge = (q: Station) => Math.min(...groundSpans(q).map((x) => x.a)) - WALL_ROOM;
/** Where C5's works end on the other side. */
export const eastEdge = (q: Station) => Math.max(...groundSpans(q).map((x) => x.b)) + 0.6;
/** The stations where anything lies lower than the streets. */
export const lowStations = (all: Station[]) => { const low = all.map((q) => q.spans.some((x) => x.z < -0.02)); const [i, j] = [low.indexOf(true), low.lastIndexOf(true)]; return i < 0 ? [] : all.slice(Math.max(0, i - 1), j + 2); };

/** Outline of the ground that isn't at street level: BGC's edge along the cut, then around the lower lots east of the wall. */
export function lowOutline(all: Station[], box: { minX: number; minY: number; maxX: number; maxY: number }): Ring {
  const q = lowStations(all);
  if (q.length < 2) return [];
  const west = q.map((x) => across(x, westEdge(x)));
  const [a, b] = [across(q[0], eastEdge(q[0])), across(q[q.length - 1], eastEdge(q[q.length - 1]))];
  return [...west, b, [box.maxX, b[1]], [box.maxX, a[1]], a].map(([x, y]): Point => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
}
