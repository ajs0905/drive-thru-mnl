/**
 * How a cop drives in a chase: the pedals and steering for one physics step, the same
 * kind of input the player gives (car/controls.ts), so cops run on the same handling.
 * Pure.
 *
 * - **Far, or out of sight**: it follows a route to the player (the game plans one about
 *   once a second, `PURSUIT.replan`) with pure pursuit steering, slowing for bends ahead
 *   and for the route's end (where the player was).
 * - **Close and in sight** (`PURSUIT.direct`): it drives straight for a spot just behind
 *   the player (further back the faster the player goes, a little ahead of where a moving
 *   player is now), at a speed it can still stop from by the time it gets there. A
 *   stopped player gets a cop pulled up close behind: that's what fills the BUSTED bar.
 * - **Stuck** (asking to go, not moving): it backs up for a moment, steering the other way.
 *
 * `spawnBehind` finds where a chase's first cop starts: on the road, a distance back along
 * the way the player came, in the right-hand lane, facing the player's way.
 */
import type { DriveInput } from '../car/controls';
import type { Point } from '../map/types';
import { anchorPose, snap, type RoadGraph } from '../routing/graph';
import { pointOnRoute, progressOnRoute, type Route } from '../routing/route';

export const PURSUIT = {
  /** Seconds between routes to the player. */
  replan: 1,
  /** In sight and this close (m): straight for the player. */
  direct: 55,
  /** Where it aims behind the player (m, center to center), plus `gapPerSpeed` s of the player's speed; and `lead` s ahead of a moving player. */
  gap: 7,
  gapPerSpeed: 0.35,
  lead: 0.5,
  /** Braking it plans with when closing in (m/s^2): gentler than the brakes can do. */
  closing: 5,
  /** Steering: full lock at this heading error (rad) and over. */
  fullLock: 0.4,
  /** Following a route: look-ahead (m) for steering, base plus seconds of speed, clamped. */
  look: 8,
  lookPerSpeed: 0.55,
  lookMax: 26,
  /** Following a route: slowest speed (m/s) for the sharpest bend ahead (`bend` rad of turn or more). */
  slowest: 7,
  bend: 1.6,
  /** Share of the car's top speed it drives at. */
  topShare: 0.97,
  /** Nearly stopped (m/s) for `stuckAfter` s while asking to go: back up for `backFor` s. */
  stuckSpeed: 1,
  stuckAfter: 1.5,
  backFor: 1.3,
};

export interface Driver {
  /** The route to the player, and how far along it the cop is (m). */
  route: Route | null;
  s: number;
  /** Seconds until it wants a new route. */
  replanIn: number;
  stuck: number;
  backing: number;
}

export function newDriver(): Driver {
  return { route: null, s: 0, replanIn: 0, stuck: 0, backing: 0 };
}

/** Where a car is (map space), where it points (radians counter-clockwise from east), and its forward speed (m/s). */
export interface Moving {
  p: Point;
  heading: number;
  speed: number;
}

/** True once every `PURSUIT.replan` s: time to plan a new route to the player. */
export function wantsRoute(d: Driver, dt: number): boolean {
  d.replanIn -= dt;
  if (d.replanIn > 0) return false;
  d.replanIn = PURSUIT.replan;
  return true;
}

/** A new route to the player (or none found: the cop then drives straight for the player). */
export function setRoute(d: Driver, route: Route | null) {
  d.route = route;
  d.s = 0;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The cop's input for this step. `top` is its car's top speed (m/s). */
export function pursue(d: Driver, cop: Moving, player: Moving, seen: boolean, top: number, dt: number, out: DriveInput): DriveInput {
  const P = PURSUIT;
  const dist = Math.hypot(player.p[0] - cop.p[0], player.p[1] - cop.p[1]);
  let aim: Point;
  let want: number;
  if ((seen && dist < P.direct) || !d.route) {
    const ahead = Math.max(0, player.speed);
    const back = P.gap + ahead * P.gapPerSpeed - ahead * P.lead;
    aim = [player.p[0] - Math.cos(player.heading) * back, player.p[1] - Math.sin(player.heading) * back];
    const toAim = Math.hypot(aim[0] - cop.p[0], aim[1] - cop.p[1]);
    // Is the spot still ahead of the cop? Past it, it slows right down and turns back.
    const facing = Math.cos(Math.atan2(aim[1] - cop.p[1], aim[0] - cop.p[0]) - cop.heading);
    want = facing > 0 ? ahead + Math.sqrt(2 * P.closing * Math.max(0, toAim - 1)) : 0;
  } else {
    const route = d.route;
    d.s = progressOnRoute(route, cop.p, d.s).s;
    const look = Math.min(P.lookMax, P.look + P.lookPerSpeed * Math.max(0, cop.speed));
    aim = pointOnRoute(route, Math.min(route.length, d.s + look)).p;
    const h0 = pointOnRoute(route, d.s).heading;
    let turn = 0;
    const span = Math.max(35, cop.speed * 2.5);
    for (let x = 10; x <= span; x += 5) turn = Math.max(turn, Math.abs(wrap(pointOnRoute(route, Math.min(route.length, d.s + x)).heading - h0)));
    want = Math.max(P.slowest, top * (1 - turn / P.bend));
    // The route ends at the player: arrive at the player's pace, not flat out.
    const left = route.length - d.s;
    want = Math.min(want, Math.max(0, player.speed) + Math.sqrt(2 * P.closing * Math.max(0, left - P.gap)));
  }
  want = clamp(want, 0, top * P.topShare);
  const err = wrap(Math.atan2(aim[1] - cop.p[1], aim[0] - cop.p[0]) - cop.heading);
  const steer = clamp(err / P.fullLock, -1, 1);

  out.handbrake = false;
  out.steer = steer;
  out.throttle = 0;
  out.brake = 0;
  if (cop.speed < want - 0.3) out.throttle = clamp((want - cop.speed) * 0.5, 0.3, 1);
  else if (cop.speed > want + 1.5 && cop.speed > 0.5) out.brake = clamp((cop.speed - want) * 0.25, 0.2, 1);

  // Stuck against something: back up, turning the other way.
  d.stuck = out.throttle > 0.5 && Math.abs(cop.speed) < P.stuckSpeed ? d.stuck + dt : 0;
  if (d.stuck > P.stuckAfter) {
    d.backing = P.backFor;
    d.stuck = 0;
  }
  if (d.backing > 0) {
    d.backing -= dt;
    out.throttle = 0;
    out.brake = 1; // stopped, the brake pedal reverses
    out.steer = -steer;
  }
  return out;
}

/** Where a road position is: map point, heading, height (m). */
export interface Spot {
  p: Point;
  heading: number;
  z: number;
}

/**
 * A spot `back` meters behind the player along the roads it came by (through junctions,
 * the way that runs straightest into the player's road), in the right-hand lane, facing
 * the way the player drives. Null off the road network.
 */
export function spawnBehind(graph: RoadGraph, player: Spot, back: number): Spot | null {
  const at = snap(graph, player.p, { heading: player.heading, z: player.z, reach: 30 });
  if (!at) return null;
  let edge = at.edge;
  const first = graph.edges[edge];
  // Going against a one-way: "behind" is further along it, facing the other way.
  const against = Math.cos(player.heading - anchorPose(graph, at).heading) < 0;
  let s = against ? at.s + back : at.s - back;
  for (let guard = 0; guard < 12 && (s < 0 || s > graph.edges[edge].length); guard++) {
    const e = graph.edges[edge];
    // Behind the start: an edge arriving there; past the end: one leaving. The straightest.
    const options = against ? graph.out[e.to] : graph.inc[e.from];
    const h0 = anchorPose(graph, { edge, s: against ? e.length : 0 }).heading;
    let best = -1;
    let bestCos = -2;
    for (const ei of options) {
      const x = graph.edges[ei];
      if (ei === e.twin || !x.main) continue;
      const h = anchorPose(graph, { edge: ei, s: against ? 0 : x.length }).heading;
      const c = Math.cos(h - h0);
      if (c > bestCos) [best, bestCos] = [ei, c];
    }
    if (best < 0) {
      s = clamp(s, 0, e.length);
      break;
    }
    s = against ? s - e.length : s + graph.edges[best].length;
    edge = best;
  }
  const e = graph.edges[edge];
  const pose = anchorPose(graph, { edge, s: clamp(s, 0, e.length) });
  const heading = against ? pose.heading + Math.PI : pose.heading;
  const off = e.oneway || first.oneway ? 0 : Math.min(e.w / 4, 2);
  return { p: [pose.p[0] + Math.sin(heading) * off, pose.p[1] - Math.cos(heading) * off], heading: wrap(heading), z: pose.z };
}
