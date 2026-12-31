/**
 * The one driver every cop shares: it turns an order (where to head, how fast; the brain's,
 * kamote/ai/brain.ts) into the pedals and steering for one physics step, the same kind of
 * input the player gives (car/controls.ts), so cops run on the same handling. Pure.
 *
 * - **Steering** at the order's point, and off what its **feelers** find: rays ahead from
 *   its front's corners and middle, a little and further off to each side, and toward where it's heading
 *   (the drive casts them) against buildings, walls and columns. With one ahead and a way past
 *   it goes round on the freer side and stays with that side for a moment; hemmed in, it
 *   steers away from the nearer side and slows.
 * - **Round everything else** (kamote/ai/dodge.ts): traffic, parked cars, props and wrecks,
 *   seen well ahead and passed with a clean change of lane.
 * - **Round each other** (kamote/ai/crowd.ts): it keeps off the other cops by where they're
 *   about to be, not by braking for them like for a wall.
 * - **Turn**: what it's heading for is behind it: it stops, then reverses with the wheels
 *   turned to swing its nose round, then drives on (a car can't turn standing still, and
 *   circling forward on full lock hit the parked cars); at speed, it runs on for a moment,
 *   braking, then a handbrake turn.
 * - **Stuck**: not moving while it wants to, or on the gas and getting nowhere (under
 *   `nowhere` m in `nowhereFor` s: grinding along a wall counts): it backs up, steering the
 *   other way; still stuck, longer and to the other side.
 *
 * Following a route (`cornerSpeed`, `trackRoute`): where it is along it is looked for only a
 * short way around the last answer (a route round a block passes near itself, and jumping
 * to the far side sent the cop away), and it brakes for the bends like a player would.
 */
import type { DriveInput } from '../../car/controls';
import { hypot2 } from '../../map/hypot';
import { bendWith } from '../../car/turning';
import type { Point } from '../../map/types';
import { pointOnRoute, type Route } from '../../routing/route';
import { PURSUIT, type Moving } from '../pursuit';
import { keepClear, type Neighbour } from './crowd';
import { DODGE, type Dodge } from './dodge';
import type { MoveName } from './moves';

/** What the cop is doing (for the `?debug` minimap). */
export type CopMode = 'route' | 'close' | 'hold' | 'turn' | 'back' | 'stop' | MoveName;

export interface Driver {
  /** The route to the player, and how far along it the cop is (m). */
  route: Route | null;
  s: number;
  /** Where the route was planned to (the player, or a spot by them, as they were then). */
  goal: Point | null;
  /** Going straight for the player, not along its route (it keeps at it a little past where it would start to: `PURSUIT.direct`). */
  direct: boolean;
  /** Seconds until it wants a new route. */
  replanIn: number;
  stuck: number;
  backing: number;
  /** Getting nowhere: where it was last really on its way from, for how long since (s), and how many times in a row it has had to back up (each longer, and the other way). */
  from: Point;
  nowhere: number;
  tries: number;
  /** The player's speed as it has noticed it so far (m/s): late at low levels (`REACT`). */
  reckoned: number | null;
  /** The player stopped, and it has parked by them for good (until they move off). */
  parked: boolean;
  /** Seconds into a turn round (reversing), or 0; and seconds before it may start another. */
  turning: number;
  turnRest: number;
  /** Running on, braking, before it spins round after a player who turned back (s left). */
  juked: number;
  /** The way it's turning round (+1 left, 0: it isn't), kept until it's round; how long it has tried to reverse in it and couldn't (s); and whether it's turning to go the player's way ahead of them (the brain's `swing`). */
  turnSide: number;
  turnHeld: number;
  swinging: boolean;
  mode: CopMode;
  /** A move under way, which side of the player it's on (+1 left), its seconds left, and seconds before another pin. */
  move: MoveName | null;
  moveSide: number;
  moveFor: number;
  moveRest: number;
  /** It has made its move in this play (or charge): no more until the next one. */
  spent: boolean;
  /** An intercept's line, once it's picked: it can't correct any more. */
  line: Point | null;
  /** Stopped dead ahead of the player, in its way (a front block), or rolling ahead of them slowing them down. */
  stopping: boolean;
  /** Getting round something: for how much longer it stays with a side (s), and which (+1 left). */
  dodging: number;
  dodgeSide: number;
  /** Its heading a step ago (rad), for how fast it's turning. */
  heading: number | null;
  /** Going round something: on which side (+1 left), and for how long it stays with that (s). */
  passSide: number;
  passFor: number;
  /** In the ring round a stopped player: up against their car, and how long it has stood short of it (s). */
  leaning: boolean;
  /** Its place in the last rolling block it was in (+1 left, -1 right, 0 the middle; null: none): turning back, side by side, they each turn their own way, the middle one reversing. */
  abreast: number | null;
  /** The run before a hard turn back, so far (s). */
  run: number;
  spun: boolean;
  /** Reversing to its side of the ring; blocked in that, it pulls out forward and swings round for this long (s). */
  reversing: boolean;
  fore: number;
  balked: number;
  /** How many times it had to: each time it comes in another way (ring.ts `ringWay`). */
  balks: number;
  /** Where it's steering for this step (for the `?debug` minimap). */
  aim: Point;
}

export function newDriver(): Driver {
  return { route: null, s: 0, goal: null, direct: false, replanIn: 0, stuck: 0, backing: 0, from: [Infinity, 0], nowhere: 0, tries: 0, reckoned: null, parked: false, turning: 0, turnRest: 0, juked: 0, turnSide: 0, turnHeld: 0, swinging: false, mode: 'route', move: null, moveSide: 0, moveFor: 0, moveRest: 0, spent: false, line: null, stopping: false, dodging: 0, dodgeSide: 0, heading: null, passSide: 0, passFor: 0, leaning: false, abreast: null, run: 0, spun: false, reversing: false, fore: 0, balked: 0, balks: 0, aim: [0, 0] };
}

/** How far (m) the feelers reach before hitting something (Infinity: clear): well off to the left, ahead (from its front's corners and middle, the nearest), well off to the right. */
export interface Feelers {
  left: number;
  ahead: number;
  right: number;
  /** Just off its nose to each side (`FEELER_NEAR`): the ways past something ahead. As the wide ones when not given. */
  nearLeft?: number;
  nearRight?: number;
  /** Toward where it's heading: clear, it's a bend to take, not something to stop for. */
  aim?: number;
  /** How fast what's ahead is going the cop's way (m/s), if the drive knows; else traffic's usual. */
  aheadSpeed?: number;
}

export const CLEAR: Feelers = { left: Infinity, ahead: Infinity, right: Infinity };

/** The feelers' angles off the nose (rad), and how far they reach at a speed (m/s). */
export const FEELER_ANGLE = 0.45;
export const FEELER_NEAR = 0.17;
export function feelerReach(speed: number): number {
  return Math.min(PURSUIT.feelMax, PURSUIT.feel + PURSUIT.feelPerSpeed * Math.max(0, speed));
}

/**
 * The most a cop following `route` from `s` should be going now (m/s, up to `top`) to make
 * every bend ahead: each taken at what the grip allows, braked for in time. How tight a bend
 * is comes from its turn over `cornerOver` m, and from the road's width: cutting it by
 * `cornerRoom` m makes a small kink where two roads join next to nothing, as it is for a
 * player, and hardly helps in a right-angled turn.
 */
export function cornerSpeed(route: Route, s: number, speed: number, top: number, grip = 1): number {
  const P = PURSUIT;
  const look = Math.max(P.cornerLook, (speed * speed) / (2 * P.cornerBrake) + 15);
  let want = top;
  for (let x = 0; x <= look && s + x < route.length; x += P.cornerEvery) {
    const a = pointOnRoute(route, s + x).heading;
    const b = pointOnRoute(route, Math.min(route.length, s + x + P.cornerOver)).heading;
    const turn = Math.abs(wrap(b - a));
    if (turn < 0.02) continue;
    const radius = Math.max(P.cornerOver / turn, P.cornerRoom / (1 - Math.cos(turn / 2)));
    const bend = Math.max(P.slowest, bendWith(Math.sqrt(P.cornerGrip * grip * radius)));
    want = Math.min(want, Math.sqrt(bend * bend + 2 * P.cornerBrake * Math.max(0, x - P.cornerEvery)));
  }
  return want;
}

/** How far to the left (m) a cop on `route` at `s` should be for the sharp bend ahead: out to its far side first, so it needn't turn so tight or run wide into the corner's buildings. */
export function entryLine(route: Route, s: number, speed: number): number {
  const P = PURSUIT;
  const from = pointOnRoute(route, s).heading;
  for (let x = P.late; x <= P.late + Math.max(0, speed) * P.early && s + x < route.length; x += 3) {
    const turn = wrap(pointOnRoute(route, Math.min(route.length, s + x + 8)).heading - from);
    if (Math.abs(turn) > P.sharp) return -Math.sign(turn) * P.wide;
  }
  return 0;
}

/** True once every `PURSUIT.replan` s: time to plan a new route to the player. */
export function wantsRoute(d: Driver, dt: number): boolean {
  d.replanIn -= dt;
  if (d.replanIn > 0) return false;
  d.replanIn = PURSUIT.replan;
  return true;
}

/** A new route to `goal` (or none found: the cop then drives straight for the player). */
export function setRoute(d: Driver, route: Route | null, goal: Point | null = null) {
  d.route = route;
  d.s = 0;
  d.goal = goal;
}

/**
 * Where to plan a cop's next route from: on the one it's driving, a moment on, facing the
 * way that goes. From the car itself, halfway round a corner, the nearest road could be the
 * one across, and the new route began by turning back.
 */
export function planFrom(d: Driver, cop: Moving): { p: Point; heading: number } {
  if (!d.route || d.backing > 0 || d.turning > 0) return cop;
  const s = trackRoute(d.route, cop.p, d.s - PURSUIT.trackBack, d.s + PURSUIT.trackAhead);
  const on = pointOnRoute(d.route, s);
  if (s > d.route.length - 1 || dist(on.p, cop.p) > PURSUIT.onRoute || Math.cos(on.heading - cop.heading) < 0.3) return cop;
  return pointOnRoute(d.route, Math.min(d.route.length, s + 1));
}

/**
 * Takes a newly planned route, unless it starts by turning back and the one it's driving
 * gets it there about as well: with two ways round as long as each other, the pick changed
 * every second, and the cop swung round each time.
 */
export function takeRoute(d: Driver, cop: Moving, route: Route | null, goal: Point) {
  const P = PURSUIT;
  const old = d.route;
  if (old && route && cop.speed > P.turnSpeed && turnsBack(route, 0, cop)) {
    const s = trackRoute(old, cop.p, d.s - P.trackBack, d.s + P.trackAhead);
    const left = old.length - s;
    if (left > P.look && !turnsBack(old, s, cop) && left + dist(old.points[old.points.length - 1], goal) < route.length + P.turnBack + cop.speed * P.turnBackPerSpeed) return;
  }
  setRoute(d, route, goal);
}

/** Does a route go off behind the cop from `s` m along it? */
function turnsBack(route: Route, s: number, cop: Moving): boolean {
  const to = pointOnRoute(route, Math.min(route.length, s + PURSUIT.look + PURSUIT.lookPerSpeed * Math.max(0, cop.speed))).p;
  return Math.abs(wrap(Math.atan2(to[1] - cop.p[1], to[0] - cop.p[0]) - cop.heading)) > PURSUIT.turnFrom * 0.8;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const dist = (a: Point, b: Point) => hypot2(a[0] - b[0], a[1] - b[1]);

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
    const off = hypot2(p[0] - a[0] - dx * t, p[1] - a[1] - dy * t);
    if (off < best.off) best = { s: acc[i] + t * Math.sqrt(l2), off };
  }
  return best.s;
}

/** What the brain wants this step: what for, where to steer, how fast (m/s). */
export interface Order {
  mode: CopMode;
  aim: Point;
  want: number;
  /** Standing or striking: the feelers and the other cops don't turn it aside, and it isn't stuck. */
  set?: boolean;
  /** No turning round now, whatever's behind it. */
  on?: boolean;
  /** Backward, tail first, at `want`: what it's after is behind it and close. */
  back?: boolean;
  /** Turning back in a hurry: with too little speed for a handbrake turn it takes a short run first, instead of a slow turn in three goes. */
  hard?: boolean;
  /** Nothing that moves holds it up (a parked car, traffic): closing in on a stopped player, it pushes through. */
  shove?: boolean;
  /** The other cops don't hold it up: it shoulders past them (closing in on a stopped player). */
  barge?: boolean;
  /** Standing there: it holds itself on the handbrake, so it isn't rolled out of the way. */
  hold?: boolean;
}

/** The pedals and steering for an order. `top` is the car's top speed (m/s); `feel`, what its feelers found; `others`, the cops near it. */
export function steerTo(d: Driver, cop: Moving, order: Order, top: number, dt: number, out: DriveInput, feel: Feelers = CLEAR, others: readonly Neighbour[] = [], round: Dodge | null = null): DriveInput {
  const P = PURSUIT;
  const { aim } = order;
  // Something in its way: round it (dodge.ts), on the line that gets it past.
  const way = round && !order.set && !order.shove ? round : null;
  d.dodging = way ? DODGE.keep : Math.max(0, d.dodging - dt);
  if (way?.side) d.dodgeSide = way.side;
  else if (d.dodging <= 0) d.dodgeSide = 0;
  let want = clamp(order.want, 0, top * P.topShare);
  if (way) want = Math.min(want, way.most);
  const err = wrap(Math.atan2((way ?? order).aim[1] - cop.p[1], (way ?? order).aim[0] - cop.p[0]) - cop.heading);
  // By where its nose will be in a moment, not where it is: it straightens up in time instead of weaving.
  const rate = d.heading === null || dt <= 0 ? 0 : clamp(wrap(cop.heading - d.heading) / dt, -P.settleMost, P.settleMost);
  d.heading = cop.heading;
  let steer = clamp((err - (cop.speed > P.turnSpeed ? rate * P.settle : 0)) / (P.fullLock * (1 + P.calmer * Math.max(0, cop.speed))), -1, 1);
  // Changing lanes round something: as hard as that takes.
  if (way?.side && way.turn !== undefined && cop.speed > P.dodgeFrom) steer = clamp((way.turn + (way.turn - rate) * P.dodgeSure) / P.turns, -1, 1);
  d.mode = order.mode;
  // Waiting behind another cop isn't being stuck.
  let held = false;

  if (!order.set) {
    // Feelers: steer away from the nearer side, slow for what's in front.
    const reach = feelerReach(cop.speed);
    // Hemmed in back and front, it uses all the room there is: a turn in three goes, or more.
    const room = d.tries >= P.tightAfter ? P.tight : P.room;
    const near = (x: number) => (x < reach ? 1 - x / reach : 0);
    // With the way ahead clear, what's off to a side only matters once it's about to be scraped: a row of parked cars alongside is no reason to swerve.
    const beside = (x: number) => clamp((P.beside - x * Math.sin(FEELER_ANGLE)) / (P.beside - P.scrape), 0, 1);
    const c = near(feel.ahead);
    const [l, r] = c > 0 ? [near(feel.left), near(feel.right)] : [beside(feel.left), beside(feel.right)];
    // A way past on each side: open well beyond what's ahead, and wide enough for the car.
    const open = (near: number, wide: number) => near > feel.ahead + P.passBeyond && wide * Math.sin(FEELER_ANGLE) > P.passWidth;
    const [nl, nr] = [feel.nearLeft ?? feel.left, feel.nearRight ?? feel.right];
    const [goL, goR] = [open(nl, feel.left), open(nr, feel.right)];
    d.passFor = Math.max(0, d.passFor - dt);
    if (c === 0 && d.passFor === 0) d.passSide = 0;
    if (c > 0 && Math.abs(err) > P.bendFrom && (feel.aim ?? 0) >= Math.min(reach, dist(aim, cop.p))) {
      // The way it's turning is clear: a bend, taken at the speed for it.
      want = Math.min(want, P.passSpeed + Math.sqrt(2 * P.passBrake * Math.max(0, feel.ahead - room)));
    } else if (c > 0 && (goL || goR)) {
      // Something ahead and a way past: round it on the side it has already taken, else the freer one (the one it's heading for, if they're much the same).
      const sameish = Math.abs(Math.min(nl, reach) - Math.min(nr, reach)) < P.passBeyond;
      if (!d.passSide || !(d.passSide > 0 ? goL : goR)) d.passSide = goL !== goR ? (goL ? 1 : -1) : sameish && Math.abs(err) > 0.02 ? Math.sign(err) : nl >= nr ? 1 : -1;
      d.passFor = P.passKeep;
      // Gently while it's far off, hard once it's close.
      steer = clamp(steer + P.avoid * P.pass * d.passSide * c * Math.min(1, 1.5 * c), -1, 1);
      want = Math.min(want, Math.max(P.passSpeed, feel.aheadSpeed ?? 0) + Math.sqrt(2 * P.passBrake * Math.max(0, feel.ahead - room)));
    } else {
      const away = r - l || (c > 0 ? Math.sign(steer || 1) : 0);
      steer = clamp(steer + P.avoid * (away * Math.max(l, r, c)), -1, 1);
      want = Math.min(want, Math.max(0, feel.aheadSpeed ?? 0) + Math.sqrt(2 * P.closing * Math.max(0, feel.ahead - room)));
    }
    // The other cops: round them, and not into the one in front.
    const clear = order.barge ? { steer: 0, most: Infinity } : keepClear(cop, others);
    steer = clamp(steer + clear.steer, -1, 1);
    want = Math.min(want, clear.most);
    held = clear.most < P.stuckWant;
  }

  if (order.back) {
    // Tail first: hard on the reverse, the wheels turned to swing its back end that way.
    const tail = wrap(err + Math.PI);
    out.handbrake = false;
    out.steer = clamp(-tail / P.fullLock, -1, 1);
    out.throttle = cop.speed < -order.want - 1 ? 0.6 : 0;
    out.brake = cop.speed > -order.want ? 1 : 0;
    [d.turning, d.turnSide, d.backing, d.stuck] = [0, 0, 0, 0];
    d.aim = aim;
    return out;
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
  if (order.hold && want < 0.5) out.handbrake = true;
  turnRound(d, cop, order, err, dt, out);
  unstick(d, cop, order, steer, Math.min(feel.ahead, round?.gap ?? Infinity), held, dt, out);
  d.aim = aim;
  return out;
}

/** What it's heading for is behind it: stop, reverse with the wheels turned to swing the nose round, then (or after `turnFor` s of it) forward again for a while before it may reverse again, so it can't back up forever. */
function turnRound(d: Driver, cop: Moving, order: Order, err: number, dt: number, out: DriveInput) {
  const P = PURSUIT;
  d.turnRest = Math.max(0, d.turnRest - dt);
  if (order.set || order.on || d.backing > 0 || d.turnRest > 0 || !(d.turning > 0 || Math.abs(err) > (d.turnSide ? P.turnDone : P.turnFrom))) {
    d.turnSide = d.run = 0;
    d.spun = false;
    return;
  }
  d.mode = 'turn';
  // One way round, to the end: with the target right behind it, the shorter way keeps changing.
  if (!d.turnSide) [d.turnSide, d.turnHeld, d.juked] = [(Math.abs(err) > 2.4 && d.abreast) || Math.sign(err) || 1, 0, cop.speed > P.jTurnFrom ? P.juked : 0];
  if (d.juked > 0) {
    // Caught out: it goes on a moment, braking.
    d.juked -= dt;
    [out.throttle, out.brake, out.steer, out.handbrake] = [0, 1, 0, false];
    return;
  }
  if (order.hard && d.turning === 0 && d.run < P.runUp && cop.speed > -1.5 && cop.speed < P.runTo && !d.spun) {
    d.run += dt;
    [out.throttle, out.brake, out.steer, out.handbrake] = [1, 0, 0.35 * d.turnSide, false];
    return;
  }
  if (order.hard && cop.speed > P.jTurnFrom) d.spun = true;
  if (d.turning === 0 && cop.speed > P.jTurnFrom) {
    // Fast: spun round on the handbrake, toward what it's after.
    out.handbrake = true;
    out.throttle = 0.4;
    out.brake = 0;
    out.steer = d.turnSide;
  } else if (d.turning === 0 && cop.speed > P.turnSpeed) {
    out.throttle = 0;
    out.brake = 1;
  } else if (d.turning < P.turnFor && Math.abs(err) > P.turnDone && d.turnHeld < P.turnHeld) {
    d.turning += dt;
    // Something's behind it: round forward then.
    d.turnHeld = Math.abs(cop.speed) < P.stuckSpeed ? d.turnHeld + dt : 0;
    out.throttle = 0;
    out.brake = 1; // stopped, the brake pedal reverses
    out.steer = -d.turnSide;
  } else {
    d.turning = d.turnSide = 0;
    d.turnRest = P.turnRest;
  }
}

/** Stuck against something: back up, turning the other way; again soon after, longer and to the other side. */
function unstick(d: Driver, cop: Moving, order: Order, steer: number, ahead: number, held: boolean, dt: number, out: DriveInput) {
  const P = PURSUIT;
  // By what it was ordered, not by what the feelers leave of it: nose against a parked car they leave nothing, and it stood there for good.
  const trying = !order.set && !held && order.want > P.stuckWant;
  // Really on its way: that far from where it last was.
  if (!trying || hypot2(cop.p[0] - d.from[0], cop.p[1] - d.from[1]) > P.nowhere) {
    if (trying && d.backing <= 0 && d.nowhere < P.nowhereFor) d.tries = Math.max(0, d.tries - dt * 0.2);
    d.from = [cop.p[0], cop.p[1]];
    d.nowhere = 0;
  } else if (d.backing <= 0 && d.turning === 0) d.nowhere += Math.abs(cop.speed) < P.creeping ? dt : dt * 0.5;
  d.stuck = d.backing <= 0 && d.turning === 0 && trying && Math.abs(cop.speed) < P.stuckSpeed ? d.stuck + dt : 0;
  if (d.backing <= 0 && (d.stuck > P.stuckAfter || d.nowhere > P.nowhereFor)) {
    d.tries = Math.min(P.backMost, Math.floor(d.tries) + 1);
    d.backing = P.backFor * (1 + 0.5 * (d.tries - 1));
    d.stuck = d.nowhere = d.turning = 0;
  }
  if (d.backing <= 0) return;
  d.mode = 'back';
  // Still nose to it: on back until there's room to steer round (or it can't go further back).
  if (d.backing > dt || ahead > P.backRoom || Math.abs(cop.speed) < P.stuckSpeed) d.backing -= dt;
  out.handbrake = false;
  out.throttle = 0;
  out.brake = 1;
  // Away from where it was heading; the second time the other way, in case that side is what holds it.
  out.steer = Math.floor(d.tries) % 2 ? -steer : steer;
  if (d.backing <= 0) d.from = [cop.p[0], cop.p[1]];
}
