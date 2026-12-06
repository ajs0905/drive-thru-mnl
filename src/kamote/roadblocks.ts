/**
 * Kamote Mode's chase roadblocks (K5), from alert level 3 (`ROADBLOCKS.from`): set up down
 * the road ahead of the player, out of sight, while a cop sees them. Two or three cop cars
 * parked across the road, lights on, in one of a few layouts (`RoadblockShape`), each car a
 * little off its exact place: the level's cop car, or SUVs (light at level 3, light or
 * heavy at 4), a row of cones in front, and barricades and drums closing whatever the cars
 * leave open across the road (`FILL`), so the whole road is blocked; it's always on the
 * player's own carriageway. The cones, barricades and drums are the roadblocks' loose
 * pieces (geometry/roadblocks.ts), knocked about the same way. kamote/units.ts sets them up and keeps their cars (role `block`); once the player
 * is past (or after `ROADBLOCKS.for` s) the cars join the chase.
 *
 * Pure: the road graph, no three.js or React.
 */
import type { CopId } from '../car/cops';
import type { Point } from '../map/types';
import type { LooseKind, RoadblockProp } from '../geometry/roadblocks';
import { anchorPose, type RoadGraph } from '../routing/graph';
import { spawnAhead, type Spot } from './pursuit';

/**
 * From alert level `from`: seconds between tries at each level (and before the first), the
 * chance a try comes, how far ahead along the road (m: the first one that's a fit, still
 * well ahead of the player as the crow flies),
 * how long the cars wait there at most (s), how far past them the player must be for them
 * to give chase (m), and when a roadblock's pieces go (the player this far from it, with
 * its cars gone, or after `keep` s). Only on streets at least `minRoad` m wide, on the
 * ground, `clear` m or more from a junction (moved along the road to there if need be).
 */
export const ROADBLOCKS = {
  from: 3,
  every: [0, 0, 40, 28],
  first: 15,
  chance: 0.7,
  ahead: [170, 200, 230, 260, 290, 320],
  for: 45,
  passed: 8,
  gone: 260,
  keep: 150,
  minRoad: 8,
  clear: 10,
  /** With no room under the cop cap, chasers out of sight at least this far (m) from the player make way for a roadblock. */
  spareFrom: 80,
  /** Still this far ahead of the player as the crow flies (m) where the road has taken it (round a corner is fine, back behind them isn't). */
  aheadAtLeast: 40,
  /** The cars: side by side across the road this far apart (m, center to center); three on roads at least `three` m wide. */
  apart: 5.4,
  three: 15,
  /** The cones: a row this far in front of the cars (m, toward the player), one every `every` m across the road, this share left out. */
  cones: { row: 7, every: 1.5, missing: 0.15 },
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
  time: number;
}

/** Where a roadblock goes `ahead` m down the road in front of the player, on their own carriageway: its middle there, facing the player, and its width; null if it's no place for one. */
export function roadblockSite(graph: RoadGraph, player: { p: Point; heading: number; z: number }, ahead: number): { p: Point; heading: number; z: number; w: number } | null {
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
  const pose = anchorPose(graph, { edge: spot.edge, s: Math.min(hi, Math.max(lo, spot.s)) });
  // Facing the player: the way back along the road from here.
  const back = Math.cos(pose.heading - spot.heading) > 0 ? pose.heading : pose.heading + Math.PI;
  return { p: pose.p, heading: Math.atan2(Math.sin(back), Math.cos(back)), z: pose.z, w: e.w };
}

/**
 * What the cars leave open across the road, closed with barricades (and drums in the
 * narrow bits), in a row through the middle of the roadblock, so it blocks the whole
 * road: how much of the road each car covers depends on how it's turned (`FILL.car`: a
 * cop car's half length and half width, m).
 */
export const FILL = { car: [2.5, 1.05] as [number, number], edge: 0.3, room: 0.25, barricade: 2.5, drum: 0.8 };

function fillGaps(site: { heading: number; w: number }, cars: { spot: Spot }[], at: (along: number, across: number) => Point): (RoadblockProp & { kind: LooseKind })[] {
  const [L, W] = FILL.car;
  const [fx, fy] = [Math.cos(site.heading), Math.sin(site.heading)];
  const center = at(0, 0);
  // Each car's stretch across the road (m left of the middle).
  const covered = cars
    .map((c) => {
      const across = -(c.spot.p[0] - center[0]) * fy + (c.spot.p[1] - center[1]) * fx;
      const turn = c.spot.heading - site.heading;
      const half = Math.abs(L * Math.sin(turn)) + Math.abs(W * Math.cos(turn)) + FILL.room;
      return [across - half, across + half] as [number, number];
    })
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
  let x = -site.w / 2 + FILL.edge;
  for (const [a, b] of covered) {
    if (a > x) fill(x, a);
    x = Math.max(x, b);
  }
  fill(x, site.w / 2 - FILL.edge);
  return out;
}

/** A roadblock's layout: a straight wall across the road, a V pointing at the player, two staggered rows, a row all angled the same way, or a wall leaving a gap on one side with a car waiting behind it. */
export type RoadblockShape = 'wall' | 'vee' | 'stagger' | 'angled' | 'gap';
export const ROADBLOCK_SHAPES: RoadblockShape[] = ['wall', 'vee', 'stagger', 'angled', 'gap'];

/** The cars a roadblock is made of, by alert level: the level's own cop car, or SUVs (light ones at level 3, light or heavy at 4). */
function carsFor(level: number, chaser: CopId): CopId[] {
  return level >= 4 ? [chaser, 'light-suv', 'suv'] : [chaser, 'light-suv'];
}

/**
 * The cars (where, and which car) and the loose pieces for a roadblock at `site` (see
 * `ROADBLOCKS`), by alert level (`level`, its cop car `chaser`): a layout picked by chance
 * (`shape` to choose one), each car a little off its exact place.
 */
export function roadblockLayout(site: { p: Point; heading: number; z: number; w: number }, random: () => number, level = 3, chaser: CopId = 'tuner', shape?: RoadblockShape): { shape: RoadblockShape; cars: { spot: Spot; kind: CopId }[]; pieces: (RoadblockProp & { kind: LooseKind })[] } {
  const R = ROADBLOCKS;
  const [fx, fy] = [Math.cos(site.heading), Math.sin(site.heading)];
  const [lx, ly] = [-fy, fx];
  const at = (along: number, across: number): Point => [site.p[0] + fx * along + lx * across, site.p[1] + fy * along + ly * across];
  const wrapped = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
  const kind = shape ?? ROADBLOCK_SHAPES[Math.floor(random() * ROADBLOCK_SHAPES.length)];
  const wide = site.w >= R.three;
  // Where each car goes (m toward the player, m to the left) and its heading off the road's (rad, from facing the player).
  const places: [number, number, number][] = [];
  const across = (n: number, apart: number) => Array.from({ length: n }, (_, i) => (i - (n - 1) / 2) * apart);
  const same = random() < 0.5;
  if (kind === 'wall') across(wide ? 3 : 2, R.apart).forEach((x, i) => places.push([0, x, Math.PI / 2 * (same || i % 2 === 0 ? 1 : -1)]));
  else if (kind === 'vee') {
    // The middle car nearest the player, the outer ones swept back and turned in.
    const xs = across(wide ? 3 : 2, R.apart + 0.2);
    for (const x of xs) places.push([1.5 - 0.45 * Math.abs(x), x, Math.PI / 2 + Math.sign(x) * 0.45]);
  } else if (kind === 'stagger') {
    const xs = across(wide ? 3 : 2, R.apart * 0.9);
    xs.forEach((x, i) => places.push([i % 2 ? -6 : 0, x, Math.PI / 2 * (same ? 1 : i % 2 ? -1 : 1)]));
  } else if (kind === 'angled') {
    // All the same way, a third of a turn off square.
    const turn = (random() < 0.5 ? 1 : -1) * 0.6;
    for (const x of across(wide ? 3 : 2, R.apart + 0.3)) places.push([0, x, Math.PI / 2 + turn]);
  } else {
    // A wall on one side, the other side open, a car waiting behind the gap facing the player.
    const side = random() < 0.5 ? 1 : -1;
    const n = wide ? 2 : 1;
    const edge = site.w / 2 - 2.7;
    for (let i = 0; i < n; i++) places.push([0, side * (edge - i * R.apart), Math.PI / 2]);
    places.push([-8, -side * Math.max(1.5, edge - R.apart * 0.5), 0]);
  }
  const kinds = carsFor(level, chaser);
  // One car for the roadblock, now and then another of the pool mixed in.
  const main = kinds[Math.floor(random() * kinds.length)];
  const cars = places.map(([along, x, turn]) => {
    const heading = wrapped(site.heading + turn + (random() - 0.5) * 0.24);
    const k = random() < 0.25 ? kinds[Math.floor(random() * kinds.length)] : main;
    return { spot: { p: at(along + (random() - 0.5) * 1.2, x + (random() - 0.5) * 0.8), heading, z: site.z }, kind: k };
  });
  const pieces: (RoadblockProp & { kind: LooseKind })[] = [];
  const width = site.w - 1.2;
  const cones = Math.max(2, Math.floor(width / R.cones.every) + 1);
  for (let i = 0; i < cones; i++) {
    if (random() < R.cones.missing) continue;
    const x = -width / 2 + (width * i) / (cones - 1);
    pieces.push({ kind: 'cone', p: at(R.cones.row + (random() - 0.5) * 0.8, x), rot: site.heading });
  }
  pieces.push(...fillGaps(site, cars, at));
  return { shape: kind, cars, pieces };
}
