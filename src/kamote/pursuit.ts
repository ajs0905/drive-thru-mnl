/**
 * How a cop drives in a chase: the pedals and steering for one physics step, the same
 * kind of input the player gives (car/controls.ts), so cops run on the same handling.
 * Pure. What it does, in order of priority:
 *
 * - **Hold**: in sight, close enough to bust (`hold` m) and the player (nearly) stopped:
 *   it stops where it is and waits. Pushing a stopped player away only stopped the
 *   BUSTED bar from filling.
 * - **Close** (in sight, within `direct` m): it drives for a spot by the player and stops
 *   there: behind a player it's following, or ahead of one coming at it (a block), at a
 *   speed it can still stop from in time. With a slot (`SlotName`, given out by
 *   kamote/units.ts so several cops spread round the player), a cop going the player's
 *   way drives for its slot instead: beside a door, or ahead of the player. Past `closeAlways` m it only cuts across like
 *   this when the way by road is `shortcut` times as long or more (a plaza, a lot), not to
 *   round a corner. The drive only says it sees the player when they're on the same level
 *   (a player up on a flyover isn't one to drive straight at).
 * - **Off the roads**: with the player in a plaza, a lot or another open space (away from
 *   where its route ends), it goes straight for them from further (`directOffRoad` m),
 *   and from its route's end goes on in after them even out of sight, instead of
 *   circling round the end of the road.
 * - **Route** (further, or out of sight): it follows a route (planned about once a second,
 *   `PURSUIT.replan`) to the player, or out of sight to where it last saw the player and
 *   on the way the player was going (`huntTarget`), with pure pursuit steering, slowing for bends and for
 *   the route's end. Where it is along the route is looked for only a short way around
 *   the last answer: a route round a block passes near itself, and jumping to the far side
 *   sent the cop away.
 * - **Turn**: whatever it's heading for is behind it: it stops, then reverses with the
 *   wheels turned to swing its nose round, then drives on (a car can't turn standing
 *   still, and circling forward on full lock hit the parked cars).
 * - **Feelers**: three rays ahead (the drive casts them, `Feelers`) against buildings,
 *   parked cars, traffic and the player: it steers away from the nearer side and slows
 *   for what's ahead, so it goes round parked cars and doesn't ram.
 * - **Stuck** (wanting to move, not moving): it backs up a moment steering the other way,
 *   then tries again.
 *
 * `spawnBehind` finds where a chase's first cop starts: on the road, a distance back along
 * the way the player came, in the right-hand lane, facing the player's way.
 */
import type { DriveInput } from '../car/controls';
import type { Point } from '../map/types';
import { anchorPose, snap, type RoadGraph } from '../routing/graph';
import { pointOnRoute, type Route } from '../routing/route';

export const PURSUIT = {
  /** Seconds between routes to the player, and what a U-turn costs a cop in them (s). */
  replan: 1,
  uturn: 4,
  /** In sight and this close (m): straight for a spot by the player, across open ground like a player would (further out it keeps to the roads); past `closeAlways` m only when the road way is `shortcut` times as long or more. */
  direct: 60,
  closeAlways: 25,
  shortcut: 1.5,
  /** The player off the roads (more than `offRoad` m from where its route ends: a plaza, a lot, an open space): in sight within `directOffRoad` m it goes straight for them; and at its route's end (within `routeEnd` m) it drives on for them, seen or not, instead of circling there. */
  offRoad: 12,
  directOffRoad: 120,
  routeEnd: 12,
  /** The cops' roads go against one-ways, at this many times the time; out of sight it heads where it last saw the player, then on the way the player was going for up to `guessFor` s of the player's speed then. */
  againstOneWay: 1.3,
  guessFor: 6,
  /** In sight, this close (m, center to center) and the player under `holdSpeed` (m/s): stop and wait. */
  hold: 7.5,
  holdSpeed: 2,
  /** The spot behind the player (m, center to center), plus `gapPerSpeed` s of the player's speed, less `lead` s of it (aiming at where a moving player will be); never nearer than `minGap`. */
  gap: 7.5,
  gapPerSpeed: 0.1,
  lead: 0.9,
  minGap: 7,
  /** The spot ahead of a player coming at the cop (a block): this far (m), plus `blockPerSpeed` s of the player's speed. */
  block: 9,
  blockPerSpeed: 0.6,
  /** Braking it plans with when closing in (m/s^2): well under what the brakes can do, as they bite late. */
  closing: 5,
  /** Within this far (m) of its spot it has arrived: it matches the player's speed (and to stop, brakes firmly instead of rolling on). */
  arrive: 1.5,
  /** Steering: full lock at this heading error (rad) and over. */
  fullLock: 0.4,
  /** Following a route: look-ahead (m) for steering, base plus seconds of speed, clamped (aiming further cut the corners across the sidewalks). */
  look: 6,
  lookPerSpeed: 0.4,
  lookMax: 18,
  /** Following a route: where it is along it is looked for this far back and ahead (m) of the last answer. */
  trackBack: 10,
  trackAhead: 45,
  /** Following a route: slowest speed (m/s) for the sharpest bend ahead (`bend` rad of turn or more). */
  slowest: 7,
  bend: 1.7,
  /** Share of the car's top speed it drives at. */
  topShare: 1,
  /** Turning round: what it heads for this far off its nose (rad) or more; it brakes to under `turnSpeed` (m/s), reverses until it's within `turnDone` rad, for at most `turnFor` s. */
  turnFrom: 2,
  turnSpeed: 2,
  turnDone: 1.1,
  turnFor: 2.5,
  /** Seconds it drives forward after a turn round before it may reverse again. */
  turnRest: 1.5,
  /** Feelers: how far ahead they reach (m: base plus seconds of speed, clamped), how hard it steers away (full lock at 1), and the room it keeps (m). */
  feel: 5,
  feelPerSpeed: 0.9,
  feelMax: 26,
  avoid: 1.4,
  room: 2.5,
  /** Nearly stopped (m/s) for `stuckAfter` s while wanting to go faster than `stuckWant` (m/s): back up for `backFor` s. */
  stuckSpeed: 1,
  stuckWant: 1.5,
  stuckAfter: 1.5,
  backFor: 1.3,
};

/**
 * Where a cop takes up position round the player (kamote/units.ts hands them out): behind,
 * beside the left or right door, or ahead. `SLOT` sets them: the doors `door` m to the
 * side and `doorBack` m back (a loose door at alert level 1: `looseDoor` and `looseBack`),
 * ahead `ahead` m plus `aheadPerSpeed` s of the player's speed. While closing on a door
 * or ahead it steers for a point `steerAhead` m (at least, or half a second of speed)
 * past its spot, so it runs alongside instead of cutting in.
 */
export type SlotName = 'behind' | 'left' | 'right' | 'ahead';

export const SLOT = { door: 3.6, doorBack: 1, looseDoor: 5, looseBack: 4, ahead: 12, aheadPerSpeed: 0.6, steerAhead: 4 };

/** A slot's spot from the player (m): along the way it points (ahead positive), and to its left. `speed` is the player's (m/s). */
export function slotOffset(slot: SlotName, speed: number, loose = false): [number, number] {
  const P = PURSUIT;
  const ahead = Math.max(0, speed);
  if (slot === 'left' || slot === 'right') {
    const side = slot === 'left' ? 1 : -1;
    return loose ? [-SLOT.looseBack, side * SLOT.looseDoor] : [-SLOT.doorBack, side * SLOT.door];
  }
  if (slot === 'ahead') return [SLOT.ahead + ahead * SLOT.aheadPerSpeed, 0];
  return [-Math.max(P.minGap, P.gap + ahead * P.gapPerSpeed - ahead * P.lead), 0];
}

/** A slot's spot on the map for a player. */
export function slotPoint(slot: SlotName, player: Moving, loose = false): Point {
  const [along, left] = slotOffset(slot, player.speed, loose);
  const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
  return [player.p[0] + fx * along - fy * left, player.p[1] + fy * along + fx * left];
}

/** What the cop is doing (for the `?debug` minimap). */
export type CopMode = 'route' | 'close' | 'hold' | 'turn' | 'back';

export interface Driver {
  /** The route to the player, and how far along it the cop is (m). */
  route: Route | null;
  s: number;
  /** Seconds until it wants a new route. */
  replanIn: number;
  stuck: number;
  backing: number;
  /** Seconds into a turn round (reversing), or 0; and seconds before it may start another. */
  turning: number;
  turnRest: number;
  mode: CopMode;
}

export function newDriver(): Driver {
  return { route: null, s: 0, replanIn: 0, stuck: 0, backing: 0, turning: 0, turnRest: 0, mode: 'route' };
}

/** Where a car is (map space), where it points (radians counter-clockwise from east), and its forward speed (m/s). */
export interface Moving {
  p: Point;
  heading: number;
  speed: number;
}

/** How far (m) the three feelers reach before hitting something: ahead-left, ahead, ahead-right (Infinity: clear). */
export interface Feelers {
  left: number;
  ahead: number;
  right: number;
}

export const CLEAR: Feelers = { left: Infinity, ahead: Infinity, right: Infinity };

/** The feelers' angle off the nose (rad), and how far they reach at a speed (m/s). */
export const FEELER_ANGLE = 0.45;
export function feelerReach(speed: number): number {
  return Math.min(PURSUIT.feelMax, PURSUIT.feel + PURSUIT.feelPerSpeed * Math.max(0, speed));
}

/**
 * Where a cop that has lost sight of the player heads: where it last saw the player, then
 * on along the way the player was going, as far as the player would have got in up to
 * `PURSUIT.guessFor` s at the speed it had.
 */
export function huntTarget(last: Moving, unseenFor: number): Moving {
  const go = Math.max(0, last.speed) * Math.min(unseenFor, PURSUIT.guessFor);
  return { p: [last.p[0] + Math.cos(last.heading) * go, last.p[1] + Math.sin(last.heading) * go], heading: last.heading, speed: last.speed };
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

/** How far along a route a point is (m), looking only from `from` to `to` m along it. */
export function trackRoute(route: Route, p: Point, from: number, to: number): number {
  const { points, acc } = route;
  let best = { s: clamp(from, 0, route.length), off: Infinity };
  for (let i = 0; i + 1 < points.length; i++) {
    if (acc[i + 1] < from || acc[i] > to) continue;
    const [a, b] = [points[i], points[i + 1]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const l2 = dx * dx + dy * dy || 1;
    const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2, 0, 1);
    const off = Math.hypot(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
    if (off < best.off) best = { s: acc[i] + t * Math.sqrt(l2), off };
  }
  return best.s;
}

/** Whether the cop, with a route, goes straight for the player (or its slot) instead of along it. */
function closeIn(route: Route, s: number, cop: Moving, player: Moving, seen: boolean, dist: number): boolean {
  const P = PURSUIT;
  const end = route.points[route.points.length - 1];
  const offRoad = Math.hypot(end[0] - player.p[0], end[1] - player.p[1]) > P.offRoad;
  if (seen && (dist < P.direct || (offRoad && dist < P.directOffRoad)) && (dist < P.closeAlways || offRoad || route.length - s > P.shortcut * dist)) return true;
  // At the end of the road way to a player off the roads: on in, seen or not.
  return offRoad && dist < P.directOffRoad && Math.hypot(end[0] - cop.p[0], end[1] - cop.p[1]) < P.routeEnd;
}

/** The cop's input for this step. `top` is its car's top speed (m/s); `feel`, what its feelers found; `slot`, where round the player it goes (`loose`: the level 1 door). */
export function pursue(d: Driver, cop: Moving, player: Moving, seen: boolean, top: number, dt: number, out: DriveInput, feel: Feelers = CLEAR, slot: SlotName = 'behind', loose = false): DriveInput {
  const P = PURSUIT;
  const dist = Math.hypot(player.p[0] - cop.p[0], player.p[1] - cop.p[1]);
  const ahead = Math.max(0, player.speed);
  let aim: Point = player.p;
  let want: number;
  if (seen && dist < P.hold && Math.abs(player.speed) < P.holdSpeed) {
    d.mode = 'hold';
    want = 0;
  } else if (!d.route || closeIn(d.route, d.s, cop, player, seen, dist)) {
    d.mode = 'close';
    const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
    // Ahead of the player (in front of its nose): block it there; otherwise follow behind.
    const inFront = (cop.p[0] - player.p[0]) * fx + (cop.p[1] - player.p[1]) * fy > 0;
    const blockAt = P.block + ahead * P.blockPerSpeed;
    if (slot !== 'behind' && Math.cos(cop.heading - player.heading) > 0.3) {
      // Going the player's way: to its slot, at the player's speed plus what it can still
      // shed in time (or less, past it), steering for a point beyond it to run alongside.
      const spot = slotPoint(slot, player, loose);
      const along = (spot[0] - cop.p[0]) * fx + (spot[1] - cop.p[1]) * fy;
      const toSpot = Math.hypot(spot[0] - cop.p[0], spot[1] - cop.p[1]);
      const closing = toSpot < P.arrive ? 0 : Math.sqrt(2 * P.closing * Math.max(0, toSpot - 1));
      want = along >= 0 ? ahead + closing : Math.max(0, ahead - Math.sqrt(2 * P.closing * Math.max(0, -along - 1)));
      const past = Math.max(SLOT.steerAhead, ahead * 0.5);
      aim = [spot[0] + fx * past, spot[1] + fy * past];
    } else if (inFront && dist < blockAt) {
      // Already between the player and its block spot: stop right here, facing the player.
      want = 0;
    } else {
      const back = inFront ? -blockAt : Math.max(P.minGap, P.gap + ahead * P.gapPerSpeed - ahead * P.lead);
      aim = [player.p[0] - fx * back, player.p[1] - fy * back];
      const toAim = Math.hypot(aim[0] - cop.p[0], aim[1] - cop.p[1]);
      // Following, it matches the player's speed; blocking, the spot comes at it at the player's speed, so it leaves that much less.
      const closing = toAim < P.arrive ? 0 : Math.sqrt(2 * P.closing * Math.max(0, toAim - 1));
      want = inFront ? Math.max(0, closing - ahead) : ahead + closing;
    }
  } else {
    d.mode = 'route';
    const route = d.route;
    d.s = trackRoute(route, cop.p, d.s - P.trackBack, d.s + P.trackAhead);
    const look = Math.min(P.lookMax, P.look + P.lookPerSpeed * Math.max(0, cop.speed));
    aim = pointOnRoute(route, Math.min(route.length, d.s + look)).p;
    const h0 = pointOnRoute(route, d.s).heading;
    let turn = 0;
    const span = Math.max(35, cop.speed * 2.5);
    for (let x = 10; x <= span; x += 5) turn = Math.max(turn, Math.abs(wrap(pointOnRoute(route, Math.min(route.length, d.s + x)).heading - h0)));
    want = Math.max(P.slowest, top * (1 - turn / P.bend));
    // The route ends at the player: arrive at the player's pace, not flat out.
    want = Math.min(want, ahead + Math.sqrt(2 * P.closing * Math.max(0, route.length - d.s - P.gap)));
  }
  want = clamp(want, 0, top * P.topShare);
  const err = wrap(Math.atan2(aim[1] - cop.p[1], aim[0] - cop.p[0]) - cop.heading);
  let steer = clamp(err / P.fullLock, -1, 1);

  // Feelers: steer away from the nearer side, slow for what's in front.
  const reach = feelerReach(cop.speed);
  const near = (x: number) => (x < reach ? 1 - x / reach : 0);
  const [l, c, r] = [near(feel.left), near(feel.ahead), near(feel.right)];
  if (d.mode !== 'hold') {
    const away = r - l || (c > 0 ? Math.sign(steer || 1) : 0);
    steer = clamp(steer + P.avoid * (away * Math.max(l, r, c)), -1, 1);
    want = Math.min(want, Math.sqrt(2 * P.closing * Math.max(0, feel.ahead - P.room)));
  }

  out.handbrake = false;
  out.steer = steer;
  out.throttle = 0;
  out.brake = 0;
  if (cop.speed < want - 0.3) out.throttle = clamp((want - cop.speed) * 0.5, 0.3, 1);
  // Stopping: brake all the way down (rolling on, it nudged a stopped player). Not under
  // 0.6 m/s, where the brake pedal starts reversing.
  else if (want < 0.5 && cop.speed > 0.6) out.brake = 1;
  else if (cop.speed > want + 1.5 && cop.speed > 0.5) out.brake = clamp((cop.speed - want) * 0.25, 0.2, 1);

  // Turning round for something behind it: stop, then reverse with the wheels turned to
  // swing the nose round; then (or after `turnFor` s of it) forward again for a while
  // before it may reverse again, so it can't back up forever.
  d.turnRest = Math.max(0, d.turnRest - dt);
  if (d.mode !== 'hold' && d.backing <= 0 && d.turnRest <= 0 && (d.turning > 0 || Math.abs(err) > P.turnFrom)) {
    d.mode = 'turn';
    if (d.turning === 0 && cop.speed > P.turnSpeed) {
      out.throttle = 0;
      out.brake = 1;
    } else if (d.turning < P.turnFor && Math.abs(err) > P.turnDone) {
      d.turning += dt;
      out.throttle = 0;
      out.brake = 1; // stopped, the brake pedal reverses
      out.steer = -Math.sign(err);
    } else {
      d.turning = 0;
      d.turnRest = P.turnRest;
    }
  }

  // Stuck against something: back up, turning the other way.
  d.stuck = d.backing <= 0 && d.turning === 0 && want > P.stuckWant && Math.abs(cop.speed) < P.stuckSpeed ? d.stuck + dt : 0;
  if (d.stuck > P.stuckAfter) {
    d.backing = P.backFor;
    d.stuck = 0;
  }
  if (d.backing > 0) {
    d.mode = 'back';
    d.backing -= dt;
    out.throttle = 0;
    out.brake = 1;
    out.steer = -steer;
  }
  return out;
}

/**
 * Catching up (rubber-banding): a cop that has fallen far behind (`far` m) or lost sight
 * of the player may get more engine and top speed, by chance. It rolls once each time it
 * falls behind: `chance` of a boost of `least` to `most` (a share of its power), none
 * otherwise; then it keeps that until it's back close (`near` m) and in sight, which
 * re-arms the roll. In sight, the boost fades out toward `near`; close and in sight, none.
 */
export const CATCH_UP = { chance: 0.55, least: 0.08, most: 0.2, far: 120, near: 40 };

export interface CatchUp {
  /** Rolled for this time behind, and the boost it got (0: none). */
  rolled: boolean;
  boost: number;
}

export function newCatchUp(): CatchUp {
  return { rolled: false, boost: 0 };
}

/** The boost this step (a share of the cop's power), given how far the player is (m) and whether the cop sees them. `random` gives 0..1. */
export function catchUp(c: CatchUp, dist: number, seen: boolean, random: () => number): number {
  const C = CATCH_UP;
  if (seen && dist < C.near) {
    c.rolled = false;
    c.boost = 0;
    return 0;
  }
  if (!c.rolled && (dist > C.far || !seen)) {
    c.rolled = true;
    c.boost = random() < C.chance ? C.least + random() * (C.most - C.least) : 0;
  }
  if (!c.rolled) return 0;
  return seen ? c.boost * clamp((dist - C.near) / (C.far - C.near), 0, 1) : c.boost;
}

/** A car's spec with `boost` more engine and top speed (catching up). */
export function boosted<S extends { tuning: { engineForce: number; topSpeed: number } }>(spec: S, boost: number): S {
  if (boost <= 0) return spec;
  return { ...spec, tuning: { ...spec.tuning, engineForce: spec.tuning.engineForce * (1 + boost), topSpeed: spec.tuning.topSpeed * (1 + boost) } };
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
