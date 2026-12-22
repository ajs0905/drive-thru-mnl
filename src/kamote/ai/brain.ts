/**
 * What a cop in a chase does now: a short list of actions, each saying how much it wants to
 * happen in the cop's situation (0: it can't), and the most wanted one gives the order the
 * driver carries out (kamote/ai/driver.ts). Pure. From the most wanted down:
 *
 * - **Strike**: a move on the player under way (kamote/ai/moves.ts).
 * - **Park**: the player (nearly) stopped and the cop by them: it stops where it is and
 *   waits, so the BUSTED bar can fill (pushing a stopped player away only stopped it from
 *   filling). The cops behind others park where the queue ends, and one that can't get any
 *   closer parks there instead of grinding along the rest.
 * - **Block**: a cop ahead, in the player's way, when its part says so (`Tactic.ahead`): it
 *   eases off in front of them (a rolling roadblock), or stops dead until they're past or
 *   stopped, so the cops behind can close the box.
 * - **Swing**: ahead of a player coming at it fast, facing them: it turns round in time to be
 *   going their way as they get to it.
 * - **Station**: going the player's way, to its spot round them (`SlotName`, given out by
 *   kamote/ai/director.ts), at their speed plus what it can still shed
 *   in time; a cop for a spot ahead first pulls out to pass on the freer side.
 * - **Meet**: in front of the player, facing them: a block at the distance it can make.
 * - **Follow**: to its place behind, the ones further back each behind the last and a bit to
 *   the side, in two lines. With nothing on (`calm`) it keeps its distance, and one in front
 *   of the player pulls aside to let them by.
 * - **Travel**: anywhere further or out of sight, along its route (planned by the drive).
 *
 * The first seven only `within reach`: in sight and close (`direct` m, or `closeAlways` with a
 * road round that's as short), or the player off the roads, in a plaza or a lot, where it
 * goes straight in after them.
 *
 * It sees the player's speed change a moment late (`REACT`), later at low levels: braking or
 * a burst of speed shakes a Patrol Sedan off for a second, a level 4 cop hardly.
 */
import type { DriveInput } from '../../car/controls';
import type { Point } from '../../map/types';
import { pointOnRoute } from '../../routing/route';
import { aheadSlot, PURSUIT, SLOT, slotOffset, slotPoint, type Fit, type Moving, type RoadSpot, type SlotName } from '../pursuit';
import { followGap } from '../tactics';
import type { Neighbour } from './crowd';
import { CLEAR, cornerSpeed, steerTo, trackRoute, type Driver, type Feelers, type Order } from './driver';
import { CALM, endMove, NO_TACTIC, PURSUIT_MOVES, queueBack, startMove, type Tactic } from './moves';

/** Overtaking to get ahead: how far (m) past the player's nose it counts as ahead, and how far to the side it passes. */
export const OVERTAKE = { past: 3, side: 3.4, lane: 2.6 };

/** Rolling roadblock: a cop easing off ahead of the player rolls on `under` m/s slower than them, slowing them down, to `least` m/s; it starts once `start` m ahead. */
export const ROLLING = { under: 5, least: 4, start: 5 };

/** How late (s) a cop notices the player speeding up, by alert level; slowing down, `braking` times that (it watches the brake lights). */
export const REACT = { by: [0.9, 0.6, 0.3, 0.12, 0.1], braking: 0.4 };

/** Turning round ahead of a player coming at it faster than `faster` m/s, from `before` s before they meet (and `from` m ahead or more): under way again the same way as they go by, instead of left standing with its nose the wrong way. */
export const SWING = { faster: 11, before: 4.5, from: 15 };

/** Parking by a stopped player: one that gets no closer parks within `near` m; a parked one stays until they're `leave` m off. Followers drive this far (m) to the side of the line, left and right in turn. */
export const PARK = { near: 32, leave: 38, after: 1 };
const STAGGER = 1.7;

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** A cop's situation this step: itself and the player, and where it is in the player's frame. */
interface Situation {
  d: Driver;
  cop: Moving;
  player: Moving;
  seen: boolean;
  top: number;
  feel: Feelers;
  slot: SlotName;
  fit: Fit;
  tactic: Tactic;
  /** Its spot ahead along the road, for a slot ahead. */
  road: RoadSpot | null;
  /** To the player (m); the player's way (a unit vector), and the cop along it and to its left (m). */
  gap: number;
  f: Point;
  along: number;
  left: number;
  /** The player's speed as it has noticed it (m/s). */
  pace: number;
  /** Close enough, with nothing but open ground between, to drive at the player instead of along its route. */
  reach: boolean;
}

interface Action {
  name: string;
  wants: (s: Situation) => number;
  order: (s: Situation) => Order;
}

/** A point in the player's frame: `along` their way, `left` of it. */
const spotBy = (s: Situation, along: number, left = 0): Point => [s.player.p[0] + s.f[0] * along - s.f[1] * left, s.player.p[1] + s.f[1] * along + s.f[0] * left];

/** What the cop can still shed before a spot `m` ahead (m/s). */
const shed = (m: number) => Math.sqrt(2 * PURSUIT.closing * Math.max(0, m - 1));

const stopped = (s: Situation) => Math.abs(s.player.speed) < PURSUIT.holdSpeed;

const strike: Action = {
  name: 'strike',
  wants: (s) => (s.d.move ? 100 : 0),
  order(s) {
    const M = PURSUIT_MOVES;
    const { d, cop, player } = s;
    const ahead = Math.max(0, player.speed);
    const mode = d.move!;
    if (mode === 'pin') return { mode, aim: player.p, want: M.pin.push, set: true };
    if (mode === 'pit' && s.along < M.pit.beside) {
      // Up beside the rear wheel first: from behind it would only bump the bumper. Out to the side before it closes in.
      const out = s.left * d.moveSide;
      return { mode, aim: spotBy(s, s.along + M.pit.reach, d.moveSide * M.pit.clear), want: ahead + (out < M.pit.clear - 0.4 ? 0 : M.pit.push), set: true };
    }
    // Then its nose into the rear corner on its side.
    if (mode === 'pit') return { mode, aim: spotBy(s, -1.7, d.moveSide * M.pit.corner), want: ahead + M.pit.push, set: true };
    if (mode === 'ram') return { mode, aim: spotBy(s, ahead * 0.15), want: ahead + M.ram.push, set: true };
    // Just into the side facing it: a swerve, not a T-bone.
    if (mode === 'swipe') return { mode, aim: spotBy(s, 0.3 + ahead * 0.1, d.moveSide * 0.8), want: ahead + M.swipe.push, set: true };
    // The back bumper's middle.
    if (mode === 'shunt') return { mode, aim: spotBy(s, -2.2), want: ahead + M.shunt.push, set: true };
    // An intercept: where the player's front will be when it gets there.
    if (d.line) return { mode, aim: d.line, want: s.top, set: true };
    const closing = Math.max(10, cop.speed + Math.max(0, -Math.cos(cop.heading - player.heading)) * ahead);
    const aim = spotBy(s, ahead * clamp(s.gap / closing, 0, 3) + M.intercept.lead);
    // Nearly there, it has picked its line, and goes on along it: a late change of lanes is the way out.
    if (s.gap / closing < M.intercept.fix) d.line = [cop.p[0] + (aim[0] - cop.p[0]) * 4, cop.p[1] + (aim[1] - cop.p[1]) * 4];
    return { mode, aim, want: s.top, set: true };
  },
};

const park: Action = {
  name: 'park',
  wants(s) {
    const { d } = s;
    if (!s.seen || !stopped(s) || s.gap > PARK.leave) d.parked = false;
    else if (s.gap < PURSUIT.hold) return 90;
    // Its place in the queue; or no way any closer.
    else if (s.gap < PURSUIT.hold + queueBack(s.tactic.place ?? 0) && s.tactic.place) d.parked = true;
    else if (s.gap < PARK.near && Math.abs(s.cop.speed) < 1 && (d.nowhere > PARK.after || d.tries >= 1)) d.parked = true;
    return d.parked ? 90 : 0;
  },
  order: (s) => ({ mode: 'hold', aim: s.player.p, want: 0, set: true }),
};

const block: Action = {
  name: 'block',
  wants: (s) => (s.reach && s.d.stopping ? 80 : 0),
  order(s) {
    const ahead = Math.max(0, s.player.speed);
    // In the player's way, a little slower than them, keeping in front of them as they weave.
    if (s.tactic.ahead !== 'stop') return { mode: 'stop', aim: spotBy(s, s.along + 10, slotOffset(s.slot, 0, s.fit)[1]), want: Math.max(ROLLING.least, ahead - ROLLING.under), set: true };
    const { p, heading } = s.cop;
    return { mode: 'stop', aim: [p[0] + Math.cos(heading) * 10, p[1] + Math.sin(heading) * 10], want: 0, set: true };
  },
};

const swing: Action = {
  name: 'swing',
  wants(s) {
    const { d, cop, player } = s;
    // Once it's at it, all the way round: halfway, its route pulled it back again.
    const same = Math.cos(cop.heading - player.heading);
    if (!s.seen || s.tactic.charge || s.along < (d.swinging ? 0 : SWING.from) || player.speed < SWING.faster || same > (d.swinging ? 0.6 : -0.2)) return 0;
    if (d.swinging) return 70;
    return s.gap / (player.speed + Math.max(0, cop.speed)) < SWING.before ? 70 : 0;
  },
  // Round to the player's way, where it stands: the driver turns it for a point behind it.
  order: (s) => ({ mode: 'close', aim: [s.cop.p[0] + s.f[0] * 25, s.cop.p[1] + s.f[1] * 25], want: s.player.speed }),
};

const station: Action = {
  name: 'station',
  wants: (s) => (s.reach && s.slot !== 'behind' && Math.cos(s.cop.heading - s.player.heading) > 0.3 ? 60 : 0),
  order(s) {
    const { cop, pace, f, feel } = s;
    let spot = s.road ? s.road.p : slotPoint(s.slot, { ...s.player, speed: pace }, s.fit, followGap(s.tactic.level));
    let g: Point = s.road ? [Math.cos(s.road.heading), Math.sin(s.road.heading)] : f;
    if (aheadSlot(s.slot) && s.along < OVERTAKE.past) {
      // Still behind the player's nose: out to pass on the freer side first, then in.
      const side = Math.abs(s.left) > 0.5 ? Math.sign(s.left) : feel.left >= feel.right ? 1 : -1;
      spot = spotBy(s, OVERTAKE.past + 2, side * (Math.abs(s.left) < OVERTAKE.lane ? OVERTAKE.side : Math.abs(s.left)));
      g = f;
    }
    const along = (spot[0] - cop.p[0]) * g[0] + (spot[1] - cop.p[1]) * g[1];
    const to = dist(spot, cop.p);
    const want = along >= 0 ? pace + (to < PURSUIT.arrive ? 0 : shed(to)) : Math.max(0, pace - shed(-along));
    return { mode: 'close', aim: past(spot, g, along, pace), want };
  },
};

const meet: Action = {
  name: 'meet',
  wants: (s) => (s.reach && s.along > 0 && Math.cos(s.cop.heading - s.player.heading) < 0.3 ? 50 : 0),
  order(s) {
    const ahead = Math.max(0, s.player.speed);
    const at = PURSUIT.block + ahead * PURSUIT.blockPerSpeed;
    // Already between the player and its block spot: stop right here, facing the player.
    if (s.gap < at) return { mode: 'close', aim: s.player.p, want: 0 };
    // The spot comes at it at the player's speed, so it leaves that much less.
    const spot = spotBy(s, at);
    const to = dist(spot, s.cop.p);
    return { mode: 'close', aim: spot, want: Math.max(0, (to < PURSUIT.arrive ? 0 : shed(to)) - ahead) };
  },
};

const follow: Action = {
  name: 'follow',
  wants: (s) => (s.reach ? 40 : 0),
  order(s) {
    const place = s.tactic.place ?? 0;
    const back = (s.tactic.calm ? CALM.gap + s.pace * CALM.perSpeed : -slotOffset('behind', s.pace, 'usual', followGap(s.tactic.level))[0]) + queueBack(place);
    // In front of them with its place behind: aside, so they can get by.
    const aside = s.along > -5 && Math.abs(s.left) < OVERTAKE.side ? (s.left >= 0 ? OVERTAKE.side : -OVERTAKE.side) : 0;
    const spot = spotBy(s, -back, aside || (place ? (place % 2 ? STAGGER : -STAGGER) : 0));
    const to = dist(spot, s.cop.p);
    const along = (spot[0] - s.cop.p[0]) * s.f[0] + (spot[1] - s.cop.p[1]) * s.f[1];
    // Past its place, it eases off and lets the player by.
    const want = to < PURSUIT.arrive ? s.pace : along >= 0 ? s.pace + shed(to) : Math.max(0, s.pace - shed(-along));
    return { mode: 'close', aim: past(spot, s.f, along, s.pace), want };
  },
};

const travel: Action = {
  name: 'travel',
  wants: () => 10,
  order(s) {
    const P = PURSUIT;
    const { d, cop } = s;
    const route = d.route;
    if (!route) return { mode: 'route', aim: s.player.p, want: s.top };
    d.s = trackRoute(route, cop.p, d.s - P.trackBack, d.s + P.trackAhead);
    const look = Math.min(P.lookMax, P.look + P.lookPerSpeed * Math.max(0, cop.speed));
    // The route ends at the player (or its spot ahead of them): arrive at the player's pace, not flat out.
    const left = route.length - d.s - (s.road ? 0 : P.gap);
    const want = Math.min(cornerSpeed(route, d.s, cop.speed, s.top), Math.max(0, s.player.speed) + Math.sqrt(2 * P.closing * Math.max(0, left)));
    // A sharp turn close ahead, at speed: slide it round on the handbrake.
    const h0 = pointOnRoute(route, d.s).heading;
    let sharp = 0;
    for (let x = 5; x <= P.slideNear; x += 5) sharp = Math.max(sharp, Math.abs(wrap(pointOnRoute(route, Math.min(route.length, d.s + x)).heading - h0)));
    return { mode: 'route', aim: pointOnRoute(route, Math.min(route.length, d.s + look)).p, want, slide: sharp >= P.slide && cop.speed > P.slideFrom };
  },
};

const ACTIONS: readonly Action[] = [strike, park, block, swing, station, meet, follow, travel];

/** Steering for a point down the way `g` past a spot (or past the cop itself if it has overshot, `along` under 0): aimed at the spot itself, a cop close behind swung from side to side at every little drift, into walls and traffic. */
function past(spot: Point, g: Point, along: number, pace: number): Point {
  const m = Math.max(SLOT.steerAhead, pace * 0.5) + Math.max(0, -along);
  return [spot[0] + g[0] * m, spot[1] + g[1] * m];
}

/** Whether the cop goes straight for the player (or its slot) instead of along its route. */
function withinReach(d: Driver, cop: Moving, player: Moving, seen: boolean, gap: number, road: RoadSpot | null): boolean {
  const P = PURSUIT;
  // Already at it: a little more room before it goes back to its route.
  const keep = d.direct ? P.keepDirect : 1;
  const route = d.route;
  if (!route) return true;
  if (road) {
    // For a spot ahead along the road: only once it's close, or the road there is near enough straight.
    const to = dist(road.p, cop.p);
    return seen && (to < P.closeAlways * keep || (gap < P.direct * keep && route.length - d.s < 1.15 * keep * to));
  }
  const end = route.points[route.points.length - 1];
  // By where the player was when it was planned: since then they've driven on, which isn't leaving the road.
  const offRoad = dist(end, d.goal ?? player.p) > P.offRoad;
  if (seen && (gap < P.direct * keep || (offRoad && gap < P.directOffRoad)) && (gap < P.closeAlways * keep || offRoad || route.length - d.s > (P.shortcut / keep) * gap)) return true;
  // At the end of the road way to a player off the roads: on in, seen or not.
  return offRoad && gap < P.directOffRoad && dist(end, cop.p) < P.routeEnd;
}

/** Coming down the player's road at them, in front: it goes straight for them from further off. */
function charging(cop: Moving, player: Moving, gap: number): boolean {
  const off = Math.atan2(cop.p[1] - player.p[1], cop.p[0] - player.p[0]) - player.heading;
  return gap < PURSUIT_MOVES.intercept.along[1] && Math.cos(off) > 0.95 && Math.cos(cop.heading - player.heading) < -0.5;
}

/** The player's speed as the cop has noticed it, a moment late. */
function notice(d: Driver, speed: number, level: number, dt: number): number {
  const now = Math.max(0, speed);
  if (d.reckoned === null) return (d.reckoned = now);
  const late = REACT.by[Math.min(REACT.by.length, Math.max(1, level)) - 1] * (now < d.reckoned ? REACT.braking : 1);
  return (d.reckoned += (now - d.reckoned) * Math.min(1, dt / late));
}

/** A block starts once a cop told to is ahead in the player's way, and lasts until they're past it, or stopped. */
function blocking(s: Situation) {
  const { d, player } = s;
  const placed = (s.tactic.ahead ?? 'keep') !== 'keep' && aheadSlot(s.slot) && s.seen && s.reach && Math.abs(player.speed) > 1;
  if (placed && s.along > ROLLING.start && Math.abs(s.left - slotOffset(s.slot, 0, s.fit)[1]) < 2.2) d.stopping = true;
  else if (!placed || s.along < 2) d.stopping = false;
}

/** The moves: one under way, or the one its part gives it, starting now (within reach, in sight). */
function moving(s: Situation, dt: number) {
  const { d, cop, player, tactic } = s;
  d.moveRest = Math.max(0, d.moveRest - dt);
  // One a play (or a charge): a new one once this is over.
  if (!tactic.move && !tactic.charge) d.spent = false;
  const still = stopped(s) && s.gap < PURSUIT.hold;
  if (d.move) {
    d.moveFor -= dt;
    const passed = d.move === 'intercept' && (player.p[0] - cop.p[0]) * Math.cos(cop.heading) + (player.p[1] - cop.p[1]) * Math.sin(cop.heading) < -3;
    if (d.moveFor <= 0 || !(s.reach || still) || !s.seen || passed || (!tactic.move && !tactic.charge)) endMove(d);
  } else if ((s.reach || still) && s.seen && !d.spent && d.moveRest <= 0) startMove(d, cop, player, tactic, s.gap);
  if (d.move) d.stopping = false;
}

/** The cop's input for this step. `top` is its car's top speed (m/s); `feel`, what its feelers found; `slot`, where round the player it goes (`fit`: how close in); `tactic`, what its part lets it do and its place in the queue; `spotAt`, its spot ahead along the road (a slot ahead); `others`, the cops near it. */
export function pursue(d: Driver, cop: Moving, player: Moving, seen: boolean, top: number, dt: number, out: DriveInput, feel: Feelers = CLEAR, slot: SlotName = 'behind', fit: Fit = 'usual', tactic: Tactic = NO_TACTIC, spotAt?: RoadSpot | null, others?: readonly Neighbour[]): DriveInput {
  const f: Point = [Math.cos(player.heading), Math.sin(player.heading)];
  const [dx, dy] = [cop.p[0] - player.p[0], cop.p[1] - player.p[1]];
  const gap = Math.hypot(dx, dy);
  const road = spotAt && aheadSlot(slot) ? spotAt : null;
  const s: Situation = { d, cop, player, seen, top, feel, slot, fit, tactic, road, gap, f, along: dx * f[0] + dy * f[1], left: -dx * f[1] + dy * f[0], pace: notice(d, player.speed, tactic.level, dt), reach: withinReach(d, cop, player, seen, gap, road) || (!!tactic.charge && seen && charging(cop, player, gap)) };
  d.direct = s.reach;
  blocking(s);
  moving(s, dt);
  let best = ACTIONS[0];
  let most = -1;
  for (const a of ACTIONS) {
    const w = a.wants(s);
    if (w > most) [best, most] = [a, w];
  }
  d.swinging = best === swing;
  return steerTo(d, cop, best.order(s), top, dt, out, feel, others);
}
