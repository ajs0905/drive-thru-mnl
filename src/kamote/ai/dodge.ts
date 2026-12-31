/**
 * Getting round what's in the way (traffic, parked cars, props, wrecks, roadblock pieces): the
 * cop knows where each is and how it moves, so it looks `DODGE.look` s down its way and tries
 * a few ways past, each a clean change of lane as quick as its tires allow (`hold`), from how
 * it's moving over already: straight on, and shifted over to either side by up to a lane and
 * a half, at its speed or braking (`slow`), and once past the first thing over again (`then`).
 * The one that hits nothing, or what it hits the latest, and that turns it aside the least,
 * wins; it stays with a side for a moment (`keep`), and steers as hard as that way needs
 * (`turn`). No way past: it brakes for what's in front of it, and noses past it slowly. It
 * can't dodge what it sees too late: a lane change takes the time it takes.
 *
 * It measures from the road, not from its own nose, while it's going along one (within `along`
 * of its way): in the middle of a lane change its nose points off the road.
 * Pure.
 */
import { hypot2 } from '../../map/hypot';
import type { Point } from '../../map/types';
import type { Moving } from '../pursuit';

/** Something in the way: where, which way it points, how it moves (m/s, map) and its half length and half width (m); `cop`, another cop standing there, not to be pushed. */
export interface Obstacle {
  p: Point;
  heading: number;
  v: Point;
  half: [number, number];
  cop?: boolean;
}

export const DODGE = {
  /** It looks this far ahead (s, and at least `least` m, at most `most` m). */
  look: 3.5,
  least: 14,
  most: 105,
  /** An aim up to this far off its nose (rad) is only a line to one side; past it, the road bends. */
  bend: 0.35,
  /** The ways it tries: this far to a side (m). */
  shifts: [0.7, 1.4, 2.1, 2.9, 3.7, 4.6, 5.6],
  /** Pointing within this far of the road's way (rad), it's going along it. */
  along: 0.6,
  /** The sideways pull it plans a lane change with (m/s^2), and the quickest one (s). */
  hold: 16,
  quickest: 0.45,
  /** Braking on the way past (m/s^2), and what that costs. */
  slow: 8,
  slowing: 9,
  /** Traffic it's coming up on pulls over to its own right for the siren, by up to `over` m, all of it `overIn` s on (traffic/sim.ts `evadeMax`): a way through there costs this much more. */
  over: 1.3,
  overIn: 1.1,
  yields: 10,
  /** Hitting something later than this (s), it looks for a second change of lane from there. */
  then: 0.7,
  /** Room it leaves: to the sides, and nose to tail (m). */
  side: 0.5,
  turned: 0.4,
  ends: 0.6,
  /** What a way costs: hitting something (`hit`, and up to `soon` more the sooner), a wall in it, each m aside, and changing sides within `keep` s of picking one. */
  hit: 30,
  soon: 70,
  wall: 60,
  aside: 1.6,
  change: 14,
  keep: 0.8,
  /** Each m off the way over it had picked a moment ago, up to a limit: it doesn't change its mind over nothing. */
  steady: 4,
  steadyMost: 8,
  /** Braking for something it can't get round: the braking it plans with (m/s^2), and how far off it stops (m). */
  brake: 11,
  stop: 3.2,
  /** It goes by cars on its own side at most this much faster than they are (m/s), within this far of touching (m). */
  past: 30,
  near: 1,
  /** Never slower than this for it (m/s), unless it's another cop: it noses up and pushes past, turning as it goes, sooner than stand there. */
  creep: 4,
};

/** The way round picked: where to steer, how hard to turn for it (rad/s, + left), how fast at most (m/s), the side (+1 left), and how far off what's straight ahead is (m, nose to it). */
export interface Dodge {
  aim: Point;
  turn?: number;
  most: number;
  side: number;
  gap: number;
}

/** The time a change of lane `shift` m over takes (s), moving over at `drift` m/s already. */
export function laneTime(shift: number, drift = 0): number {
  const least = Math.max(DODGE.quickest, Math.sqrt((6 * Math.abs(shift)) / DODGE.hold));
  if (!drift) return least;
  // The hardest pull is at one end or the other (`over`).
  let t = DODGE.quickest;
  while (t < 2.5 && Math.max(Math.abs(6 * shift - 4 * drift * t), Math.abs(2 * drift * t - 6 * shift)) > DODGE.hold * t * t) t += 0.1;
  return t;
}
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** How far over it is `t` s into a change of lane of `shift` m in `T` s, moving over at `drift` m/s as it starts. */
function over(t: number, shift: number, T: number, drift: number): number {
  const u = t / T;
  return u >= 1 ? shift : drift * t * (1 - u) * (1 - u) + shift * u * u * (3 - 2 * u);
}

/** How fast it moves over then (m/s). */
function sideways(t: number, shift: number, T: number, drift: number): number {
  const u = t / T;
  return u >= 1 ? 0 : drift * (1 - u) * (1 - 3 * u) + (6 * shift * u * (1 - u)) / T;
}

/** Something in its way, as it sees it: along its way and to its left, how it moves (m/s), and how near their middles may come (m). */
interface Seen {
  a: number;
  l: number;
  va: number;
  vl: number;
  long: number;
  wide: number;
  /** The side it pulls over to for a siren (+1 left; 0: it stands, or isn't traffic). */
  over: number;
  cop?: boolean;
}

/** One change of lane, from `from` s on (there `at` m over). */
interface Shift {
  shift: number;
  time: number;
}

/** The road's way (rad), turned to the way a cop pointing `heading` goes along it; null when it's going across it. */
function roadWay(road: number | null, heading: number): number | null {
  if (road === null) return null;
  const off = wrap(road - heading);
  const turned = Math.abs(off) > Math.PI / 2 ? wrap(off + Math.PI) : off;
  return Math.abs(turned) < DODGE.along ? heading + turned : null;
}

/** The way the road goes by the nearest car on the move along it; null with none. */
function roadBy(things: readonly Obstacle[], p: Point, heading: number): number | null {
  let best: number | null = null;
  let near = Infinity;
  for (const o of things) {
    if (o.cop || hypot2(o.v[0], o.v[1]) < 3 || roadWay(o.heading, heading) === null) continue;
    const d = hypot2(o.p[0] - p[0], o.p[1] - p[1]);
    if (d < near) [best, near] = [o.heading, d];
  }
  return best;
}

/**
 * The way round `things` for a cop heading for `aim`, or null with nothing in its way. `half`
 * is its half length and half width; `was`, the side it picked last (0: none, or a while
 * ago); `wall`, whether a building or wall is in the straight way to a point;
 * `along`, which way the road there goes (rad, either way), where that's known; `last`, where it was steering for round something a moment ago.
 */
export function dodge(cop: Moving, half: readonly [number, number], aim: Point, things: readonly Obstacle[], was = 0, wall: (to: Point) => boolean = () => false, along: number | null = null, last: Point | null = null): Dodge | null {
  const D = DODGE;
  const speed = Math.max(3, cop.speed);
  if (!things.length || cop.speed < -0.5) return null;
  // Its way: on as it's pointing, turned with a bend once its aim is well off its nose; the aim is then a line over to one side of that (`line`).
  const toAim = Math.atan2(aim[1] - cop.p[1], aim[0] - cop.p[0]);
  const off = wrap(toAim - cop.heading);
  const road = Math.abs(off) < D.bend + 0.25 ? roadWay(along ?? roadBy(things, cop.p, cop.heading), cop.heading) : null;
  const way = road !== null && Math.abs(wrap(toAim - road)) < D.bend + 0.1 ? road : cop.heading + Math.sign(off) * Math.min(0.5, Math.max(0, Math.abs(off) - D.bend));
  const [ux, uy] = [Math.cos(way), Math.sin(way)];
  const drift = road !== null ? speed * Math.sin(cop.heading - way) : 0;
  const line = Math.max(-6, Math.min(6, -(aim[0] - cop.p[0]) * uy + (aim[1] - cop.p[1]) * ux));
  const there = Math.max(laneTime(line, drift), (hypot2(aim[0] - cop.p[0], aim[1] - cop.p[1]) / speed) * 1.3);
  const reach = Math.min(D.most, Math.max(D.least, speed * D.look));
  const time = reach / speed;
  // Everything as it sees it: ahead along its way, to its left, and moving.
  const seen = things.flatMap((o): Seen[] => {
    const [dx, dy] = [o.p[0] - cop.p[0], o.p[1] - cop.p[1]];
    const [a, l] = [dx * ux + dy * uy, -dx * uy + dy * ux];
    if (a < -(half[0] + o.half[0] + D.ends) || a > reach + 8 || Math.abs(l) > 16 + hypot2(o.v[0], o.v[1]) * time) return [];
    const t = o.heading - way;
    const [c, s] = [Math.abs(Math.cos(t)), Math.abs(Math.sin(t))];
    let long = o.half[0] * c + o.half[1] * s + half[0] + D.ends;
    let wide = o.half[0] * s + o.half[1] * c + half[1] + D.side;
    // Closer than it would like already, beside it or nose to tail: it's there, only getting nearer counts.
    if (Math.abs(a) < long && Math.abs(l) < wide) {
      if (Math.abs(l) > wide - 2 * D.side) wide = Math.abs(l) - 0.02;
      else long = Math.abs(a) - 0.02;
    }
    return [{ a, l, va: o.v[0] * ux + o.v[1] * uy, vl: -o.v[0] * uy + o.v[1] * ux, long, wide, over: !o.cop && hypot2(o.v[0], o.v[1]) > 2 && c > 0.7 ? -Math.sign(Math.cos(t)) : 0, cop: o.cop }];
  });
  if (!seen.length) return null;
  /** When that way hits something (s; Infinity: never), and what: over by `to`, `brake` m/s^2 of braking, then over again from `again.from` s on. */
  const hits = (to: Shift, brake = 0, again?: Shift & { from: number }) => {
    let first = Infinity;
    let what: Seen | null = null;
    let yields = false;
    const least = Math.min(speed, D.creep);
    const slowest = (speed - least) / Math.max(brake, 0.01);
    const gone = (t: number) => (brake ? (t < slowest ? speed * t - (brake * t * t) / 2 : speed * slowest - (brake * slowest * slowest) / 2 + least * (t - slowest)) : speed * t);
    const at = (t: number) => (again && t > again.from ? to.shift + over(t - again.from, again.shift - to.shift, again.time, 0) : over(t, to.shift, to.time, drift));
    // Turned across its way, a car is wider: its nose and tail stick out.
    const turned = (t: number) => half[0] * Math.min(0.5, Math.abs(again && t > again.from ? sideways(t - again.from, again.shift - to.shift, again.time, 0) : sideways(t, to.shift, to.time, drift)) / speed);
    for (const o of seen) {
      // Only while it's level with it.
      const closing = speed - o.va;
      if (closing < 0.3 && o.a > o.long) continue;
      const from = Math.max(0, (o.a - o.long) / Math.max(0.3, closing));
      const until = brake || closing < 0.3 ? time : Math.min(time, (o.a + o.long) / closing);
      for (let t = from; t <= until && t < first; t += 0.08) {
        const ahead = o.a + o.va * t - gone(t);
        if (brake && (ahead > o.long || ahead < -o.long)) continue;
        const beside = at(t) - o.l - o.vl * t;
        if (o.over && beside * o.over > 0 && Math.abs(beside) < o.wide + D.over * Math.min(1, t / D.overIn)) yields = true;
        if (Math.abs(beside) < o.wide + turned(t) * D.turned) {
          // Touching sides already: only what brings it nearer.
          if (t < 0.1 && o.a < o.long && Math.abs(beside) >= o.wide) continue;
          [first, what] = [t, o];
          break;
        }
      }
    }
    return { at: first, what, yields };
  };
  const on: Shift = { shift: line, time: there };
  const ahead = hits(on);
  if (ahead.at === Infinity && !ahead.yields) return null;
  const kept = last ? -(last[0] - cop.p[0]) * uy + (last[1] - cop.p[1]) * ux : 0;
  const cost = (at: number, shift: number) => (at === Infinity ? 0 : D.hit + D.soon * (1 - at / time)) + Math.abs(shift - line) * D.aside + (was && Math.sign(shift - line) === -was ? D.change : 0) + (last ? Math.min(D.steadyMost, Math.abs(shift - kept) * D.steady) : 0);
  const to = (along: number, l: number): Point => [cop.p[0] + ux * along - uy * l, cop.p[1] + uy * along + ux * l];
  const walled = (shift: number, T: number) => wall(to(Math.min(reach, speed * T + 6), shift + Math.sign(shift) * half[1]));
  let best = { ...on, at: ahead.at, what: ahead.what, cost: cost(ahead.at, line) + (ahead.yields ? D.yields : 0), brake: 0 };
  let round = false;
  const ways = [0, ...D.shifts.flatMap((s) => [s, -s])].map((shift): Shift => ({ shift, time: laneTime(shift, drift) }));
  const shut = new Map<number, boolean>();
  const open = (w: Shift) => {
    if (!shut.has(w.shift)) shut.set(w.shift, walled(w.shift, w.time));
    return !shut.get(w.shift);
  };
  const late: { w: Shift; at: number; c: number }[] = [];
  const look = (brake: number) => {
    for (const w of ways) {
      const h = hits(w, brake);
      let c = cost(h.at, w.shift) + (brake ? D.slowing : 0) + (h.yields ? D.yields : 0);
      if (!brake && h.at !== Infinity && h.at > D.then) late.push({ w, at: h.at, c: cost(Infinity, w.shift) });
      if (c < best.cost && !open(w)) c += D.wall;
      if (c < best.cost) [best, round] = [{ ...w, at: h.at, what: h.what, cost: c, brake }, true];
    }
  };
  look(0);
  // Nothing gets it all the way past: past the first of them, then over again before the next; or braking.
  if (best.at !== Infinity) {
    late.sort((a, b) => b.at - a.at);
    for (const { w, at, c } of late.slice(0, 5))
      for (const next of ways) {
        if (next.shift === w.shift || c + D.change / 2 >= best.cost) continue;
        const T = laneTime(next.shift - w.shift);
        const from = Math.max(w.time * 0.8, at - T);
        const h = hits(w, 0, { shift: next.shift, time: T, from });
        const k = cost(h.at, w.shift) + D.change / 2 + (h.yields ? D.yields : 0);
        if (k < best.cost && open(w) && open(next)) [best, round] = [{ ...w, at: h.at, what: h.what, cost: k, brake: 0 }, true];
      }
    if (best.at !== Infinity) look(D.slow);
  }
  // Only what may pull over in its way, and nothing better: on as it was.
  if (!ahead.what && !round) return null;
  const gap = ahead.what ? Math.max(0, ahead.what.a - ahead.what.long + D.ends) : Infinity;
  // Braking for what it still hits.
  const front = best.what ? Math.max(0, best.what.a - best.what.long + D.ends) : 0;
  let most = best.what ? Math.max(0, best.what.va) + Math.max(best.what.cop ? 0 : D.creep, Math.sqrt(2 * D.brake * Math.max(0, front - D.stop))) : Infinity;
  // By others going its way (or standing there), close: no faster than that, so it can still do something about one that moves.
  for (const o of seen) {
    if (o.a < 0 || o.va < -3 || o.va > speed - D.past) continue;
    const t = o.a / Math.max(1, speed - o.va);
    if (t < time && Math.abs(over(t, best.shift, best.time, drift) - o.l - o.vl * t) < o.wide + D.near) most = Math.min(most, o.va + Math.sqrt(D.past * D.past + 2 * D.slow * Math.max(0, o.a - o.long)));
  }
  if (best.brake) most = Math.min(most, Math.max(D.creep, cop.speed - 3));
  const T = best.time;
  // As hard as its way needs just now (averaged over the next moment).
  const soon = Math.min(0.12, T / 2);
  const turn = (6 * best.shift - 4 * drift * T) / (T * T) + ((6 * drift * T - 12 * best.shift) / (T * T * T)) * soon;
  return { aim: round ? to(Math.max(5, speed * T * 0.55), best.shift) : aim, turn: turn / speed, most, side: round ? Math.sign(best.shift - line) : 0, gap };
}
