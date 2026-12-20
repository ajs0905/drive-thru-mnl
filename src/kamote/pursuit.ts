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
 *   on the way the player was going (`huntTarget`), with pure pursuit steering, slowing for bends (not much: `slowest`, `bend`) and for
 *   the route's end. Where it is along the route is looked for only a short way around
 *   the last answer: a route round a block passes near itself, and jumping to the far side
 *   sent the cop away.
 * - **Turn**: whatever it's heading for is behind it: it stops, then reverses with the
 *   wheels turned to swing its nose round, then drives on (a car can't turn standing
 *   still, and circling forward on full lock hit the parked cars).
 * - **Feelers**: three rays ahead (the drive casts them, `Feelers`) against buildings,
 *   parked cars and traffic (not the player, whom it's after): with something ahead and
 *   a side clear it goes round on the freer side without braking as if it stood still
 *   (traffic usually moves, `pass`); hemmed in, it steers away from the nearer side and
 *   slows. It can still hit traffic, which gets knocked out of the way.
 * - **Stuck** (wanting to move, not moving): it backs up a moment steering the other way,
 *   then tries again.
 *
 * - **Front block**: a cop given a spot ahead (`ahead`, `ahead-left`, `ahead-right`) that
 *   has got there, in the player's way, stops dead (`stop`) until the player is past or
 *   stopped, so the cops behind can close the box; with the player coming up close behind
 *   it, it may back into them (a `reverse` move).
 * - **Moves** (K5, kamote/tactics.ts, by the chase's `Tactic`): close in and in sight, a cop
 *   placed for one may start a PIT (at the player's rear quarter), a side ram or a side
 *   swipe (alongside; the SUVs always ram, the others take turns), a pin (the player stopped
 *   or crawling, close by) or an intercept (coming across the player's way or head on: it
 *   aims for where their front will be). The geometry for each is `PURSUIT_MOVES`. During
 *   a move the feelers are off (the player is what it's aiming at); after one it waits
 *   (by the move and the level) before the next. Whether it may start one at all is the
 *   chase's move budget (`Tactic.moves`). The drive lands the hits (scene/CopCar.tsx).
 * - **Cut-off**: from level 2 a cop given a spot ahead, while still far off, goes for where
 *   the player will be (`cutoffTarget`): its route there may well take a parallel street.
 * - Following behind, it keeps closer at higher levels (`TACTICS.gap`).
 *
 * `spawnBehind` finds where a chase's first cop starts: on the road, a distance back along
 * the way the player came, in the right-hand lane, facing the player's way.
 */
import type { DriveInput } from '../car/controls';
import type { Point } from '../map/types';
import { anchorPose, snap, type RoadGraph } from '../routing/graph';
import { pointOnRoute, type Route } from '../routing/route';
import { followGap, pitRest, ramRest, swipeRest, TACTICS } from './tactics';

export const PURSUIT = {
  /** Seconds between routes to the player, and what a U-turn costs a cop in them (s). */
  replan: 1,
  uturn: 4,
  /** In sight and this close (m): straight for a spot by the player, across open ground like a player would (further out it keeps to the roads); past `closeAlways` m only when the road way is `shortcut` times as long or more. */
  direct: 60,
  closeAlways: 30,
  shortcut: 1.3,
  /** The player off the roads (more than `offRoad` m from where its route ends: a plaza, a lot, an open space): in sight within `directOffRoad` m it goes straight for them; and at its route's end (within `routeEnd` m) it drives on for them, seen or not, instead of circling there. */
  offRoad: 12,
  directOffRoad: 120,
  routeEnd: 12,
  /** The cops' roads go against one-ways, at this many times the time; out of sight it heads where it last saw the player, then on along the player's road the way they were going for up to `guessFor` s of the player's speed then (`roadGuess`). */
  againstOneWay: 1.3,
  guessFor: 8,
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
  lookPerSpeed: 0.5,
  lookMax: 24,
  /** Following a route: where it is along it is looked for this far back and ahead (m) of the last answer. */
  trackBack: 10,
  trackAhead: 45,
  /**
   * Following a route: the speed for the bends ahead, like a player brakes for a corner
   * (`cornerSpeed`): each bend taken at what `cornerGrip` m/s^2 sideways allows for how
   * sharp it is (its turn over `cornerOver` m), never under `slowest` m/s, braking for it in
   * time at `cornerBrake` m/s^2 (looked at every `cornerEvery` m, as far as it needs to stop
   * from its speed, at least `cornerLook` m).
   */
  slowest: 8,
  cornerGrip: 8,
  cornerOver: 10,
  cornerBrake: 6.5,
  cornerEvery: 4,
  cornerLook: 40,
  /** Following a route: a turn of `slide` rad or more within `slideNear` m, going faster than `slideFrom` m/s and turning into it: the handbrake, sliding it round like a player would. */
  slide: 1,
  slideNear: 18,
  slideFrom: 9,
  /** Share of the car's top speed it drives at. */
  topShare: 1,
  /** Turning round: what it heads for this far off its nose (rad) or more; it brakes to under `turnSpeed` (m/s), reverses until it's within `turnDone` rad, for at most `turnFor` s. */
  turnFrom: 2,
  turnSpeed: 2,
  /** Turning round from over `jTurnFrom` m/s: a handbrake turn (spun round on the handbrake, a little throttle) instead of stopping first. */
  jTurnFrom: 6,
  turnDone: 1.1,
  turnFor: 2.5,
  /** Seconds it drives forward after a turn round before it may reverse again. */
  turnRest: 1.5,
  /** Feelers: how far ahead they reach (m: base plus seconds of speed, clamped), how hard it steers away (full lock at 1), and the room it keeps (m). Reaching well ahead, it starts round traffic and off walls early, gently. */
  feel: 6,
  feelPerSpeed: 1.1,
  feelMax: 42,
  avoid: 1.5,
  room: 2.5,
  /** Something ahead with one side clear: it goes round on that side, harder (`pass` times the steer), braking as if what's ahead were moving at `passSpeed` m/s (traffic usually is) with `passBrake` m/s^2 of braking. */
  pass: 1.4,
  passSpeed: 6,
  passBrake: 8,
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
export type SlotName = 'behind' | 'left' | 'right' | 'ahead' | 'ahead-left' | 'ahead-right';

/** `aheadSide`: how far to the side (m) the spots ahead-left and ahead-right are. */
export const SLOT = { door: 3.6, doorBack: 1, looseDoor: 5, looseBack: 4, ahead: 12, aheadPerSpeed: 0.6, aheadSide: 3.4, steerAhead: 4 };

/** Is it one of the spots ahead? */
export function aheadSlot(slot: SlotName): boolean {
  return slot === 'ahead' || slot === 'ahead-left' || slot === 'ahead-right';
}

/** A slot's spot from the player (m): along the way it points (ahead positive), and to its left. `speed` is the player's (m/s); `gap`, the gap behind at a standstill. */
export function slotOffset(slot: SlotName, speed: number, loose = false, gap: number = PURSUIT.gap): [number, number] {
  const P = PURSUIT;
  const ahead = Math.max(0, speed);
  if (slot === 'left' || slot === 'right') {
    const side = slot === 'left' ? 1 : -1;
    return loose ? [-SLOT.looseBack, side * SLOT.looseDoor] : [-SLOT.doorBack, side * SLOT.door];
  }
  if (aheadSlot(slot)) return [SLOT.ahead + ahead * SLOT.aheadPerSpeed, slot === 'ahead' ? 0 : slot === 'ahead-left' ? SLOT.aheadSide : -SLOT.aheadSide];
  return [-Math.max(Math.min(P.minGap, gap), gap + ahead * P.gapPerSpeed - ahead * P.lead), 0];
}

/** A slot's spot on the map for a player. */
export function slotPoint(slot: SlotName, player: Moving, loose = false, gap?: number): Point {
  const [along, left] = slotOffset(slot, player.speed, loose, gap);
  const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
  return [player.p[0] + fx * along - fy * left, player.p[1] + fy * along + fx * left];
}

/** What the cop is doing (for the `?debug` minimap). */
export type CopMode = 'route' | 'close' | 'hold' | 'turn' | 'back' | 'stop' | MoveName;

export type MoveName = 'pit' | 'ram' | 'swipe' | 'pin' | 'intercept' | 'reverse' | 'shunt';

/**
 * Where a cop must be for each move, in the player's frame (`along`: m ahead of the
 * player's middle, `side`: m to its side), the speeds (m/s) it takes, how long the move
 * lasts at most (`for`, s) and how much faster than the player it drives into it (`push`,
 * m/s). Going the player's way (`same`: the cosine of the angle between their headings) for
 * a PIT, ram or swipe; across their way or head on for an intercept, up to `reach` m ahead.
 * A pin: the player under `speed` m/s, within `near` m. How hard each hits and how long a
 * cop waits after one go by level: kamote/tactics.ts.
 */
export const PURSUIT_MOVES = {
  same: 0.8,
  pit: { along: [-9, -1.5] as [number, number], side: [0, 4.2] as [number, number], speed: 8, for: 1, push: 2.5, corner: 0.75 },
  ram: { along: [-1.5, 2.5] as [number, number], side: [1.4, 5.5] as [number, number], speed: 6, for: 1, push: 3, miss: 3 },
  /** Backing into a player coming up behind it while it blocks ahead: from `near` m, or `ahead` s of the player's closing speed, whichever is further (up to `far` m), for up to `for` s. */
  reverse: { near: 14, ahead: 1.6, far: 40, speed: 3, for: 2.2 },
  /** A rear shunt: from right behind (`along`, within `side` m of the player's line), into the back bumper. */
  shunt: { along: [-12, -3.5] as [number, number], side: 1.6, speed: 8, for: 1.2, push: 4 },
  swipe: { for: 0.6, push: 1.5 },
  pin: { speed: 3, near: 12, for: 1.2, push: 3 },
  intercept: { across: 0.5, along: [4, 70] as [number, number], speed: 4, for: 3, lead: 1.5 },
  cutoff: { far: 70, lead: 6, from: 2 },
  /** More engine and top speed by alert level (a share, like a catch-up boost): from level 3, a faster chase. */
  levelBoost: [0, 0, 0.06, 0.1],
};

/**
 * What the chase lets a cop do: its alert level, whether it's an SUV (they ram instead of
 * swiping, harder), and whether it may start a move now (the chase's move budget).
 * `squeeze`: a door squeeze is on (both doors swipe at once, whatever the budget);
 * `charge`: it's charging the player (an ambusher, a cop out of a side street): an
 * intercept even from a standstill.
 * `back`: following behind others, how much further back (m) than the first (`queueBack`).
 */
export interface Tactic {
  level: number;
  suv: boolean;
  moves: boolean;
  squeeze?: boolean;
  charge?: boolean;
  back?: number;
}

/** Cops following behind hang back for the ones in front: this much (m) each, at most `most` (so a full chase isn't one heap on the player's bumper). */
export const QUEUE = { each: 7, most: 28 };
export function queueBack(place: number): number {
  return Math.min(QUEUE.most, Math.max(0, place) * QUEUE.each);
}

/** No moves, the usual gap (what tests of the plain driving use). */
export const NO_TACTIC: Tactic = { level: 1, suv: false, moves: false };

export function tacticFor(level: number, suv: boolean, moves = true): Tactic {
  return { level, suv, moves };
}

/** Where a cop cutting the player off heads: where the player will be in `lead` s (at least city speed). */
export function cutoffTarget(player: Moving, lead: number = PURSUIT_MOVES.cutoff.lead): Moving {
  const go = Math.max(8, player.speed) * lead;
  return { p: [player.p[0] + Math.cos(player.heading) * go, player.p[1] + Math.sin(player.heading) * go], heading: player.heading, speed: player.speed };
}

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
  /** A move under way, which side of the player it's on (+1 left), its seconds left, the level it started at, and seconds before the next may start; `swiped`: its last side move was a swipe (the next is a ram). */
  move: MoveName | null;
  moveSide: number;
  moveFor: number;
  moveLevel: number;
  moveRest: number;
  swiped: boolean;
  /** Stopped dead ahead of the player, in its way (a front block), or rolling ahead of them slowing them down. */
  stopping: boolean;
  /** A rear shunt last time it was behind (the next is a PIT). */
  shunted: boolean;
  /** Where it's steering for this step (for the `?debug` minimap). */
  aim: Point;
}

export function newDriver(): Driver {
  return { route: null, s: 0, replanIn: 0, stuck: 0, backing: 0, turning: 0, turnRest: 0, mode: 'route', move: null, moveSide: 0, moveFor: 0, moveLevel: 1, moveRest: 0, swiped: false, stopping: false, shunted: false, aim: [0, 0] };
}

/** A move is over: it hit (`hit`) or ran out of time. Then a rest before the next, by the move and the level. */
export function endMove(d: Driver, hit: boolean) {
  if (!d.move) return;
  const l = d.moveLevel;
  d.moveRest = d.move === 'pit' ? pitRest(l) : d.move === 'ram' ? (hit ? ramRest(l) : PURSUIT_MOVES.ram.miss) : d.move === 'swipe' ? swipeRest(l) : d.move === 'pin' || d.move === 'reverse' ? TACTICS.pin.rest : d.move === 'shunt' ? swipeRest(l) : TACTICS.intercept.rest;
  d.move = null;
}

/** Starts a move if the cop is placed for one (see `PURSUIT_MOVES`). */
function startMove(d: Driver, cop: Moving, player: Moving, tactic: Tactic, dist: number, pinOnly = false) {
  const M = PURSUIT_MOVES;
  const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
  const [dx, dy] = [cop.p[0] - player.p[0], cop.p[1] - player.p[1]];
  const along = dx * fx + dy * fy;
  const side = -dx * fy + dy * fx;
  const same = Math.cos(cop.heading - player.heading);
  const within = (v: number, [lo, hi]: [number, number]) => v >= lo && v <= hi;
  let move: MoveName | null = null;
  if (tactic.level >= TACTICS.pin.from && Math.abs(player.speed) < M.pin.speed && dist < M.pin.near) move = 'pin';
  else if (pinOnly) return;
  // Blocking ahead, the player coming up behind it: back into them.
  else if (d.stopping && along > 0 && along < Math.min(M.reverse.far, Math.max(M.reverse.near, (player.speed - Math.max(0, cop.speed)) * M.reverse.ahead)) && player.speed > M.reverse.speed && same > 0.3 && Math.abs(side) < 3) move = 'reverse';
  else if (same < M.intercept.across && player.speed > M.intercept.speed && within(along, M.intercept.along) && (cop.speed > M.intercept.speed || tactic.charge)) move = 'intercept';
  else if (tactic.squeeze && same > M.same && within(along, M.ram.along) && within(Math.abs(side), M.ram.side)) move = 'swipe';
  else if (same > M.same && player.speed > M.shunt.speed && cop.speed > M.shunt.speed && within(along, M.shunt.along) && Math.abs(side) < M.shunt.side && !d.shunted) move = 'shunt';
  else if (same > M.same && player.speed > M.pit.speed && cop.speed > M.pit.speed && within(along, M.pit.along) && within(Math.abs(side), M.pit.side)) move = 'pit';
  else if (same > M.same && player.speed > M.ram.speed && within(along, M.ram.along) && within(Math.abs(side), M.ram.side)) {
    // The SUVs ram; the others take turns, a swipe then a ram.
    move = tactic.suv || d.swiped ? 'ram' : 'swipe';
    d.swiped = move === 'swipe';
  }
  if (!move) return;
  // Right behind: a shunt, then a PIT, by turns.
  if (move === 'pit' && Math.abs(side) < M.shunt.side) d.shunted = false;
  if (move === 'shunt') d.shunted = true;
  d.move = move;
  d.moveSide = Math.sign(side) || 1;
  d.moveLevel = tactic.level;
  d.moveFor = move === 'pit' ? M.pit.for : move === 'ram' ? M.ram.for : move === 'swipe' ? M.swipe.for : move === 'pin' ? M.pin.for : move === 'reverse' ? M.reverse.for : move === 'shunt' ? M.shunt.for : M.intercept.for;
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
  /** How fast what's ahead is going the cop's way (m/s), if the drive knows (the player's car); else traffic's usual. */
  aheadSpeed?: number;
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

/**
 * Where the player has likely got to, out of sight: on along the road they were on (through
 * junctions the straightest way, as `spawnAhead`), as far as they'd have gone in up to
 * `PURSUIT.guessFor` s at the speed they had, facing the way they were going. A fast
 * getaway down a long road is followed down it, not looked for round where it was last
 * seen. Off the roads: the straight line on (`huntTarget`).
 */
export function roadGuess(graph: RoadGraph, last: Moving & { z?: number }, unseenFor: number): Moving {
  const go = Math.max(0, last.speed) * Math.min(unseenFor, PURSUIT.guessFor);
  const at = go > 1 ? spawnAhead(graph, { p: last.p, heading: last.heading, z: last.z ?? 0 }, go) : null;
  if (!at) return huntTarget(last, unseenFor);
  return { p: at.p, heading: wrap(at.heading + Math.PI), speed: last.speed };
}

/**
 * The search, once the guess runs out: round the furthest guess (`roadGuess`), on the
 * spots `SEARCH.near` m out to a ring that grows the longer the player stays unseen
 * (`ring` m, plus `grow` m a second past the guess, up to `most`).
 */
export const SEARCH = { near: 30, grow: 12, most: 450 };
export function searchRing(ring: number, unseenFor: number): number {
  return Math.min(SEARCH.most, ring + SEARCH.grow * Math.max(0, unseenFor - PURSUIT.guessFor));
}

/**
 * The most a cop following `route` from `s` should be going now (m/s, up to `top`) to make
 * every bend ahead: each taken at what the grip allows for how sharp it is, braked for in
 * time (see `PURSUIT.cornerGrip`).
 */
export function cornerSpeed(route: Route, s: number, speed: number, top: number): number {
  const P = PURSUIT;
  const look = Math.max(P.cornerLook, (speed * speed) / (2 * P.cornerBrake) + 15);
  let want = top;
  for (let x = 0; x <= look && s + x < route.length; x += P.cornerEvery) {
    const a = pointOnRoute(route, s + x).heading;
    const b = pointOnRoute(route, Math.min(route.length, s + x + P.cornerOver)).heading;
    const sharp = Math.abs(wrap(b - a)) / P.cornerOver;
    if (sharp < 1e-3) continue;
    const bend = Math.max(P.slowest, Math.sqrt(P.cornerGrip / sharp));
    want = Math.min(want, Math.sqrt(bend * bend + 2 * P.cornerBrake * Math.max(0, x - P.cornerEvery)));
  }
  return want;
}

/**
 * The player as the cops see them: the way they're going. Backing up faster than
 * `REVERSING` m/s, their heading is turned round and their speed made forward, so the spots
 * ahead are where they're backing to (blocking them there) and the spots behind are off
 * their nose, instead of the cops lining up in front of a car reversing away from them.
 */
export const REVERSING = 1.5;
export function travelling<T extends Moving>(player: T): T {
  return player.speed < -REVERSING ? { ...player, heading: wrap(player.heading + Math.PI), speed: -player.speed } : player;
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

/**
 * A spot ahead of the player along their road (it bends with it), for a cop given a spot
 * ahead: where (map), and the way the road goes there. The drive works it out from the road
 * graph (`roadSlot`); without one, the spot is straight ahead of the player.
 */
export interface RoadSpot {
  p: Point;
  heading: number;
}

/** Overtaking to get ahead: how far (m) past the player's nose it counts as ahead, and how far to the side it passes. */
export const OVERTAKE = { past: 3, side: 3.4, lane: 2.6 };

/** Rolling roadblock: a cop blocking ahead of a player faster than `from` m/s (50 km/h) doesn't stop dead: it rolls on `under` m/s slower than them, slowing them down; under `from`, it stops dead. It starts once `start` m ahead. */
export const ROLLING = { from: 50 / 3.6, under: 5, start: 8 };

/** The cop's input for this step. `top` is its car's top speed (m/s); `feel`, what its feelers found; `slot`, where round the player it goes (`loose`: the level 1 door); `tactic`, the moves it may make; `spotAt`, its spot ahead along the road (a slot ahead). */
export function pursue(d: Driver, cop: Moving, player: Moving, seen: boolean, top: number, dt: number, out: DriveInput, feel: Feelers = CLEAR, slot: SlotName = 'behind', loose = false, tactic: Tactic = NO_TACTIC, spotAt?: RoadSpot | null): DriveInput {
  const P = PURSUIT;
  const dist = Math.hypot(player.p[0] - cop.p[0], player.p[1] - cop.p[1]);
  const ahead = Math.max(0, player.speed);
  let aim: Point = player.p;
  let want: number;
  let slide = false;
  // Going for a spot ahead along the road: straight for it only once it's close, or the road there is near enough straight; else along the route (to it).
  const roadAhead = spotAt && aheadSlot(slot) ? spotAt : null;
  const toRoadSpot = roadAhead ? Math.hypot(roadAhead.p[0] - cop.p[0], roadAhead.p[1] - cop.p[1]) : 0;
  const straight = roadAhead && d.route ? seen && (toRoadSpot < P.closeAlways || (dist < P.direct && d.route.length - d.s < 1.15 * toRoadSpot)) : false;
  if (seen && dist < P.hold && Math.abs(player.speed) < P.holdSpeed && d.move !== 'pin') {
    d.mode = 'hold';
    want = 0;
  } else if (!d.route || (roadAhead ? straight : closeIn(d.route, d.s, cop, player, seen, dist))) {
    d.mode = 'close';
    const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
    // Ahead of the player (in front of its nose): block it there; otherwise follow behind.
    const inFront = (cop.p[0] - player.p[0]) * fx + (cop.p[1] - player.p[1]) * fy > 0;
    const blockAt = P.block + ahead * P.blockPerSpeed;
    const gap = followGap(tactic.level);
    // A front block: ahead of the player in its way, it stops dead until they're past (or stopped).
    const [copAlong, copSide] = [(cop.p[0] - player.p[0]) * fx + (cop.p[1] - player.p[1]) * fy, -(cop.p[0] - player.p[0]) * fy + (cop.p[1] - player.p[1]) * fx];
    const slotSide = aheadSlot(slot) ? slotOffset(slot, 0)[1] : 0;
    if (aheadSlot(slot) && seen && Math.abs(player.speed) > 1 && copAlong > ROLLING.start && Math.abs(copSide - slotSide) < 2.2) d.stopping = true;
    else if (d.stopping && (copAlong < 2 || !seen || Math.abs(player.speed) <= 1 || !aheadSlot(slot))) d.stopping = false;
    if (d.stopping) {
      d.mode = 'stop';
      if (ahead > ROLLING.from) {
        // A rolling roadblock: in the player's way, a little slower than them, keeping in front of them as they weave.
        want = Math.max(0, ahead - ROLLING.under);
        const lx = -fy;
        const ly = fx;
        aim = [player.p[0] + fx * (copAlong + 10) + lx * slotSide, player.p[1] + fy * (copAlong + 10) + ly * slotSide];
      } else {
        want = 0;
        aim = [cop.p[0] + Math.cos(cop.heading) * 10, cop.p[1] + Math.sin(cop.heading) * 10];
      }
    } else if (slot !== 'behind' && Math.cos(cop.heading - player.heading) > 0.3) {
      // Going the player's way: to its slot, at the player's speed plus what it can still
      // shed in time (or less, past it), steering for a point beyond it to run alongside.
      // A spot ahead goes along the road (`spotAt`); still behind the player's nose in their
      // lane, it first pulls out to pass on the freer side (overtaking), then cuts in.
      let spot = roadAhead ? roadAhead.p : slotPoint(slot, player, loose, gap);
      let [gx, gy] = roadAhead ? [Math.cos(roadAhead.heading), Math.sin(roadAhead.heading)] : [fx, fy];
      if (aheadSlot(slot) && copAlong < OVERTAKE.past) {
        const side = Math.abs(copSide) > 0.5 ? Math.sign(copSide) : feel.left >= feel.right ? 1 : -1;
        const lane = Math.abs(copSide) < OVERTAKE.lane ? OVERTAKE.side : Math.abs(copSide);
        spot = [player.p[0] + fx * (OVERTAKE.past + 2) - fy * side * lane, player.p[1] + fy * (OVERTAKE.past + 2) + fx * side * lane];
        [gx, gy] = [fx, fy];
      }
      const along = (spot[0] - cop.p[0]) * gx + (spot[1] - cop.p[1]) * gy;
      const toSpot = Math.hypot(spot[0] - cop.p[0], spot[1] - cop.p[1]);
      const closing = toSpot < P.arrive ? 0 : Math.sqrt(2 * P.closing * Math.max(0, toSpot - 1));
      want = along >= 0 ? ahead + closing : Math.max(0, ahead - Math.sqrt(2 * P.closing * Math.max(0, -along - 1)));
      // Steering for a point past the spot, or past itself if it has overshot (easing off, not turning round for it).
      const past = Math.max(SLOT.steerAhead, ahead * 0.5) + Math.max(0, -along);
      aim = [spot[0] + gx * past, spot[1] + gy * past];
    } else if (inFront && dist < blockAt) {
      // Already between the player and its block spot: stop right here, facing the player.
      want = 0;
    } else {
      const back = inFront ? -blockAt : -slotOffset('behind', ahead, false, gap)[0] + (tactic.back ?? 0);
      const spot: Point = [player.p[0] - fx * back, player.p[1] - fy * back];
      aim = spot;
      if (!inFront) {
        // Following: steering for a point down the player's way past its spot (or past itself
        // if it has overshot), like the other slots. Aimed at the spot itself, a cop close
        // behind swung from side to side at every little drift, into walls and traffic.
        const along = (spot[0] - cop.p[0]) * fx + (spot[1] - cop.p[1]) * fy;
        const past = Math.max(SLOT.steerAhead, ahead * 0.5) + Math.max(0, -along);
        aim = [spot[0] + fx * past, spot[1] + fy * past];
      }
      const toAim = Math.hypot(spot[0] - cop.p[0], spot[1] - cop.p[1]);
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
    want = cornerSpeed(route, d.s, cop.speed, top);
    // A sharp turn close ahead, at speed: slide it round on the handbrake.
    let near = 0;
    for (let x = 5; x <= P.slideNear; x += 5) near = Math.max(near, Math.abs(wrap(pointOnRoute(route, Math.min(route.length, d.s + x)).heading - h0)));
    slide = near >= P.slide && cop.speed > P.slideFrom;
    // The route ends at the player (or its spot ahead of them): arrive at the player's pace, not flat out.
    want = Math.min(want, ahead + Math.sqrt(2 * P.closing * Math.max(0, route.length - d.s - (roadAhead ? 0 : P.gap))));
  }
  // The moves: under way, or starting now (close in, in sight, the budget allowing).
  d.moveRest = Math.max(0, d.moveRest - dt);
  const close = d.mode === 'close' || d.mode === 'stop';
  if (d.move) {
    d.moveFor -= dt;
    const passed = d.move === 'intercept' && (player.p[0] - cop.p[0]) * Math.cos(cop.heading) + (player.p[1] - cop.p[1]) * Math.sin(cop.heading) < -3;
    if (d.moveFor <= 0 || (!close && d.mode !== 'hold') || !seen || passed) endMove(d, false);
  } else if ((close || d.mode === 'hold') && seen && ((tactic.moves && d.moveRest <= 0) || tactic.squeeze || tactic.charge)) startMove(d, cop, player, tactic, dist, d.mode === 'hold');
  if (d.move) {
    const M = PURSUIT_MOVES;
    const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
    const [lx, ly] = [-fy, fx];
    let [along, side] = [0, 0];
    if (d.move === 'pit') {
      // The rear corner on its side.
      [along, side] = [-1.7, d.moveSide * M.pit.corner];
      want = ahead + M.pit.push;
    } else if (d.move === 'ram') {
      [along, side] = [ahead * 0.15, 0];
      want = ahead + M.ram.push;
    } else if (d.move === 'swipe') {
      // Just into the side facing it: a swerve, not a T-bone.
      [along, side] = [0.3 + ahead * 0.1, d.moveSide * 0.8];
      want = ahead + M.swipe.push;
    } else if (d.move === 'pin') {
      want = M.pin.push;
    } else if (d.move === 'reverse') {
      want = 0;
    } else if (d.move === 'shunt') {
      // The back bumper's middle.
      along = -2.2;
      want = ahead + M.shunt.push;
    } else {
      // Where the player's front will be when it gets there.
      const closing = Math.max(10, cop.speed + Math.max(0, -Math.cos(cop.heading - player.heading)) * ahead);
      along = ahead * clamp(dist / closing, 0, 3) + M.intercept.lead;
      want = top;
    }
    aim = [player.p[0] + fx * along + lx * side, player.p[1] + fy * along + ly * side];
    d.stopping = false;
    d.mode = d.move;
  }
  want = clamp(want, 0, top * P.topShare);
  const err = wrap(Math.atan2(aim[1] - cop.p[1], aim[0] - cop.p[0]) - cop.heading);
  let steer = clamp(err / P.fullLock, -1, 1);

  // Feelers: steer away from the nearer side, slow for what's in front.
  const reach = feelerReach(cop.speed);
  const near = (x: number) => (x < reach ? 1 - x / reach : 0);
  const [l, c, r] = [near(feel.left), near(feel.ahead), near(feel.right)];
  if (d.mode !== 'hold' && d.mode !== 'stop' && !d.move) {
    // Something ahead and a side clear: round it on that side (the freer one), without braking as if it were standing still.
    const open = c > 0 && Math.max(feel.left, feel.right) >= reach;
    if (open) {
      const side = feel.left >= feel.right ? 1 : -1;
      steer = clamp(steer + P.avoid * P.pass * side * c, -1, 1);
      want = Math.min(want, (feel.aheadSpeed ?? P.passSpeed) + Math.sqrt(2 * P.passBrake * Math.max(0, feel.ahead - P.room)));
    } else {
      const away = r - l || (c > 0 ? Math.sign(steer || 1) : 0);
      steer = clamp(steer + P.avoid * (away * Math.max(l, r, c)), -1, 1);
      want = Math.min(want, Math.sqrt(2 * P.closing * Math.max(0, feel.ahead - P.room)));
    }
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
  if (slide && !d.move && Math.abs(err) > 0.35) {
    out.handbrake = true;
    out.brake = 0;
  }
  // Backing into the player: the brake pedal reverses once stopped; the tail steered at them (reversing, the tail goes the way the wheels turn).
  if (d.move === 'reverse') {
    const back = wrap(Math.atan2(player.p[1] - cop.p[1], player.p[0] - cop.p[0]) - (cop.heading + Math.PI));
    out.throttle = 0;
    out.brake = 1;
    out.steer = -clamp(back / P.fullLock, -1, 1);
  }

  // Turning round for something behind it: stop, then reverse with the wheels turned to
  // swing the nose round; then (or after `turnFor` s of it) forward again for a while
  // before it may reverse again, so it can't back up forever.
  d.turnRest = Math.max(0, d.turnRest - dt);
  if (d.mode !== 'hold' && d.mode !== 'stop' && !d.move && d.backing <= 0 && d.turnRest <= 0 && (d.turning > 0 || Math.abs(err) > P.turnFrom)) {
    d.mode = 'turn';
    if (d.turning === 0 && cop.speed > P.jTurnFrom) {
      // Fast: spun round on the handbrake, toward what it's after.
      out.handbrake = true;
      out.throttle = 0.4;
      out.brake = 0;
      out.steer = Math.sign(err);
    } else if (d.turning === 0 && cop.speed > P.turnSpeed) {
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
  d.aim = aim;
  return out;
}

/**
 * Catching up (rubber-banding): a cop gets more engine and top speed, always, growing with
 * how far it is from where it's going round the player (`catchUpDistance`: a cop going for
 * a spot ahead still has to get past the player): none within `near` m, all of `most` (a
 * share of its power, by alert level; `aheadMore` times that for a spot ahead) from `far`
 * m. Out of sight it gets at least `unseen` of that.
 * The boost eases toward what it should be at `ease` per second, so it never jumps.
 */
export const CATCH_UP = { most: [0.15, 0.2, 0.25, 0.3], near: 35, far: 150, unseen: 0.5, ease: 0.25, aheadMore: 1.3, overtake: 60 };

export interface CatchUp {
  /** The boost now. */
  boost: number;
}

export function newCatchUp(): CatchUp {
  return { boost: 0 };
}

/**
 * How far a cop is from where it's going round the player, for its catch-up: its slot's
 * spot (the player for `behind`); for a spot ahead while still behind the player's nose,
 * `overtake` m more (it has to get past them first, and catch up harder for it).
 */
export function catchUpDistance(cop: Point, player: Moving, slot: SlotName): number {
  if (slot === 'behind') return Math.hypot(player.p[0] - cop[0], player.p[1] - cop[1]);
  const spot = slotPoint(slot, player);
  const d = Math.hypot(spot[0] - cop[0], spot[1] - cop[1]);
  const along = (cop[0] - player.p[0]) * Math.cos(player.heading) + (cop[1] - player.p[1]) * Math.sin(player.heading);
  return aheadSlot(slot) && along < 0 ? d + CATCH_UP.overtake : d;
}

/** The boost this step (a share of the cop's power), given how far it is from where it's going (m, `catchUpDistance`), whether it sees the player, the alert level and the step (s); `ahead`: going for a spot ahead (`aheadMore` times the boost). */
export function catchUp(c: CatchUp, dist: number, seen: boolean, level: number, dt: number, ahead = false): number {
  const C = CATCH_UP;
  const most = C.most[Math.min(C.most.length, Math.max(1, level)) - 1] * (ahead ? C.aheadMore : 1);
  const far = clamp((dist - C.near) / (C.far - C.near), 0, 1);
  const want = most * (seen ? far : Math.max(C.unseen, far));
  const step = C.ease * dt;
  c.boost = clamp(want, c.boost - step, c.boost + step);
  return c.boost;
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
  const at = alongRoad(graph, player, -back);
  if (!at) return null;
  const { e, pose, oneway } = at;
  const heading = at.against ? pose.heading + Math.PI : pose.heading;
  const off = e.oneway || oneway ? 0 : Math.min(e.w / 4, 2);
  return { p: [pose.p[0] + Math.sin(heading) * off, pose.p[1] - Math.cos(heading) * off], heading: wrap(heading), z: pose.z };
}

/**
 * A spot `ahead` meters ahead of the player along the road they're on (through junctions,
 * straightest on), on the same carriageway (never the far side of a divided road), in
 * the player's lane, facing back at the player (`lane`: false for the middle of the
 * carriageway, as for a roadblock). Its `w` is the carriageway's width. Null off the roads.
 */
export function spawnAhead(graph: RoadGraph, player: Spot, ahead: number, lane = true): (Spot & { w: number; edge: number; s: number }) | null {
  const at = alongRoad(graph, player, ahead);
  if (!at) return null;
  const { e, pose, oneway } = at;
  // The way the player goes there, and back at them.
  const going = at.against ? pose.heading + Math.PI : pose.heading;
  // The player's lane: right of the middle, the way they go (on a two-way road).
  const off = lane && !e.oneway && !oneway ? Math.min(e.w / 4, 2) : 0;
  return { p: [pose.p[0] + Math.sin(going) * off, pose.p[1] - Math.cos(going) * off], heading: wrap(going + Math.PI), z: pose.z, w: e.w, edge: at.edge, s: at.s };
}

/**
 * A spot ahead of the player along their road (`RoadSpot`), for a cop given one of the
 * spots ahead: the slot's distance ahead (`slotOffset`) on along the road the way the
 * player goes (through junctions the straightest way), as far to the side of the road's
 * middle as the player is now plus the slot's own offset, kept on the road. Null for the
 * other slots, or off the roads.
 */
export function roadSlot(graph: RoadGraph, player: Spot & { speed: number }, slot: SlotName): RoadSpot | null {
  if (!aheadSlot(slot)) return null;
  const [along, side] = slotOffset(slot, player.speed);
  const here = alongRoad(graph, player, 0);
  if (!here) return null;
  const g0 = here.against ? here.pose.heading + Math.PI : here.pose.heading;
  // How far left of the road's middle the player is.
  const lat = -(player.p[0] - here.pose.p[0]) * Math.sin(g0) + (player.p[1] - here.pose.p[1]) * Math.cos(g0);
  const at = alongRoad(graph, player, along);
  if (!at) return null;
  const g = at.against ? at.pose.heading + Math.PI : at.pose.heading;
  const room = Math.max(0, at.e.w / 2 - 1.2);
  const off = clamp(lat + side, -room, room);
  return { p: [at.pose.p[0] - Math.sin(g) * off, at.pose.p[1] + Math.cos(g) * off], heading: wrap(g) };
}

/** Where the road the player is on goes `d` m on (back if negative), the way they drive along it, through junctions the straightest way. */
function alongRoad(graph: RoadGraph, player: Spot, d: number) {
  const at = snap(graph, player.p, { heading: player.heading, z: player.z, reach: 30 });
  if (!at) return null;
  let edge = at.edge;
  const first = graph.edges[edge];
  // Going against a one-way: forward is back along it.
  const against = Math.cos(player.heading - anchorPose(graph, at).heading) < 0;
  // Along the edge's direction: forward for the player is + unless going against it.
  const step = against ? -d : d;
  let s = at.s + step;
  for (let guard = 0; guard < 12 && (s < 0 || s > graph.edges[edge].length); guard++) {
    const e = graph.edges[edge];
    // Past the end: an edge leaving there; before the start: one arriving. The straightest.
    const past = s > e.length;
    const options = past ? graph.out[e.to] : graph.inc[e.from];
    const h0 = anchorPose(graph, { edge, s: past ? e.length : 0 }).heading;
    let best = -1;
    let bestCos = -2;
    for (const ei of options) {
      const x = graph.edges[ei];
      if (ei === e.twin || !x.main) continue;
      const h = anchorPose(graph, { edge: ei, s: past ? 0 : x.length }).heading;
      const c = Math.cos(h - h0);
      if (c > bestCos) [best, bestCos] = [ei, c];
    }
    if (best < 0) {
      s = clamp(s, 0, e.length);
      break;
    }
    s = past ? s - e.length : s + graph.edges[best].length;
    edge = best;
  }
  const e = graph.edges[edge];
  const sAt = clamp(s, 0, e.length);
  return { e, edge, s: sAt, pose: anchorPose(graph, { edge, s: sAt }), against, oneway: first.oneway };
}

