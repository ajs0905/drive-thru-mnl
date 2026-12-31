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
 *   the side, in rows of two. With nothing on (`calm`) it keeps its distance, and one in front
 *   of the player pulls aside to let them by.
 * - **Trail**: behind the player, on the line they drove (kamote/ai/trail.ts): along it to its
 *   place, spread over the road, round the bends the way the player got round.
 * - **Travel**: anywhere further or out of sight, along its route (planned by the drive).
 *
 * All but the trail and travel only `within reach`: in sight and close (`direct` m, or `closeAlways` with a
 * road round that's as short), or the player off the roads, in a plaza or a lot, where it
 * goes straight in after them.
 *
 * It sees the player's speed change a moment late (`REACT`), later at low levels: braking or
 * a burst of speed shakes a Patrol Sedan off for a second, a level 4 cop hardly.
 */
import type { DriveInput } from '../../car/controls';
import type { Point } from '../../map/types';
import { hypot2 } from '../../map/hypot';
import { pointOnRoute } from '../../routing/route';
import { aheadSlot, PURSUIT, SLOT, slotOffset, slotPoint, type Fit, type Moving, type RoadSpot, type SlotName } from '../pursuit';
import { followGap } from '../tactics';
import type { Neighbour } from './crowd';
import type { Dodge } from './dodge';
import { CLEAR, cornerSpeed, entryLine, steerTo, trackRoute, type Driver, type Feelers, type Order } from './driver';
import { CALM, endMove, NO_TACTIC, PURSUIT_MOVES, queueBack, queueLane, startMove, type Tactic } from './moves';
import { cutOff, RING, ringAt, ringWay } from './ring';
import { turnGrip } from './pace';
import type { OnTrail } from './trail';

/** Overtaking to get ahead: how far (m) past the player's nose it counts as ahead, and how far to the side it passes. */
export const OVERTAKE = { past: 3, side: 3.4, lane: 2.6, most: 4.2, behind: 11, clear: 2.05, touch: 6.5 };

/** Rolling roadblock: a cop ahead of the player drops back onto their bumper, at most `under` m/s slower than them, until it's `close` m ahead (middle to middle), then takes the speed out of them: `share` of theirs, less `off` m/s, down to `least`. It starts once `start` m ahead. */
export const ROLLING = { under: 9, close: 5.9, closing: 0.9, share: 0.84, off: 0.8, least: 3, start: 4.3 };

/** How late (s) a cop notices the player speeding up, by alert level; slowing down, `braking` times that (it watches the brake lights). */
export const REACT = { by: [0.9, 0.6, 0.3, 0.12, 0.1], braking: 0.4 };

/** Turning round ahead of a player coming at it faster than `faster` m/s, from `before` s before they meet (and `from` m ahead or more): under way again the same way as they go by, instead of left standing with its nose the wrong way. */
export const SWING = { faster: 11, before: 4.5, from: 15 };

/** Parking by a stopped player: one that gets no closer parks within `near` m; a parked one stays until they're `leave` m off. From level `ring` on, one for a spot beside or ahead goes on until it's within `there` m of it. */
export const PARK = { near: 32, leave: 38, after: 0.7, ring: 3, there: 1.6 };

/** Following the player's own line: its bends taken at `grip` m/s^2 sideways and braked for at `brake`; one for a rear corner takes the line until `corner` m behind. Not where the line goes the long way round: over `round` times the straight way. */
export const TRAILING = { grip: 9.5, brake: 6.5, corner: 22, round: 1.7, look: 6, lookPerSpeed: 0.5, lookMax: 20, slow: 6 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const dist = (a: Point, b: Point) => hypot2(a[0] - b[0], a[1] - b[1]);

/**
 * Out of the way (`aside`): a cop ahead of a player going over `faster` m/s, within `wide` m of
 * their line and not going their way, with them `before` s or less from it (`late`: already
 * swinging round to lead them): it clears their line at `pace` m/s and turns once they're by.
 */
export const ASIDE = { faster: 11, wide: 5, before: 3, late: 1.1, pace: 9 };

/** Stopping in front of the player: from level `track` on it keeps to their line while it's over `least` m/s. */
const BLOCK = { track: 3, least: 2.5 };

/** Leading a rolling block in (`lead`): from `from` m ahead, up to this share slower than the player (`wayOff`: one alone, still a long way down the road), picking up speed at `pull` m/s^2, never under `least` m/s. */
const LEAD = { from: 40, slower: 0.5, wayOff: 0.78, least: 8, pull: 3 };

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
  /** Where it is on the player's line, if it's on it, going its way. */
  on: OnTrail | null;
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
    /** How much further back the player's rear end is than on a usual car (m; a shorter one: the usual spots still meet its corner). */
    const longer = Math.max(0, (player.half ?? M.half) - M.half);
    if (mode === 'pin') return { mode, aim: player.p, want: M.pin.push, set: true };
    if (mode === 'pit' && s.along < M.pit.beside - longer) {
      // Up beside the rear wheel first: from behind it would only bump the bumper. Out to the side before it closes in.
      const out = s.left * d.moveSide;
      return { mode, aim: spotBy(s, s.along + M.pit.reach, d.moveSide * M.pit.clear), want: ahead + (out < M.pit.clear - 0.4 ? 0 : M.pit.push), set: true };
    }
    // Then its nose into the rear corner on its side.
    if (mode === 'pit') return { mode, aim: spotBy(s, -1.7 - longer, d.moveSide * M.pit.corner), want: ahead + M.pit.push, set: true };
    if (mode === 'ram') return { mode, aim: spotBy(s, ahead * 0.15), want: ahead + M.ram.push, set: true };
    // Just into the side facing it: a swerve, not a T-bone.
    if (mode === 'swipe') return { mode, aim: spotBy(s, 0.3 + ahead * 0.1, d.moveSide * 0.8), want: ahead + M.swipe.push, set: true };
    // The back bumper's middle.
    if (mode === 'shunt') return { mode, aim: spotBy(s, -2.2 - longer), want: ahead + M.shunt.push, set: true };
    // An intercept: where the player's front will be when it gets there.
    if (d.line) return { mode, aim: d.line, want: s.top, set: true };
    const closing = Math.max(10, cop.speed + Math.max(0, -Math.cos(cop.heading - player.heading)) * ahead);
    const aim = spotBy(s, ahead * clamp(s.gap / closing, 0, 3) + M.intercept.lead);
    // Nearly there, it has picked its line, and goes on along it: a late change of lanes is the way out.
    if (s.gap / closing < M.intercept.fix) d.line = [cop.p[0] + (aim[0] - cop.p[0]) * 4, cop.p[1] + (aim[1] - cop.p[1]) * 4];
    return { mode, aim, want: s.top, set: true };
  },
};

/** Round a stopped player: a cop for a spot beside or ahead of them that isn't at it yet, and can still get there. */
function toRing(s: Situation): boolean {
  const { d } = s;
  if (s.tactic.level < PARK.ring || s.slot === 'behind' || d.parked || d.stuck > PARK.after || d.tries >= 1) return false;
  return dist(s.cop.p, slotPoint(s.slot, s.player, 'tight')) > PARK.there;
}

const park: Action = {
  name: 'park',
  wants(s) {
    const { d } = s;
    if (!s.seen || !stopped(s) || s.gap > PARK.leave) d.parked = false;
    // One with a spot beside or ahead goes on to it, from level `ring` on, so they close in all round.
    else if (s.gap < PURSUIT.hold && !toRing(s)) return 90;
    // Its place in the queue; or no way any closer.
    else if (s.gap < PURSUIT.hold + queueBack(s.tactic.place ?? 0, 0, s.tactic.room) && s.tactic.place) d.parked = true;
    else if (s.gap < PARK.near && Math.abs(s.cop.speed) < 1 && (d.stuck > PARK.after || d.tries >= 1)) d.parked = true;
    return d.parked ? 90 : 0;
  },
  order: (s) => ({ mode: 'hold', aim: s.player.p, want: 0, set: true }),
};

const ring: Action = {
  name: 'ring',
  wants: (s) => (s.tactic.ring && (s.gap < (s.d.abreast === 0 ? RING.tailFar : RING.blind) || (s.seen && s.reach && s.gap < ringAt(RING.near, s.tactic.level))) ? 95 : 0),
  order(s) {
    const { d, cop, tactic } = s;
    const was = d.reversing;
    d.reversing = false;
    const turned = tactic.facing !== undefined && Math.cos(s.player.heading - tactic.facing) < 0;
    const [l, r] = tactic.walls ?? [false, false];
    const player = turned ? { ...s.player, heading: tactic.facing!, speed: -s.player.speed } : s.player;
    // Breaking out: cut off, whichever side it was for.
    const cut = d.backing > 0 ? null : cutOff(cop, player, tactic.level, tactic.drift);
    if (cut) {
      if (cut.stop) return { mode: 'stop', aim: cut.aim, want: cut.want, barge: true, shove: true, set: true };
      const off = Math.cos(Math.atan2(cut.aim[1] - cop.p[1], cut.aim[0] - cop.p[0]) - cop.heading);
      // Ahead with its tail to them: backward into their way.
      if (cut.ahead && off < (was ? 0 : -0.35) && s.gap < RING.tail) {
        d.reversing = true;
        return { mode: 'close', aim: cut.aim, want: ringAt(RING.reverse, tactic.level), back: true, set: true };
      }
      return { mode: 'close', aim: cut.aim, want: cut.want, barge: true, shove: true, set: cut.in && off > 0.3 };
    }
    const way = ringWay(cop, player, s.slot, tactic.level, turned ? [r, l] : [l, r], tactic.ring === 'press', d.balks, tactic.drift);
    d.leaning = way.there;
    if (way.there) {
      // The ring is shut: it stands, brakes on, at its full weight.
      if (tactic.ring === 'hold' && Math.abs(player.speed) < RING.rolling) return { mode: 'hold', aim: way.aim, want: 0, set: true, hold: true };
      // Nose on, it leans in; side on, it stands there.
      const off = Math.cos(Math.atan2(way.aim[1] - cop.p[1], way.aim[0] - cop.p[0]) - cop.heading);
      // Tail on, it reverses into them.
      if (off < -0.7 && Math.abs(s.player.speed) < 1.5) return { mode: 'pin', aim: way.aim, want: Math.min(way.want, RING.touch[0]), set: true, back: true };
      if (off > 0.5) return { mode: 'pin', aim: way.aim, want: way.want, set: true };
      // Side on, with them inching out: along with them, forward or back, turned in on them.
      const along = player.speed * Math.cos(player.heading - cop.heading);
      if (tactic.level >= RING.leadFrom && Math.abs(along) > RING.along) {
        const [c, si] = [Math.cos(cop.heading), Math.sin(cop.heading)];
        const back = along < 0;
        const m = back ? -5 : 5;
        const l = (player.p[0] - cop.p[0]) * -si + (player.p[1] - cop.p[1]) * c;
        const k = Math.sign(l) * 1.6;
        return { mode: 'pin', aim: [cop.p[0] + m * c - k * si, cop.p[1] + m * si + k * c], want: Math.abs(along) + 0.5, set: true, ...(back ? { back: true } : {}) };
      }
      return { mode: 'hold', aim: way.aim, want: 0, set: true, hold: true };
    }
    if (d.fore > 0) return { mode: 'close', aim: way.aim, want: ringAt(RING.pace, tactic.level), barge: true, shove: true, on: true };
    // (A player on the move isn't backed up to.)
    if (s.gap < (d.abreast === 0 ? RING.tailFar : RING.tail) && d.backing <= 0 && !(tactic.level >= RING.leadFrom && Math.abs(tactic.drift ?? player.speed) > RING.rolling) && Math.cos(Math.atan2(way.aim[1] - cop.p[1], way.aim[0] - cop.p[0]) - cop.heading) < (was ? -0.1 : -0.4)) {
      d.reversing = true;
      return { mode: 'close', aim: way.aim, want: Math.min(way.want, ringAt(RING.reverse, tactic.level)), back: true, set: true };
    }
    return { mode: 'close', aim: way.aim, want: way.want, barge: true, shove: true, set: way.in && d.backing <= 0 && Math.cos(Math.atan2(way.aim[1] - cop.p[1], way.aim[0] - cop.p[0]) - cop.heading) > 0.3 };
  },
};

const block: Action = {
  name: 'block',
  wants: (s) => (s.reach && s.d.stopping ? 80 : 0),
  order(s) {
    const ahead = Math.max(0, s.player.speed);
    // In the player's way, a little slower than them, keeping in front of them as they weave.
    if (s.tactic.ahead !== 'stop') return { mode: 'stop', aim: spotBy(s, s.along + 10, slotOffset(s.slot, 0, s.fit)[1]), want: Math.max(ROLLING.least, s.along > ROLLING.close + 2 ? ahead - Math.min(ROLLING.under, (s.along - ROLLING.close) * ROLLING.closing) : ahead * ROLLING.share - ROLLING.off), set: true };
    const { p, heading } = s.cop;
    // Dead in their way: still rolling, it brakes toward their line, so they can't just steer past it (from level `BLOCK.track` on).
    if (s.tactic.level >= BLOCK.track && s.cop.speed > BLOCK.least && s.along > 3) return { mode: 'stop', aim: spotBy(s, s.along + Math.max(7, s.cop.speed * 0.45), slotOffset(s.slot, 0, s.fit)[1]), want: 0, set: true };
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

const aside: Action = {
  name: 'aside',
  // The player's coming at it from behind or head on, and it isn't there to block them: no turning round across their nose.
  wants(s) {
    const { d, cop, player } = s;
    if (!s.seen || !s.reach || d.move || d.stopping || s.tactic.charge || player.speed < ASIDE.faster || s.along < 2 || Math.abs(s.left) > ASIDE.wide) return 0;
    const same = Math.cos(cop.heading - player.heading);
    if (same > 0.85) return 0;
    return s.along / Math.max(1, player.speed - cop.speed * same) < (d.swinging ? ASIDE.late : ASIDE.before) ? 75 : 0;
  },
  // On the way it's pointing, off to its side of the player's line: it turns once they're by.
  order(s) {
    const { cop, f } = s;
    const nose: Point = [Math.cos(cop.heading), Math.sin(cop.heading)];
    const across = -nose[0] * f[1] + nose[1] * f[0];
    // Pointing across their way, on the way it points; along it, to the side it's on.
    const side = Math.abs(across) > 0.4 ? Math.sign(across) : Math.sign(s.left) || 1;
    const along = Math.cos(cop.heading - s.player.heading) >= 0 ? 8 : -8;
    return { mode: 'close', aim: spotBy(s, s.along + along, side * (ASIDE.wide + 1)), want: ASIDE.pace, on: true };
  },
};

/** Well ahead of the player with a part in a rolling block: on down its road, slower than them, until they've come up. */
const lead: Action = {
  name: 'lead',
  wants: (s) => (s.road && s.fit !== 'scout' && s.fit !== 'far' && s.fit !== 'usual' && s.along > LEAD.from && s.along > s.gap * 0.7 && Math.cos(s.cop.heading - s.player.heading) > 0.5 ? 63 : 0),
  order(s) {
    const [far] = slotOffset(s.slot, s.pace, s.fit);
    // As fast as lets it be at their speed by the time they're there: it has to pick up that speed first.
    const slower = Math.min(s.pace * (s.fit === 'lead' ? LEAD.wayOff : LEAD.slower), Math.sqrt(2 * LEAD.pull * Math.max(0, s.along - far)));
    return { mode: 'close', aim: s.road!.p, want: Math.max(LEAD.least, s.pace - slower), on: true, barge: s.tactic.wall };
  },
};

const station: Action = {
  name: 'station',
  wants: (s) => (!s.tactic.ring && s.reach && s.slot !== 'behind' && Math.cos(s.cop.heading - s.player.heading) > 0.3 ? 60 : 0),
  order(s) {
    const { cop, pace, f, feel } = s;
    let spot = s.road ? s.road.p : slotPoint(s.slot, { ...s.player, speed: pace }, s.fit, followGap(s.tactic.level));
    let g: Point = s.road ? [Math.cos(s.road.heading), Math.sin(s.road.heading)] : f;
    if (aheadSlot(s.slot) && s.along < OVERTAKE.past) {
      // Still behind the player's nose: out to pass on the freer side first, then in.
      // (Two of a rolling block pass one on each side.)
      const own = s.slot.endsWith('left') ? 1 : s.slot.endsWith('right') ? -1 : 0;
      const side = Math.abs(s.left) > (own && s.tactic.wall ? OVERTAKE.lane * 0.6 : 0.5) ? Math.sign(s.left) : own || (feel.left >= feel.right ? 1 : -1);
      spot = spotBy(s, OVERTAKE.past + 2, side * (Math.abs(s.left) < OVERTAKE.lane ? OVERTAKE.side : Math.min(Math.abs(s.left), OVERTAKE.most)));
      g = f;
      // Right behind them it pulls out first: into their bumper it would only push them along.
      if (s.along < -1 && s.along > -OVERTAKE.behind && Math.abs(s.left) < OVERTAKE.clear) return { mode: 'close', aim: spotBy(s, s.along + Math.max(9, cop.speed * 0.45), side * OVERTAKE.side), want: pace + (s.along + OVERTAKE.touch) * -0.8, barge: s.tactic.wall };
    }
    const along = (spot[0] - cop.p[0]) * g[0] + (spot[1] - cop.p[1]) * g[1];
    const to = dist(spot, cop.p);
    const want = along >= 0 ? pace + (to < PURSUIT.arrive ? 0 : shed(to)) : Math.max(0, pace - shed(-along));
    return { mode: 'close', aim: past(spot, g, along, pace), want, barge: s.tactic.wall };
  },
};

const meet: Action = {
  name: 'meet',
  wants: (s) => (!s.tactic.ring && s.reach && s.along > 0 && Math.cos(s.cop.heading - s.player.heading) < 0.3 ? 50 : 0),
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
  wants: (s) => (s.reach && !s.tactic.ring ? 40 : 0),
  order(s) {
    const place = s.tactic.place ?? 0;
    const back = (s.tactic.calm ? CALM.gap + s.pace * CALM.perSpeed : -slotOffset('behind', s.pace, 'usual', followGap(s.tactic.level))[0]) + queueBack(place, s.pace, s.tactic.room);
    // In front of them with its place behind: aside, so they can get by.
    const aside = s.along > -5 && Math.abs(s.left) < OVERTAKE.side ? (s.left >= 0 ? OVERTAKE.side : -OVERTAKE.side) : 0;
    const spot = spotBy(s, -back, aside || queueLane(place, s.tactic.room));
    const to = dist(spot, s.cop.p);
    const along = (spot[0] - s.cop.p[0]) * s.f[0] + (spot[1] - s.cop.p[1]) * s.f[1];
    // Past its place, it eases off and lets the player by.
    const want = to < PURSUIT.arrive ? s.pace : along >= 0 ? s.pace + shed(to) : Math.max(0, s.pace - shed(-along));
    return { mode: 'close', aim: past(spot, s.f, along, s.pace), want };
  },
};

const trail: Action = {
  name: 'trail',
  // One for the rear corner, or beside, comes up the line too, until it's close.
  wants: (s) => (s.tactic.ring || !s.on || aheadSlot(s.slot) ? 0 : s.slot === 'behind' ? 45 : s.on.back > TRAILING.corner ? 65 : 0),
  order(s) {
    const T = TRAILING;
    const { cop, tactic, pace } = s;
    const line = tactic.trail!;
    const on = s.on!;
    const place = tactic.place ?? 0;
    const room = tactic.room;
    const side = s.slot === 'behind' ? queueLane(place, room) : slotOffset(s.slot, 0, s.fit)[1];
    const lead = tactic.calm ? CALM.gap + pace * CALM.perSpeed : -slotOffset('behind', pace, 'usual', followGap(tactic.level))[0];
    const back = s.slot === 'behind' ? lead + queueBack(place, pace, room) : -slotOffset(s.slot, 0, s.fit)[0];
    const look = Math.min(T.lookMax, T.look + T.lookPerSpeed * Math.max(0, cop.speed));
    const at = line.at(on.back - look);
    // Past the player's car: on the way they're going.
    const over = Math.max(0, look - on.back);
    const aim: Point = [at.p[0] + s.f[0] * over - Math.sin(at.heading) * side, at.p[1] + s.f[1] * over + Math.cos(at.heading) * side];
    const to = on.back - back;
    const want = to >= 0 ? pace + (to < PURSUIT.arrive ? 0 : shed(to)) : Math.max(0, pace - shed(-to));
    return { mode: 'close', aim, want: Math.min(want, line.bendSpeed(on.back, 12 + cop.speed * 1.4, T.grip * turnGrip(tactic.level, tactic.more), T.brake)) };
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
    const want = Math.min(cornerSpeed(route, d.s, cop.speed, s.top, turnGrip(s.tactic.level, s.tactic.more)), Math.max(0, s.player.speed) + Math.sqrt(2 * P.closing * Math.max(0, left)));
    const on = pointOnRoute(route, Math.min(route.length, d.s + look));
    const wide = entryLine(route, d.s, cop.speed);
    return { mode: 'route', aim: [on.p[0] - Math.sin(on.heading) * wide, on.p[1] + Math.cos(on.heading) * wide], want };
  },
};

const ACTIONS: readonly Action[] = [strike, ring, park, block, aside, swing, lead, station, meet, trail, follow, travel];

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

/** Where a cop behind the player is on their line, driving its way; null when it isn't, or the line goes the long way round. */
function onTrail(cop: Moving, player: Moving, tactic: Tactic, gap: number): OnTrail | null {
  const on = tactic.trail?.find(cop.p);
  if (!on || on.back < 4 || on.back > gap * TRAILING.round + 6 || Math.cos(cop.heading - on.heading) < 0.2) return null;
  // One waiting its turn by a slow or spun player queues along the way they came, however they're pointing now.
  if ((tactic.place ?? 0) > 0 && Math.abs(player.speed) < TRAILING.slow) return on;
  // Their line leads the way they're going now (not one they're backing up along).
  return Math.cos(tactic.trail!.at(1).heading - player.heading) > 0.3 ? on : null;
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

/** The cop's input for this step. `top` is its car's top speed (m/s); `feel`, what its feelers found; `slot`, where round the player it goes (`fit`: how close in); `tactic`, what its part lets it do and its place in the queue; `spotAt`, its spot ahead along the road (a slot ahead); `others`, the cops near it; `round`, the way round what's in its way. */
export function pursue(d: Driver, cop: Moving, player: Moving, seen: boolean, top: number, dt: number, out: DriveInput, feel: Feelers = CLEAR, slot: SlotName = 'behind', fit: Fit = 'usual', tactic: Tactic = NO_TACTIC, spotAt?: RoadSpot | null, others?: readonly Neighbour[], round: Dodge | null = null): DriveInput {
  const f: Point = [Math.cos(player.heading), Math.sin(player.heading)];
  const [dx, dy] = [cop.p[0] - player.p[0], cop.p[1] - player.p[1]];
  const gap = hypot2(dx, dy);
  const road = spotAt && aheadSlot(slot) && !tactic.ring ? spotAt : null;
  const s: Situation = { d, cop, player, seen, top, feel, slot, fit, tactic, road, on: onTrail(cop, player, tactic, gap), gap, f, along: dx * f[0] + dy * f[1], left: -dx * f[1] + dy * f[0], pace: notice(d, player.speed, tactic.level, dt), reach: withinReach(d, cop, player, seen, gap, road) || (!!tactic.charge && seen && charging(cop, player, gap)) };
  d.direct = s.reach;
  blocking(s);
  // Short of its side of the ring and going nowhere (another cop in the way): it backs out and comes in again.
  d.balked = tactic.ring && !d.leaning && d.backing <= 0 && d.turning === 0 && gap < ringAt(RING.near, tactic.level) && !tactic.pile && Math.abs(cop.speed) < 0.5 ? d.balked + dt : 0;
  if (tactic.wall) d.abreast = slot.endsWith('left') ? 1 : slot.endsWith('right') ? -1 : 0;
  else if (!tactic.ring) d.abreast = null;
  d.fore = Math.max(0, d.fore - dt);
  if (d.balked > ringAt(RING.balked, tactic.level) * (d.reversing ? 0.5 : 1)) {
    [d.balked, d.stuck, d.balks] = [0, 0, d.balks + 1];
    if (d.reversing) d.fore = RING.fore;
    else d.backing = RING.back;
  }
  d.leaning = false;
  moving(s, dt);
  let best = ACTIONS[0];
  let most = -1;
  for (const a of ACTIONS) {
    const w = a.wants(s);
    if (w > most) [best, most] = [a, w];
  }
  d.swinging = best === swing;
  const order = best.order(s);
  // Closing in on a stopped player from further off: no three-point turns.
  order.hard = !!tactic.ring && tactic.level >= RING.leadFrom && gap > RING.tail;
  return steerTo(d, cop, order, top, dt, out, feel, others, round);
}
