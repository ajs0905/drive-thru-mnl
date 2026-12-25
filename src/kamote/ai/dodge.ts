/**
 * Getting round what's in the way (traffic, parked cars, props, wrecks, roadblock pieces): the
 * cop knows where each is and how it moves, so it looks `DODGE.look` s down its way and tries
 * a few ways past, each a clean change of lane as quick as its tires allow (`hold`): straight
 * on, and shifted over to either side by up to a lane and a half. The one that hits nothing,
 * or what it hits the latest, and that turns it aside the least, wins; it stays with a side
 * for a moment (`keep`). No way past: it brakes for what's in front of it, and
 * noses past it slowly. It can't dodge what
 * it sees too late: a lane change takes the time it takes. Pure.
 */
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
  look: 3,
  least: 14,
  most: 85,
  /** An aim up to this far off its nose (rad) is only a line to one side; past it, the road bends. */
  bend: 0.35,
  /** The ways it tries: this far to a side (m). */
  shifts: [1.1, 2.1, 3.1, 4.2, 5.4],
  /** The sideways pull it plans a lane change with (m/s^2), and the quickest one (s). */
  hold: 9,
  quickest: 0.45,
  /** Room it leaves: to the sides, and nose to tail (m). */
  side: 0.4,
  ends: 0.6,
  /** What a way costs: hitting something (`hit`, and up to `soon` more the sooner), a wall in it, each m aside, and changing sides within `keep` s of picking one. */
  hit: 30,
  soon: 70,
  wall: 60,
  aside: 1.6,
  change: 14,
  keep: 0.8,
  /** Braking for something it can't get round: the braking it plans with (m/s^2), and how far off it stops (m). */
  brake: 11,
  stop: 3.2,
  /** Never slower than this for it (m/s), unless it's another cop: it noses up and pushes past, turning as it goes, sooner than stand there. */
  creep: 4,
};

/** The way round picked: where to steer, how fast at most (m/s), the side (+1 left), and how far off what's straight ahead is (m, nose to it). */
export interface Dodge {
  aim: Point;
  most: number;
  side: number;
  gap: number;
}

/** The time a change of lane `shift` m over takes (s). */
export const laneTime = (shift: number) => Math.max(DODGE.quickest, Math.sqrt((6 * Math.abs(shift)) / DODGE.hold));
const smooth = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * The way round `things` for a cop heading for `aim`, or null with nothing in its way. `half`
 * is its half length and half width; `was`, the side it picked last (0: none, or a while
 * ago); `wall`, whether a building or wall is in the straight way to a point.
 */
export function dodge(cop: Moving, half: readonly [number, number], aim: Point, things: readonly Obstacle[], was = 0, wall: (to: Point) => boolean = () => false): Dodge | null {
  const D = DODGE;
  const speed = Math.max(3, cop.speed);
  if (!things.length || cop.speed < -0.5) return null;
  // Its way: on as it's pointing, turned with a bend once its aim is well off its nose; the aim is then a line over to one side of that (`line`).
  const off = wrap(Math.atan2(aim[1] - cop.p[1], aim[0] - cop.p[0]) - cop.heading);
  const way = cop.heading + Math.sign(off) * Math.min(0.5, Math.max(0, Math.abs(off) - D.bend));
  const [ux, uy] = [Math.cos(way), Math.sin(way)];
  const line = Math.max(-6, Math.min(6, -(aim[0] - cop.p[0]) * uy + (aim[1] - cop.p[1]) * ux));
  const there = Math.max(laneTime(line), (Math.hypot(aim[0] - cop.p[0], aim[1] - cop.p[1]) / speed) * 1.3);
  const reach = Math.min(D.most, Math.max(D.least, speed * D.look));
  const time = reach / speed;
  // Everything as it sees it: ahead along its way, to its left, and moving.
  const seen = things.flatMap((o) => {
    const [dx, dy] = [o.p[0] - cop.p[0], o.p[1] - cop.p[1]];
    const [a, l] = [dx * ux + dy * uy, -dx * uy + dy * ux];
    if (a < -(half[0] + o.half[0] + D.ends) || a > reach + 8 || Math.abs(l) > 16 + Math.hypot(o.v[0], o.v[1]) * time) return [];
    const t = o.heading - way;
    const [c, s] = [Math.abs(Math.cos(t)), Math.abs(Math.sin(t))];
    const long = o.half[0] * c + o.half[1] * s + half[0] + D.ends;
    let wide = o.half[0] * s + o.half[1] * c + half[1] + D.side;
    // Beside it already: closer than it would like, but there. Only getting nearer counts.
    if (a < long && Math.abs(l) > wide - 2 * D.side) wide = Math.min(wide, Math.abs(l) - 0.02);
    return [{ a, l, va: o.v[0] * ux + o.v[1] * uy, vl: -o.v[0] * uy + o.v[1] * ux, long, wide, cop: o.cop }];
  });
  if (!seen.length) return null;
  /** When that way hits something (s; Infinity: never), and what. */
  const hits = (shift: number, over = laneTime(shift)) => {
    let first = Infinity;
    let what: (typeof seen)[number] | null = null;
    for (const o of seen) {
      // Only while it's level with it.
      const closing = speed - o.va;
      if (closing < 0.3 && o.a > o.long) continue;
      const from = Math.max(0, (o.a - o.long) / Math.max(0.3, closing));
      const to = Math.min(time, closing < 0.3 ? time : (o.a + o.long) / closing);
      for (let t = from; t <= to && t < first; t += 0.08) {
        if (Math.abs(o.l + o.vl * t - shift * smooth(t / over)) < o.wide) {
          // Already touching sides: no way of driving clears it at once.
          if (t === 0 && shift !== 0 && o.a < o.long && Math.sign(shift) === -Math.sign(o.l)) continue;
          [first, what] = [t, o];
          break;
        }
      }
    }
    return { at: first, what };
  };
  const ahead = hits(line, there);
  if (ahead.at === Infinity) return null;
  const cost = (at: number, shift: number) => (at === Infinity ? 0 : D.hit + D.soon * (1 - at / time)) + Math.abs(shift - line) * D.aside + (was && Math.sign(shift - line) === -was ? D.change : 0);
  let best = { shift: line, at: ahead.at, what: ahead.what, cost: cost(ahead.at, line) };
  let round = false;
  const to = (along: number, l: number): Point => [cop.p[0] + ux * along - uy * l, cop.p[1] + uy * along + ux * l];
  for (const s of [0, ...D.shifts])
    for (const shift of s ? [s, -s] : [0]) {
      const h = hits(shift);
      let c = cost(h.at, shift);
      if (c < best.cost && wall(to(Math.min(reach, speed * laneTime(shift) + 6), shift + Math.sign(shift) * half[1]))) c += D.wall;
      if (c < best.cost) [best, round] = [{ shift, at: h.at, what: h.what, cost: c }, true];
    }
  const gap = Math.max(0, ahead.what!.a - ahead.what!.long + D.ends);
  const over = laneTime(best.shift);
  // Braking for what it still hits.
  const front = best.what ? Math.max(0, best.what.a - best.what.long + D.ends) : 0;
  const most = best.what ? Math.max(0, best.what.va) + Math.max(best.what.cop ? 0 : D.creep, Math.sqrt(2 * D.brake * Math.max(0, front - D.stop))) : Infinity;
  return { aim: round ? to(Math.max(5, speed * over * 0.55), best.shift) : aim, most, side: round ? Math.sign(best.shift - line) : 0, gap };
}
