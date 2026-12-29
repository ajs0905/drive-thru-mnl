/**
 * A cop's strikes on the player (kamote/tactics.ts says how hard they land): where it has to
 * be for each, and starting and ending one. Which one it may make, and when, is the
 * director's (kamote/ai/director.ts, `Part.move`); it starts once the cop is placed for it,
 * once a play. A shunt from right behind, a PIT at the rear corner, a side swipe (the SUVs:
 * a ram) from beside a door, a pin on a player stopped or crawling, and an intercept, coming
 * across the player's way or head on (a cop charging in). The drive lands the hits
 * (scene/copBody.ts).
 */
import type { Moving } from '../pursuit';
import type { Ahead } from './director';
import type { Driver } from './driver';
import type { Trail } from './trail';

export type MoveName = 'shunt' | 'pit' | 'swipe' | 'ram' | 'pin' | 'intercept';

/**
 * Where a cop must be for each move, in the player's frame (`along`: m ahead of the
 * player's middle, `side`: m to its side), the speeds (m/s) it takes, how long the move
 * lasts at most (`for`, s) and how much faster than the player it drives into it (`push`,
 * m/s). Going the player's way (`same`: the cosine of the angle between their headings) for
 * all but an intercept: across their way or head on, up to `reach` m ahead. A pin: the
 * player under `speed` m/s, within `near` m, and `rest` s between two.
 * A PIT: until the cop's middle is `beside` m (its nose past the player's rear bumper) it
 * pulls up `clear` m to the side, aiming `reach` m ahead; then it steers into the `corner`.
 */
export const PURSUIT_MOVES = {
  same: 0.8,
  /** Half the length (m) of the car the PIT's and the shunt's spots were set on: a longer one's rear end is that much further back. */
  half: 2.13,
  shunt: { along: [-14, -3] as [number, number], side: [0, 2] as [number, number], speed: 8, for: 1.6, push: 4 },
  pit: { along: [-9.5, -1] as [number, number], side: [0.3, 5] as [number, number], speed: 8, for: 3.6, push: 2.5, corner: 0.35, beside: -3.8, clear: 2.2, reach: 6 },
  swipe: { along: [-4.5, 4] as [number, number], side: [1.2, 6.5] as [number, number], speed: 6, for: 1.3, push: 1.5 },
  ram: { along: [-4.5, 4] as [number, number], side: [1.2, 6.5] as [number, number], speed: 6, for: 1.4, push: 3 },
  pin: { speed: 3, near: 12, for: 1.2, push: 3, rest: 1.5 },
  /** `fix`: this long (s) before it gets there it has picked its line and can't correct (the player's way out). */
  intercept: { across: 0.5, along: [4, 130] as [number, number], speed: 4, for: 6, lead: 1.5, fix: 0.9 },
  /** Cutting the player off, from level `from`: a cop over `far` m away heads for where they'll be in its distance over `closing` m/s (between the `lead` times, s), at `pace` m/s or more, if it can get there at most `late` s after them, averaging `share` of its top speed. */
  cutoff: { far: 70, lead: [3, 8] as [number, number], closing: 25, pace: 8, from: 2, late: 1.5, share: 0.6 },
};

/**
 * What a cop may do now: its alert level, whether it's an SUV, the move the director has
 * given it (null: none), what it does ahead of the player, whether it's charging in (an
 * ambusher, a cop out of a side street: an intercept, even from a standstill), how many
 * cops are in front of it in the queue behind, and whether it's only following (`calm`: it
 * keeps its distance).
 */
export interface Tactic {
  level: number;
  suv: boolean;
  move: MoveName | null;
  ahead?: Ahead;
  charge?: boolean;
  /** How much of its pace is catching up (kamote/ai/pace.ts `catchUp`): the more, the faster it takes the bends. */
  more?: number;
  place?: number;
  calm?: boolean;
  /** The line the player drove (while a cop sees them), and the road's room to the player's left and right (m): the cops behind follow the one, spread over the other. */
  trail?: Trail | null;
  /** One of a rolling block (director.ts `Part.wall`). */
  wall?: boolean;
  /** In the ring round a stopped player (ring.ts), and the walls by them (left, right). */
  ring?: 'lean' | 'press' | 'hold';
  walls?: readonly boolean[];
  /** Behind another cop on the same side: up against it, no backing out to try again. */
  pile?: boolean;
  /** The way the player's car points, for the ring (rad). */
  facing?: number;
  /** How fast they're really getting away that way (m/s; director.ts `drift`). */
  drift?: number;
  room?: [number, number];
}

/**
 * The cops with nothing to do yet hang back in support: rows of two behind the lead, each
 * row `each` m further back plus `perSpeed` s of the player's speed, the second of a row
 * `stagger` of that behind the first, at most `most` m; `lane` m to each side as far as the
 * road goes. The first row is `first` m back as well: the player's own gap is the lead's. With under `two` m between the lanes, one behind the other.
 */
export const QUEUE = { each: 9.5, perSpeed: 0.18, stagger: 0.45, most: 90, lane: 2.3, two: 3.2, first: 9 };
export function queueBack(place: number, speed = 0, room: [number, number] = [QUEUE.lane, QUEUE.lane]): number {
  if (place <= 0) return 0;
  const row = QUEUE.each + QUEUE.perSpeed * Math.max(0, speed);
  const abreast = queueLane(1, room) - queueLane(2, room) >= QUEUE.two;
  return Math.min(QUEUE.most, QUEUE.first + (abreast ? Math.ceil(place / 2) * row + (place % 2 ? 0 : row * QUEUE.stagger) : place * row * 0.85));
}

/** And how far to the left of the player's line (m). */
export function queueLane(place: number, room: [number, number] = [QUEUE.lane, QUEUE.lane]): number {
  if (place <= 0) return 0;
  return place % 2 ? Math.min(QUEUE.lane, Math.max(0, room[0])) : -Math.min(QUEUE.lane, Math.max(0, room[1]));
}

/** Following with nothing on: this far behind (m, plus seconds of the player's speed). */
export const CALM = { gap: 9.5, perSpeed: 0.25 };

/** No moves, the usual gap (what tests of the plain driving use). */
export const NO_TACTIC: Tactic = { level: 1, suv: false, move: null };

export function tacticFor(level: number, suv: boolean, move: MoveName | null = null): Tactic {
  return { level, suv, move };
}

/** A move is over: it hit, or ran out of time. That was it for this play (a pin comes again after a rest). */
export function endMove(d: Driver) {
  if (!d.move) return;
  if (d.move === 'pin') d.moveRest = PURSUIT_MOVES.pin.rest;
  else d.spent = true;
  d.move = null;
  d.line = null;
}

/** Starts the move the cop has been given, if it's placed for it (see `PURSUIT_MOVES`). */
export function startMove(d: Driver, cop: Moving, player: Moving, tactic: Tactic, dist: number) {
  const M = PURSUIT_MOVES;
  const move = tactic.charge ? 'intercept' : tactic.move;
  if (!move) return;
  const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
  const [dx, dy] = [cop.p[0] - player.p[0], cop.p[1] - player.p[1]];
  const along = dx * fx + dy * fy;
  const side = -dx * fy + dy * fx;
  const same = Math.cos(cop.heading - player.heading);
  const within = (v: number, [lo, hi]: [number, number]) => v >= lo && v <= hi;
  if (move === 'pin') {
    if (Math.abs(player.speed) >= M.pin.speed || dist >= M.pin.near) return;
  } else if (move === 'intercept') {
    if (same >= M.intercept.across || player.speed <= M.intercept.speed || !within(along, M.intercept.along) || (cop.speed <= M.intercept.speed && !tactic.charge)) return;
  } else {
    const m = M[move];
    if (same <= M.same || player.speed <= m.speed || !within(along, m.along) || !within(Math.abs(side), m.side)) return;
  }
  d.move = move;
  d.moveSide = Math.sign(side) || 1;
  d.moveFor = M[move].for;
}
