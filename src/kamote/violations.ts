/**
 * Kamote Mode's traffic violations: what the player's driving breaks, frame by frame.
 * Pure (no three.js or React): the game session steps it with where the car is and how
 * fast it goes, against the road graph, the live traffic signals and the stop signs.
 *
 * - **Beating the red light**: crossing a signalled approach's stop line (where the
 *   traffic stops, just before the junction) while it shows red. Amber doesn't count.
 * - **Counterflow**: against a one-way, or on the wrong (left) side of a two-way road
 *   wide enough for two lanes, for `KAMOTE.wrongFor` s. Not inside junctions, where
 *   turning cars cut across.
 * - **Overspeeding**: over the limit for `KAMOTE.speedingFor` s. In free roam the limit
 *   is `KAMOTE.freeRoamKmh`; while the cops are alerted it's the road's posted limit
 *   (its `maxspeed` tag, or 60 on primary and trunk roads and 40 on the rest, the same
 *   rule as the speed limit signs) plus `KAMOTE.alertedOverKmh`.
 * - **Disregarding a stop sign**: crossing a stop sign's line without slowing under
 *   `KAMOTE.stopKmh` in the `KAMOTE.stopZone` m before it.
 * - **Reckless property damage**: knocking over or breaking street furniture, signs,
 *   cones and barriers (a counter the drive keeps). A spree within `damageWindow` s is one.
 * - **Ramming a patrol unit**: hits on cop cars (a counter, once there are cops), each
 *   hit more than `ramWindow` s after the last one counts again.
 * - **Reckless driving**: the player's car hitting a traffic or parked car (a counter the
 *   drive keeps: only hits the player drives into, not being hit), a run of hits within
 *   `carHitWindow` s of each other being one.
 *
 * Each one re-arms: a long stretch of speeding or counterflow is one violation, and the
 * next needs the car back within the rules for `KAMOTE.rearmFor` s first.
 */
import { hypot2 } from '../map/hypot';
import { anchorPose, snap, type RoadGraph } from '../routing/graph';
import type { Dressing, Point, Road } from '../map/types';
import { internalEdge } from '../traffic/junctions';
import type { Lamp } from '../traffic/signals';

export type ViolationKind = 'red-light' | 'counterflow' | 'speeding' | 'stop-sign' | 'property' | 'ramming' | 'reckless';

/** What each violation is called on screen, and what it's worth toward the alert level (tuned in K6). */
export const VIOLATIONS: Record<ViolationKind, { label: string; points: number }> = {
  'red-light': { label: 'BEATING THE RED LIGHT', points: 3 },
  counterflow: { label: 'COUNTERFLOW', points: 3 },
  speeding: { label: 'OVERSPEEDING', points: 2 },
  'stop-sign': { label: 'DISREGARDING A STOP SIGN', points: 2 },
  property: { label: 'RECKLESS PROPERTY DAMAGE', points: 1 },
  ramming: { label: 'RAMMING A PATROL UNIT', points: 4 },
  reckless: { label: 'RECKLESS DRIVING', points: 2 },
};

export const KAMOTE = {
  /** Free roam speed limit (km/h), and how far over the posted limit counts while the cops are alerted. */
  freeRoamKmh: 80,
  alertedOverKmh: 10,
  /** Seconds over the limit before it counts. */
  speedingFor: 1,
  /** Seconds the wrong way (or on the wrong side) before it counts. */
  wrongFor: 1,
  /** Seconds back within the rules before speeding or counterflow can count again. */
  rearmFor: 2,
  /** Speeding re-arms below the limit by this much (km/h), so hovering at it doesn't count twice. */
  rearmUnderKmh: 10,
  /** The wrong side of a two-way road: the car's middle this far (m) left of the centerline, on roads at least `twoLaneWidth` m wide. */
  wrongSide: 0.8,
  twoLaneWidth: 6,
  /** Not counterflow this close (m) to a junction polygon (turning cars cut across), or under `wrongKmh`. */
  junctionRoom: 3,
  wrongKmh: 8,
  /** A stop sign wants the car under this speed (km/h) somewhere in the last `stopZone` m before its line. */
  stopKmh: 10,
  stopZone: 25,
  /** A stop sign belongs to an approach whose stop line is within this far (m). */
  stopSignReach: 12,
  /** On a road: within its half width plus this (m) of the centerline. */
  roadReach: 1.5,
  /** Damage within this many seconds of the last counts as the same spree; hits on cops this far apart count again. */
  damageWindow: 3,
  ramWindow: 1.5,
  /** Hits on traffic and parked cars within this many seconds of the last count as one; only hits driven in faster than `carHitKmh` count (the drive checks). */
  carHitWindow: 3,
  carHitKmh: 10,
  /** A jump farther than this in one step (m) is a reset or a teleport: nothing crossed on the way. */
  jump: 30,
};

const KMH = 3.6;

/** Where the traffic stops on an edge (m along it): before the junction polygon, as traffic/sim.ts. */
export function stopLine(e: RoadGraph['edges'][number]): number {
  return e.length - Math.max(3, e.trimEnd + 1);
}

/** A road's posted speed limit (km/h): its tag, or the speed limit signs' rule. */
export function postedLimit(road: Pick<Road, 'highway' | 'maxspeed'>): number {
  return road.maxspeed ?? (road.highway.startsWith('primary') || road.highway.startsWith('trunk') ? 60 : 40);
}

/**
 * The approach edges a stop sign stands on (pipeline/signs.ts puts each on the right-hand
 * curb just before the junction, facing the traffic coming at it): the edge whose stop
 * line is nearest the sign, within `KAMOTE.stopSignReach`, with the sign on its right and
 * facing against its direction of travel. Short driveways and lot exits count too.
 */
export function stopSignEdges(graph: RoadGraph, dressing: Pick<Dressing, 'k' | 'p' | 'rot'>[]): Set<number> {
  const edges = new Set<number>();
  for (const d of dressing) {
    if (d.k !== 'signstop') continue;
    // The model faces -z: (-sin rot, cos rot) on the map.
    const face: Point = [-Math.sin(d.rot), Math.cos(d.rot)];
    let best = -1;
    let bestD = KAMOTE.stopSignReach;
    const r = KAMOTE.stopSignReach + 40;
    const seen = new Set<number>();
    for (const { item } of graph.grid.query([d.p[0] - r, d.p[1] - r], [d.p[0] + r, d.p[1] + r])) {
      const fwd = graph.edges[item.edge];
      for (const ei of [item.edge, fwd.twin]) {
        if (ei < 0 || seen.has(ei)) continue;
        seen.add(ei);
        const e = graph.edges[ei];
        const at = anchorPose(graph, { edge: ei, s: stopLine(e) });
        const dir: Point = [Math.cos(at.heading), Math.sin(at.heading)];
        const off: Point = [d.p[0] - at.p[0], d.p[1] - at.p[1]];
        const dist = hypot2(off[0], off[1]);
        const right = off[0] * dir[1] - off[1] * dir[0] > 0;
        if (dist < bestD && right && face[0] * dir[0] + face[1] * dir[1] < -0.7) [best, bestD] = [ei, dist];
      }
    }
    if (best >= 0) edges.add(best);
  }
  return edges;
}

/** What the watch needs of the city. */
export interface KamoteWorld {
  graph: RoadGraph;
  roads: Pick<Road, 'highway' | 'maxspeed'>[];
  /** The live signals (traffic/signals.ts): the lamp at the end of an approach edge, if it has one. */
  signals: { edgeLamp(edge: number): Lamp | undefined };
  /** Approach edges with a stop sign (`stopSignEdges`). */
  stopEdges: Set<number>;
}

/** The car, each step: map position, heading (radians counter-clockwise from east), height of the road under it (m), forward speed (m/s), and the drive's counters. */
export interface KamoteCar {
  p: Point;
  heading: number;
  height: number;
  speed: number;
  /** Pieces of street furniture knocked over or broken so far. */
  damage: number;
  /** Hits on cop cars so far. */
  copHits: number;
  /** Hits on traffic and parked cars so far (the player's doing). */
  carHits?: number;
}

export interface Violation {
  kind: ViolationKind;
  /** Seconds into the watch, and where (map space). */
  time: number;
  p: Point;
}

/** Where the car is on the road network, if it's on a road. */
interface OnRoad {
  edge: number;
  s: number;
}

export class ViolationWatch {
  /** Seconds watched. */
  time = 0;
  /** The cops are alerted: speeding goes by the posted limits. */
  alerted = false;
  private readonly world: KamoteWorld;
  private last: OnRoad | null = null;
  private lastP: Point | null = null;
  /** Slowest speed (m/s) in the stop zone of the approach the car is on. */
  private zoneMin = Infinity;
  private over = 0;
  private wrong = 0;
  private speedArmed = true;
  private wrongArmed = true;
  private speedCalm = 0;
  private wrongCalm = 0;
  private damage: number | null = null;
  private damageAt = -Infinity;
  private hits: number | null = null;
  private hitAt = -Infinity;
  private carHits: number | null = null;
  private carHitAt = -Infinity;

  constructor(world: KamoteWorld) {
    this.world = world;
  }

  /** One step: the violations it brought (usually none). */
  step(car: KamoteCar, dt: number): Violation[] {
    this.time += dt;
    const found: Violation[] = [];
    const add = (kind: ViolationKind) => found.push({ kind, time: this.time, p: [car.p[0], car.p[1]] });
    const { graph } = this.world;

    // A reset or a teleport: start over from here.
    if (this.lastP && hypot2(car.p[0] - this.lastP[0], car.p[1] - this.lastP[1]) > KAMOTE.jump) {
      this.last = null;
      this.zoneMin = Infinity;
      this.wrong = 0;
    }
    this.lastP = [car.p[0], car.p[1]];

    const at = snap(graph, car.p, { heading: car.heading, z: car.height, reach: 15, any: true });
    const on: OnRoad | null = at && at.d <= graph.edges[at.edge].w / 2 + KAMOTE.roadReach ? { edge: at.edge, s: at.s } : null;
    const forward = car.speed > 0.5;

    // Stop lines: red lights and stop signs.
    const was = this.last;
    if (was && on && forward) {
      const e = graph.edges[was.edge];
      const line = stopLine(e);
      // Crossed it on the same edge, or (near a small junction) snapped onto the next road
      // right at it, still heading the way the approach goes.
      const crossed =
        was.s < line &&
        (on.edge === was.edge ? on.s >= line : was.s >= line - 4 && on.edge !== e.twin && Math.cos(car.heading - anchorPose(graph, was).heading) > 0.5);
      if (crossed) {
        if (this.world.signals.edgeLamp(was.edge) === 'red') add('red-light');
        if (this.world.stopEdges.has(was.edge) && Math.min(this.zoneMin, car.speed) > KAMOTE.stopKmh / KMH) add('stop-sign');
      }
    }
    if (!on || !was || on.edge !== was.edge) this.zoneMin = Infinity;
    if (on && this.world.stopEdges.has(on.edge)) {
      const line = stopLine(graph.edges[on.edge]);
      if (on.s >= line - KAMOTE.stopZone && on.s < line) this.zoneMin = Math.min(this.zoneMin, Math.abs(car.speed));
    }
    this.last = on;

    // Counterflow.
    let wrongNow = false;
    if (on && car.speed * KMH > KAMOTE.wrongKmh) {
      const e = graph.edges[on.edge];
      const inJunction = on.s < e.trimStart + KAMOTE.junctionRoom || on.s > e.length - e.trimEnd - KAMOTE.junctionRoom;
      if (!inJunction && !internalEdge(e)) {
        const pose = anchorPose(graph, on);
        const along = Math.cos(car.heading - pose.heading);
        if (e.oneway) wrongNow = along < -0.5;
        else if (e.w >= KAMOTE.twoLaneWidth && along > 0.8) {
          const [dx, dy] = [Math.cos(pose.heading), Math.sin(pose.heading)];
          const left = dx * (car.p[1] - pose.p[1]) - dy * (car.p[0] - pose.p[0]);
          wrongNow = left > KAMOTE.wrongSide;
        }
      }
    }
    if (wrongNow) {
      this.wrong += dt;
      this.wrongCalm = 0;
      if (this.wrongArmed && this.wrong >= KAMOTE.wrongFor) {
        add('counterflow');
        this.wrongArmed = false;
      }
    } else {
      this.wrong = 0;
      this.wrongCalm += dt;
      if (this.wrongCalm >= KAMOTE.rearmFor) this.wrongArmed = true;
    }

    // Overspeeding.
    const limit = this.alerted && on ? postedLimit(this.world.roads[graph.edges[on.edge].road]) + KAMOTE.alertedOverKmh : KAMOTE.freeRoamKmh;
    const kmh = Math.abs(car.speed) * KMH;
    if (kmh > limit) {
      this.over += dt;
      if (this.speedArmed && this.over >= KAMOTE.speedingFor) {
        add('speeding');
        this.speedArmed = false;
      }
    } else this.over = 0;
    this.speedCalm = kmh < limit - KAMOTE.rearmUnderKmh ? this.speedCalm + dt : 0;
    if (this.speedCalm >= KAMOTE.rearmFor) this.speedArmed = true;

    // Property damage and hits on cops: counters that only go up.
    if (this.damage !== null && car.damage > this.damage) {
      if (this.time - this.damageAt > KAMOTE.damageWindow) add('property');
      this.damageAt = this.time;
    }
    this.damage = car.damage;
    if (this.hits !== null && car.copHits > this.hits) {
      if (this.time - this.hitAt > KAMOTE.ramWindow) add('ramming');
      this.hitAt = this.time;
    }
    this.hits = car.copHits;
    const carHits = car.carHits ?? 0;
    if (this.carHits !== null && carHits > this.carHits) {
      if (this.time - this.carHitAt > KAMOTE.carHitWindow) add('reckless');
      this.carHitAt = this.time;
    }
    this.carHits = carHits;

    return found;
  }
}
