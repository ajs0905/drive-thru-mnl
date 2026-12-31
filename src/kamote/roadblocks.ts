/**
 * Kamote Mode's chase roadblocks (K5), from alert level 2 (`ROADBLOCKS.from`): set up down
 * the road ahead of the player, out of sight, while a cop sees them. It's a wall of cop
 * cars parked across the road, lights on, in one of the formations (`RoadblockShape`), each
 * car a little off its exact place, 2 to 6 of them by alert level (`cars`), turned to fill
 * the room they have; it's always on the player's own carriageway. On a divided road cars
 * close the other carriageway beside it too (`acrossRoads`), since nothing solid stands
 * between them and a car would just swerve round. Barricades and drums are only for the weak
 * side, the median and what little the cars leave open (`FILL`).
 *
 * **Every one has a weak side** (`weak`), and the cones lead to it: a stretch at least
 * `WEAK` m wide closed by nothing but light barricades, or, where it's cars all the way
 * across, the one light car among the SUVs.
 *
 * The cones, barricades and drums are the roadblocks' loose pieces (geometry/roadblocks.ts),
 * knocked about the same way. kamote/units.ts sets them up and keeps their cars (role
 * `block`); once the player is past (or after `ROADBLOCKS.for` s) the cars stay where they are, but
 * for one that joins the chase when hardly anyone else is in it.
 * Two kinds of car don't just stand there (`BlockJob`): one waiting behind the weak side
 * that comes at the player, and one that rolls into an open gap to shut it.
 *
 * Pure: the road graph, no three.js or React.
 */
import { hypot2 } from '../map/hypot';
import { COPS, type CopId } from '../car/cops';
import type { Point } from '../map/types';
import type { LooseKind, RoadblockProp } from '../geometry/roadblocks';
import { anchorPose, type RoadGraph } from '../routing/graph';
import { PURSUIT, spawnAhead, type Moving, type Spot } from './pursuit';

/**
 * From alert level `from`, when the director asks for one (how often: kamote/ai/levels.ts):
 * how far ahead along the road (m: the first one that's a fit, still
 * well ahead of the player as the crow flies),
 * how long the cars wait there at most (s), how far past them the player must be for them
 * to be done with it (m), how much further off again (m) means the player has turned off (the other
 * plays go on), and when a roadblock's pieces go (the player this far from it, with
 * its cars gone, or after `keep` s). Only on streets at least `minRoad` m wide, on the
 * ground, `clear` m or more from a junction (moved along the road to there if need be).
 */
export const ROADBLOCKS = {
  from: 2,
  ahead: [170, 200, 230, 260, 290, 320],
  for: 30,
  passed: 8,
  off: 45,
  gone: 260,
  keep: 150,
  minRoad: 8,
  clear: 10,
  /** Still this far ahead of the player as the crow flies (m) where the road has taken it (round a corner is fine, back behind them isn't). */
  aheadAtLeast: 40,
  /** The cars: side by side across the road this far apart (m, center to center), at most `most`. */
  apart: 5.2,
  most: 4,
  /** By alert level: at least this many (a narrow road gets a second row), and at most, the other carriageway's included. The space between two that close a road is at most `space` m. */
  cars: { least: [2, 2, 3, 4, 4], most: [3, 3, 5, 6, 7], space: 1.3, second: -7 },
  /** The cones: in a line slanting from the strong side, `from` m in front of the cars (toward the player), to `to` m in front of the near end of the weak side, one every `every` m, this share left out. */
  cones: { from: 20, to: 7, every: 2.6, missing: 0.05 },
  /** A car behind the weak side comes at the player once they're this near (m), or this many seconds away; one by an open gap rolls into it. */
  wake: { near: 35, eta: 2.2 },
  /** The speed a car shuts a gap at (m/s). */
  shut: 6,
  /** A side street before it is closed off by a car of its own this often (the player is herded on into it), if there's one at least `coverFrom` m ahead and `coverBefore` m short of it. */
  cover: 0.5,
  coverFrom: 60,
  coverBefore: 35,
};

/** A chase roadblock: where (the road's middle), the way it faces (toward where the player comes from), its loose pieces, its cars (unit ids) and its age (s). */
export interface ChaseRoadblock {
  id: number;
  p: Point;
  heading: number;
  z: number;
  w: number;
  pieces: (RoadblockProp & { kind: LooseKind })[];
  units: number[];
  /** One of its cars has joined the chase: that's all of them. */
  joined?: boolean;
  time: number;
  /** The nearest the player has come to it (m). */
  nearest: number;
}

/** Where a roadblock goes: its middle (on the player's carriageway), the way it faces, its height, the carriageway's width, and how far it reaches across (m left of the middle, right to left: the carriageway, or more on a divided road). */
export interface RoadblockSite {
  p: Point;
  heading: number;
  z: number;
  w: number;
  span?: [number, number];
  /** The other carriageways in that span, each right to left. */
  beside?: [number, number][];
}

/**
 * Roads alongside a roadblock: other carriageways on the ground running beside the site
 * (within `near` m across, square to it within `along` m, parallel), joined on while the
 * open ground to the next one is at most `gap` m (a median a car could cross), up to `most`
 * m across in all.
 */
export const ALONGSIDE = { near: 45, along: 6, parallel: 0.95, gap: 7, most: 60 };

function nearestOn(points: Point[], p: Point): { d: number; q: Point; heading: number } {
  let best = { d: Infinity, q: p, heading: 0 };
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i], points[i + 1]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    const q: Point = [a[0] + dx * t, a[1] + dy * t];
    const d = hypot2(q[0] - p[0], q[1] - p[1]);
    if (d < best.d) best = { d, q, heading: Math.atan2(dy, dx) };
  }
  return best;
}

/** How far a roadblock at this spot must reach across (m left of its middle, right to left) to close the whole road: its own carriageway and any beside it a car could swerve onto (`ALONGSIDE`). */
export function acrossRoads(graph: RoadGraph, site: { p: Point; heading: number; z: number; w: number }): { span: [number, number]; beside: [number, number][] } {
  const A = ALONGSIDE;
  const [fx, fy] = [Math.cos(site.heading), Math.sin(site.heading)];
  const beside: [number, number][] = [];
  for (const e of graph.edges) {
    if (Math.max(...e.z) > 0.5 || e.cls === 'service') continue;
    // At the site's own level: not the street over a cut, nor the road down in it.
    if (Math.abs((e.z[0] + e.z[e.z.length - 1]) / 2 - site.z) > 2.5) continue;
    const n = nearestOn(e.points, site.p);
    // Not its own road (either way along it), not too far, square across from the site, parallel.
    if (n.d < 1 || n.d > A.near) continue;
    const [dx, dy] = [n.q[0] - site.p[0], n.q[1] - site.p[1]];
    if (Math.abs(dx * fx + dy * fy) > A.along || Math.abs(Math.cos(n.heading - site.heading)) < A.parallel) continue;
    const left = -dx * fy + dy * fx;
    beside.push([left - e.w / 2, left + e.w / 2]);
  }
  let [lo, hi] = [-site.w / 2, site.w / 2];
  for (let grew = true; grew; ) {
    grew = false;
    for (const [a, b] of beside) {
      if (b > hi && a - hi <= A.gap && b - lo <= A.most) [hi, grew] = [b, true];
      if (a < lo && lo - b <= A.gap && hi - a <= A.most) [lo, grew] = [a, true];
    }
  }
  return { span: [lo, hi], beside: beside.filter(([a, b]) => a >= lo - 0.01 && b <= hi + 0.01) };
}

/** Where a roadblock goes `ahead` m down the road in front of the player, on their own carriageway (see RoadblockSite); null if it's no place for one. */
export function roadblockSite(graph: RoadGraph, player: { p: Point; heading: number; z: number }, ahead: number): RoadblockSite | null {
  const spot = spawnAhead(graph, player, ahead, false);
  if (!spot) return null;
  // Still ahead of the player where the road has taken it (not round a bend back behind them).
  const along = (spot.p[0] - player.p[0]) * Math.cos(player.heading) + (spot.p[1] - player.p[1]) * Math.sin(player.heading);
  if (along < Math.min(ahead * 0.4, ROADBLOCKS.aheadAtLeast)) return null;
  const e = graph.edges[spot.edge];
  const R = ROADBLOCKS;
  if (!e.main || e.cls === 'service' || e.roundabout || e.w < R.minRoad || Math.max(...e.z) > 0.5) return null;
  // Clear of the junctions at its ends: moved along the road a little if it has to be.
  const [lo, hi] = [e.trimStart + R.clear, e.length - e.trimEnd - R.clear];
  if (lo > hi) return null;
  const s = Math.min(hi, Math.max(lo, spot.s));
  const pose = { ...anchorPose(graph, { edge: spot.edge, s }), s };
  // Facing the player: the way back along the road from here.
  const back = Math.cos(pose.heading - spot.heading) > 0 ? pose.heading : pose.heading + Math.PI;
  const heading = Math.atan2(Math.sin(back), Math.cos(back));
  // On a slope the pieces would hang in the air or sink in.
  const slope = [-14, 14].map((d) => anchorPose(graph, { edge: spot.edge, s: Math.min(e.length, Math.max(0, pose.s + d)) }).z);
  if (Math.abs(slope[0] - slope[1]) > 0.2) return null;
  return { p: pose.p, heading, z: pose.z, w: e.w, ...acrossRoads(graph, { p: pose.p, heading, z: pose.z, w: e.w }) };
}

/**
 * What the cars leave open across the road, closed with barricades (and drums in the
 * narrow bits), in a row through the middle of the roadblock, so it blocks the whole
 * road: how much of the road each car covers depends on how it's turned and on its size
 * (`carHalf`), counted a little short (`room`) so no gap is left between a car and a
 * barricade.
 */
export const FILL = { edge: 0.3, room: 0.1, barricade: 2.5, drum: 0.8 };

/** A cop car's half length and half width (m): its body, a little past its collider. */
export function carHalf(kind: CopId): [number, number] {
  const [x, , z] = COPS[kind].halfExtents;
  return [z + 0.08, x + 0.08];
}

/** How far across the road (m each side of its middle) a car covers, turned `turn` off square to it. */
export function carCover(kind: CopId, turn: number): number {
  const [L, W] = carHalf(kind);
  return Math.abs(L * Math.sin(turn)) + Math.abs(W * Math.cos(turn)) - FILL.room;
}

function fillGaps(site: RoadblockSite, cars: { spot: Spot; kind: CopId }[], at: (along: number, across: number) => Point, open: [number, number][] = [], whole = true): (RoadblockProp & { kind: LooseKind })[] {
  const [fx, fy] = [Math.cos(site.heading), Math.sin(site.heading)];
  const center = at(0, 0);
  // Each car's stretch across the road (m left of the middle).
  const covered = cars
    .map((c) => {
      const across = -(c.spot.p[0] - center[0]) * fy + (c.spot.p[1] - center[1]) * fx;
      const half = carCover(c.kind, c.spot.heading - site.heading);
      return [across - half, across + half] as [number, number];
    })
    .concat(open)
    .sort((a, b) => a[0] - b[0]);
  const out: (RoadblockProp & { kind: LooseKind })[] = [];
  const fill = (from: number, to: number) => {
    let x = from;
    while (to - x >= FILL.barricade) {
      out.push({ kind: 'barricade', p: at(0, x + FILL.barricade / 2), rot: site.heading });
      x += FILL.barricade;
    }
    while (to - x >= FILL.drum) {
      out.push({ kind: 'drum', p: at(0, x + FILL.drum / 2), rot: site.heading });
      x += FILL.drum;
    }
  };
  // A second row only closes its own carriageway.
  const [lo, hi] = (whole && site.span) || [-site.w / 2, site.w / 2];
  let x = lo + FILL.edge;
  for (const [a, b] of covered) {
    if (a > x) fill(x, a);
    x = Math.max(x, b);
  }
  fill(x, hi - FILL.edge);
  return out;
}

/**
 * The formations. At level 2 only `side`, the rest of the road open. With signs, from level 3: `gate` (a car at each edge, barricades between),
 * `pair` (two in the middle, barricades at the sides), `side` (cars against one side,
 * barricades on the other), `zigzag` (two rows, the weak sides on opposite ends), `slant` (a
 * row slanting across, pushing the player to its weak end). From level 4 also cars all the
 * way across: `wall`, `vee` (pointing at the player), `stagger` (every other car further
 * back); `double` (two rows of them, barricades at opposite ends); `trap` (an SUV behind the
 * weak side, coming at the player) and `closing` (a gap left open, until a car rolls into it).
 */
export type RoadblockShape = 'gate' | 'pair' | 'side' | 'zigzag' | 'slant' | 'wall' | 'vee' | 'stagger' | 'double' | 'trap' | 'closing';
export const ROADBLOCK_SHAPES: Record<'signs' | 'cars' | 'moving', RoadblockShape[]> = {
  signs: ['gate', 'pair', 'side', 'zigzag', 'slant'],
  cars: ['wall', 'vee', 'stagger', 'double'],
  moving: ['trap', 'closing'],
};

/** The formations an alert level uses. Alert 2's is two cars to one side and the rest left wide open: the first one players meet. All heavy cars (level 5) never close the road with cars alone, or shut its gap: there'd be none light enough to shove. */
export function shapesAt(level: number): RoadblockShape[] {
  const S = ROADBLOCK_SHAPES;
  return level <= 2 ? ['side'] : level <= 3 ? S.signs : level === 4 ? [...S.signs, ...S.cars, ...S.moving] : [...S.signs, 'double', 'trap'];
}

/** The least width of a weak side (m): a car and some room. */
export const WEAK = 3.5;

/** What a roadblock's car does besides stand there: come at the player, or roll to `to` to shut the gap. */
export type BlockJob = { job: 'trap' } | { job: 'shut'; to: Point };

export interface BlockCar {
  spot: Spot;
  kind: CopId;
  does?: BlockJob;
}

export interface RoadblockLayout {
  shape: RoadblockShape;
  cars: BlockCar[];
  pieces: (RoadblockProp & { kind: LooseKind })[];
  /** The weak side nearest the player: m left of the road's middle, right to left. */
  weak: [number, number];
}

/** The cars a roadblock is made of, by alert level: the level's own cop car (the light one), and the SUVs on its strong side. */
function carsFor(level: number, chaser: CopId): { light: CopId; heavy: CopId[] } {
  return { light: chaser, heavy: level >= 5 || level <= 2 ? [chaser] : level >= 4 ? ['heavy-suv', 'heavy-suv', 'light-suv'] : ['light-suv'] };
}

/** How far across the road a car reaches parked square across it, and nose on (m). */
const BROAD = 5;
const NOSE = 2.1;

/** One car's place: m toward the player, m left of the middle, its heading off the road's (rad, from facing the player), and whether it's the light one. */
interface Place {
  along: number;
  across: number;
  turn: number;
  light?: boolean;
  does?: 'trap' | 'shut';
}

/** The turn off nose on (rad) that makes a car cover `room` m across the road (nose on or square to it, whichever is nearer, where it can't). */
export function turnFor(room: number): number {
  const [L, W] = [BROAD / 2 - 0.05, NOSE / 2];
  if (room <= NOSE) return 0;
  if (room >= 2 * L) return Math.PI / 2;
  let [lo, hi] = [0, Math.atan2(L, W)];
  for (let i = 0; i < 20; i++) {
    const t = (lo + hi) / 2;
    if (2 * (L * Math.sin(t) + W * Math.cos(t)) < room) lo = t;
    else hi = t;
  }
  return lo;
}

/**
 * More cars where the formation leaves the road open, up to `n`: on the player's own
 * carriageway, but for the weak side, then on the others beside it. As many as go side by
 * side, spread out; in a space too short for one across, one turned to fill it.
 */
function closeWithCars(site: RoadblockSite, places: Place[], weak: [number, number], n: number, free: (across: number) => boolean): Place[] {
  const half = site.w / 2 - FILL.edge;
  const taken: [number, number][] = places
    .filter((p) => !p.does && p.along > -5)
    .map((p) => {
      const c = carCover('highway-sedan', p.turn);
      return [p.across - c, p.across + c] as [number, number];
    })
    .concat([weak])
    .sort((a, b) => a[0] - b[0]);
  const roads: [number, number][] = [[-half, half], ...(site.beside ?? []).map(([a, b]): [number, number] => [Math.max(a, b < 0 ? -Infinity : half) + FILL.edge, Math.min(b, a > 0 ? Infinity : -half) - FILL.edge]).sort((a, b) => Math.abs(a[0] + a[1]) - Math.abs(b[0] + b[1]))];
  const out: Place[] = [];
  const S = ROADBLOCKS.cars.space;
  for (const [lo, hi] of roads) {
    const open: [number, number][] = [];
    let x = lo;
    for (const [a, b] of taken) {
      if (b < lo || a > hi) continue;
      if (a > x) open.push([x, Math.min(a, hi)]);
      x = Math.max(x, b);
    }
    if (hi > x) open.push([x, hi]);
    for (const [a, b] of open) {
      const room = b - a;
      const fit = room < BROAD ? (room >= NOSE + 0.1 ? 1 : 0) : Math.max(1, Math.floor((room + S) / (BROAD + S * 0.4)));
      const put = Math.min(fit, n - out.length);
      for (let i = 0; i < put; i++) {
        const across = a + (room / put) * (i + 0.5);
        if (free(across)) out.push({ along: 0, across, turn: turnFor(room / put) * (i % 2 ? -1 : 1), light: true });
      }
    }
  }
  return out;
}

/** Cars in a row from the edge `from` toward the other, `n` of them, covering at most `room` m: parked square across where they fit, else turned to fill the room. Their places, and how far they reach. */
function rowFrom(edge: number, toward: 1 | -1, n: number, room: number, along: number): { places: Place[]; end: number } {
  const places: Place[] = [];
  let x = edge;
  for (let i = 0; i < n; i++) {
    const left = room - Math.abs(x - edge);
    // Square across where it fits, else turned to fill what's left for it.
    const reach = Math.min(BROAD, Math.max(NOSE, left - (n - 1 - i) * (NOSE + 0.2)));
    if (left < reach - 0.05) break;
    places.push({ along, across: x + (toward * reach) / 2, turn: turnFor(reach) * toward });
    x += toward * (reach + 0.2);
  }
  return { places, end: x };
}

/**
 * The cars (where, and which car) and the loose pieces for a roadblock at `site` (see
 * `ROADBLOCKS`), by alert level (`level`, its cop car `chaser`): a formation picked by chance
 * from the level's (`shape` to choose one), each car a little off its exact place. `free`:
 * is there room for one more car at a point (a parked car, say, is in the way).
 */
export function roadblockLayout(site: RoadblockSite, random: () => number, level = 3, chaser: CopId = 'highway-sedan', shape?: RoadblockShape, free: (p: Point) => boolean = () => true): RoadblockLayout {
  const R = ROADBLOCKS;
  const [fx, fy] = [Math.cos(site.heading), Math.sin(site.heading)];
  const [lx, ly] = [-fy, fx];
  const at = (along: number, across: number): Point => [site.p[0] + fx * along + lx * across, site.p[1] + fy * along + ly * across];
  const wrapped = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  const shapes = shapesAt(level);
  const name = shape ?? shapes[Math.floor(random() * shapes.length)];
  const { light, heavy } = carsFor(level, chaser);
  // The first kind players meet: two cars, and the rest of the road open.
  const small = level <= 2;
  const half = site.w / 2 - FILL.edge;
  // The side the strong end is on: +1 the left.
  const strong = random() < 0.5 ? 1 : -1;
  const places: Place[] = [];
  let weak: [number, number] = [0, 0];
  const stretch = (a: number, b: number): [number, number] => [Math.min(a, b), Math.max(a, b)];
  // Cars from the strong edge, the rest of the road the weak side.
  const oneSide = (along: number, from: 1 | -1, n: number) => {
    const row = rowFrom(from * half, -from as 1 | -1, n, 2 * half - WEAK, along);
    places.push(...row.places);
    return stretch(row.end, -from * half);
  };
  const across = Math.max(2, Math.min(R.most, Math.round(site.w / R.apart)));
  if (name === 'gate') {
    const each = Math.max(NOSE, Math.min(BROAD, half - WEAK / 2));
    for (const side of [1, -1]) places.push({ along: 0, across: side * (half - each / 2), turn: turnFor(each) * -side });
    weak = stretch(-half + each, half - each);
  } else if (name === 'pair') {
    // Side by side, off the middle if the road is too narrow for a weak side there.
    const each = Math.max(NOSE, Math.min(BROAD, half - WEAK / 2 - 0.15));
    const width = 2 * each + 0.3;
    const middle = strong * Math.max(0, width / 2 + WEAK - half);
    for (const side of [1, -1]) places.push({ along: 0, across: middle + side * (each / 2 + 0.15), turn: turnFor(each) * side });
    weak = stretch(middle - (strong * width) / 2, -strong * half);
  } else if (name === 'side' || name === 'trap' || name === 'closing') {
    weak = oneSide(0, strong, small ? 2 : name === 'side' ? Math.max(2, across - 1) : Math.max(1, across - 1));
    const middle = (weak[0] + weak[1]) / 2;
    if (name === 'trap') places.push({ along: -14, across: middle, turn: 0, does: 'trap' });
    if (name === 'closing') places.push({ along: -9, across: middle, turn: 0, light: true, does: 'shut' });
  } else if (name === 'zigzag' || name === 'double') {
    const n = Math.max(1, Math.min(2, across - (name === 'double' ? 1 : 2)));
    weak = oneSide(0, strong, n);
    oneSide(-12, -strong as 1 | -1, n);
  } else if (name === 'slant') {
    // Each car further back than the last toward the weak end, turned along the slant.
    const row = rowFrom(strong * half, -strong as 1 | -1, Math.max(2, across - 1), 2 * half - WEAK, 0);
    row.places.forEach((p, i) => places.push({ ...p, along: 3 - i * 3.5, turn: p.turn + (p.turn ? strong * 0.35 : 0) }));
    weak = stretch(row.end, -strong * half);
  } else {
    // Cars all the way across: one light one among the SUVs, at an end more often than not.
    const weakAt = random() < 0.7 ? (strong > 0 ? 0 : across - 1) : Math.floor(random() * across);
    const same = random() < 0.5;
    for (let i = 0; i < across; i++) {
      const x = (i - (across - 1) / 2) * R.apart;
      const turn = (Math.PI / 2) * (same || i % 2 === 0 ? 1 : -1);
      if (name === 'wall') places.push({ along: 0, across: x, turn, light: i === weakAt });
      else if (name === 'vee') places.push({ along: 1.5 - 0.45 * Math.abs(x), across: x, turn: Math.PI / 2 + Math.sign(x) * 0.4, light: i === weakAt });
      else places.push({ along: i % 2 ? -6 : 0, across: x * 0.95, turn, light: i === weakAt });
      if (i === weakAt) weak = [x - BROAD / 2, x + BROAD / 2];
    }
  }
  // Cars, not barricades, for the rest of the road; and a second row where it's too narrow for enough of them.
  const by = Math.min(R.cars.most.length, Math.max(1, level)) - 1;
  if (!small) places.push(...closeWithCars(site, places, weak, R.cars.most[by] - places.length, (x) => free(at(0, x))));
  if (!small && places.filter((p) => !p.does).length < R.cars.least[by] && !places.some((p) => p.along < -5)) {
    // Behind the closed part, never in the way of the weak side.
    const [a, b] = weak[0] + half > half - weak[1] ? [-half, weak[0]] : [weak[1], half];
    const n = b - a >= 2 * BROAD ? 2 : 1;
    for (let i = 0; i < n && places.filter((p) => !p.does).length < R.cars.least[by]; i++) {
      const across = a + ((b - a) / n) * (i + 0.5);
      const turn = turnFor((b - a) / n);
      if (free(at(R.cars.second, across))) places.push({ along: R.cars.second - i * 1.5, across, turn: turn * (i % 2 ? 1 : -1), light: true });
    }
  }
  const cars = places.map((p): BlockCar => {
    const heading = wrapped(site.heading + p.turn + (random() - 0.5) * 0.16);
    // With signs, one of the cars is the level's own; the one nearest the strong edge is an SUV.
    const own = p.light || (!ROADBLOCK_SHAPES.cars.includes(name) && p !== places[0] && p.does !== 'trap' && random() < 0.5);
    const kind = own ? light : heavy[Math.floor(random() * heavy.length)];
    const spot = { p: at(p.along + (random() - 0.5) * 0.8, p.across + (random() - 0.5) * 0.3), heading, z: site.z };
    return { spot, kind, ...(p.does === 'trap' ? { does: { job: 'trap' } } : p.does === 'shut' ? { does: { job: 'shut', to: at(0, p.across) } } : {}) };
  });
  const pieces: (RoadblockProp & { kind: LooseKind })[] = [];
  // The cones slant from the strong side out front to the near end of the weak side.
  const C = R.cones;
  const [near, far] = weak[0] + half > half - weak[1] ? [weak[0], -half] : [weak[1], half];
  const n = Math.max(3, Math.floor(hypot2(C.from - C.to, near - far) / C.every));
  for (let i = 0; i <= n; i++) {
    if (random() < C.missing) continue;
    const t = i / n;
    pieces.push({ kind: 'cone', p: at(C.from + (C.to - C.from) * t + (random() - 0.5) * 0.5, far + (near - far) * t), rot: site.heading });
  }
  // Barricades close the rest, row by row: the first one the whole way, another one across its own weak side.
  const rows = [...new Set(places.filter((p) => !p.does).map((p) => (name === 'zigzag' || name === 'double' ? p.along : 0)))];
  for (const row of rows) {
    const here = cars.filter((_, i) => !places[i].does && (rows.length === 1 || places[i].along === row));
    const open = name === 'closing' || small ? [weak] : [];
    pieces.push(...fillGaps(site, here, (along, x) => at(along + row, x), open, row === rows[0]));
  }
  return { shape: name, cars, pieces, weak };
}

/**
 * Cops getting past a roadblock (their own or another's), like a player would: only
 * through a gap their car fits. A cop heading for something past a roadblock's line
 * (`roadblockAhead`) has what's across the road there sampled (scene/copBody.ts: every
 * `step` m from `margin` m past one edge of the carriageway to the other, a band from
 * `front` m before the line to `back` m past it, which takes in every layout's rows, at
 * barricade and car height, so cones don't count). An open run at least its width plus
 * `room` wide is a gap (`openGaps`); it goes through the one nearest its way, through the
 * middle and no faster than `speed` m/s, slower the tighter it is (`tight` m/s with no
 * room to spare). No gap it fits: it stops `short` m before the line instead of
 * ploughing in. It looks from `look` m off.
 */
export const PASSING = { look: 45, step: 0.4, margin: 1, front: 2.5, back: 9.5, room: 0.8, speed: 12, tight: 6, short: 7, through: 8 };

/** A point's place on a roadblock's frame: m in front of its line (toward where the player comes from) and m to the left of its middle (facing the way it faces). */
export function blockFrame(b: { p: Point; heading: number }, at: Point): { along: number; across: number } {
  const [fx, fy] = [Math.cos(b.heading), Math.sin(b.heading)];
  const [dx, dy] = [at[0] - b.p[0], at[1] - b.p[1]];
  return { along: dx * fx + dy * fy, across: -dx * fy + dy * fx };
}

/**
 * The roadblock a cop is coming up to and has to get past, if any: its line within
 * `PASSING.look` m ahead, the cop on its carriageway (within the road's half width and a
 * bit), heading for it, and what the cop is after (`aim`) past it.
 */
export function roadblockAhead<B extends { p: Point; heading: number; w: number }>(blocks: readonly B[], cop: Moving, aim: Point): B | null {
  let best: B | null = null;
  let nearest = Infinity;
  for (const b of blocks) {
    const at = blockFrame(b, cop.p);
    if (at.along <= 0 || at.along > PASSING.look || Math.abs(at.across) > b.w / 2 + 4) continue;
    // Heading toward the line: facing against the roadblock's way.
    if (Math.cos(cop.heading - b.heading) > -0.4) continue;
    if (blockFrame(b, aim).along >= 0) continue;
    if (at.along < nearest) [best, nearest] = [b, at.along];
  }
  return best;
}

/** Where the samples across a roadblock go: m left of its middle, from one edge (and `margin`) to the other. */
export function sampleAcross(w: number): number[] {
  const half = w / 2 + PASSING.margin;
  const n = Math.floor((2 * half) / PASSING.step) + 1;
  return Array.from({ length: n }, (_, i) => -half + i * PASSING.step);
}

export interface Gap {
  from: number;
  to: number;
}

/** The open runs across a roadblock at least `width` m wide, from whether each sample (at `xs`, in order) is taken. */
export function openGaps(xs: readonly number[], taken: readonly boolean[], width: number): Gap[] {
  const gaps: Gap[] = [];
  let start = -1;
  for (let i = 0; i <= xs.length; i++) {
    const open = i < xs.length && !taken[i];
    if (open && start < 0) start = i;
    if (!open && start >= 0) {
      // The open run reaches half a step past its first and last free samples.
      const [from, to] = [xs[start] - PASSING.step / 2, xs[i - 1] + PASSING.step / 2];
      if (to - from >= width) gaps.push({ from, to });
      start = -1;
    }
  }
  return gaps;
}

/** A cop's way past a roadblock: through the middle of a gap (`aim`, at most `speed` m/s), or, none it fits, stop: how far (m) it can still roll before stopping short. */
export type Passing = { aim: Point; speed: number } | { stop: number };

/** How a cop of `width` m gets past roadblock `b` with these `gaps` (`openGaps` at its width plus `PASSING.room`): the gap nearest the way it's headed. */
export function passRoadblock(b: { p: Point; heading: number }, cop: Moving, gaps: readonly Gap[], width: number): Passing {
  const at = blockFrame(b, cop.p);
  if (!gaps.length) return { stop: Math.max(0, at.along - PASSING.short) };
  // Where it would cross the line going straight on, and the gap nearest that.
  const along = Math.cos(cop.heading - b.heading);
  const across = Math.sin(cop.heading - b.heading);
  const cross = along < -0.1 ? at.across + (across * at.along) / -along : at.across;
  const mid = (g: Gap) => (g.from + g.to) / 2;
  const gap = gaps.reduce((a, g) => (Math.abs(mid(g) - cross) < Math.abs(mid(a) - cross) ? g : a));
  const [fx, fy] = [Math.cos(b.heading), Math.sin(b.heading)];
  const [lx, ly] = [-fy, fx];
  // Lined up with the gap well before the line, then on through it, square to the road.
  const before = Math.max(-PASSING.through, Math.min(PASSING.through, at.along - PASSING.through));
  const aim: Point = [b.p[0] + lx * mid(gap) + fx * before, b.p[1] + ly * mid(gap) + fy * before];
  const spare = gap.to - gap.from - width - PASSING.room;
  return { aim, speed: Math.min(PASSING.speed, PASSING.tight + spare * 4) };
}

/** Steers and paces the cop's input for its way past a roadblock (`passRoadblock`), over what its chase wanted (no faster, and braking in time to stop short). */
export function drivePassing(passing: Passing, cop: Moving, out: { throttle: number; brake: number; steer: number; handbrake: boolean }) {
  const want = 'stop' in passing ? Math.sqrt(2 * PURSUIT.closing * passing.stop) : passing.speed;
  if ('aim' in passing) {
    const turn = Math.atan2(passing.aim[1] - cop.p[1], passing.aim[0] - cop.p[0]) - cop.heading;
    const err = Math.atan2(Math.sin(turn), Math.cos(turn));
    out.steer = Math.max(-1, Math.min(1, err / PURSUIT.fullLock));
  }
  out.handbrake = false;
  if (want < 0.5) {
    out.throttle = 0;
    out.brake = cop.speed > 0.6 ? 1 : 0;
  } else if (cop.speed > want + 0.5) {
    out.throttle = 0;
    out.brake = cop.speed > 0.6 ? Math.min(1, Math.max(0.3, (cop.speed - want) * 0.3)) : 0;
  } else {
    out.throttle = Math.min(out.throttle, cop.speed < want - 0.3 ? 1 : 0);
  }
}
