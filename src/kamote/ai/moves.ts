/**
 * A cop's strikes on the player (K5, kamote/tactics.ts says how hard and how often): where
 * it has to be for each, and starting and ending one. Close in and in sight, a cop placed
 * for one may start a PIT (at the player's rear quarter), a rear shunt, a side ram or a side
 * swipe (alongside; the SUVs always ram, the others take turns), a pin (the player stopped
 * or crawling, close by), an intercept (coming across the player's way or head on) or back
 * into a player coming up behind it while it blocks. Whether it may start one at all is the
 * chase's move budget (`Tactic.moves`). The drive lands the hits (scene/copBody.ts).
 */
import type { Moving } from '../pursuit';
import { pitRest, ramRest, swipeRest, TACTICS } from '../tactics';
import type { Driver } from './driver';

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
  /** Cutting the player off, from level `from`: a cop over `far` m away heads for where they'll be in its distance over `closing` m/s (between the `lead` times, s), at `pace` m/s or more, if it can get there at most `late` s after them, averaging `share` of its top speed. */
  cutoff: { far: 70, lead: [3, 8] as [number, number], closing: 25, pace: 8, from: 2, late: 1.5, share: 0.6 },
};

/**
 * What the chase lets a cop do: its alert level, whether it's an SUV (they ram instead of
 * swiping, harder), and whether it may start a move now (the chase's move budget).
 * `squeeze`: a door squeeze is on (both doors swipe at once, whatever the budget);
 * `charge`: it's charging the player (an ambusher, a cop out of a side street): an
 * intercept even from a standstill.
 * `place`: following behind, how many cops are in front of it (0: it's the first; `queueBack`).
 */
export interface Tactic {
  level: number;
  suv: boolean;
  moves: boolean;
  squeeze?: boolean;
  charge?: boolean;
  place?: number;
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

/** A move is over: it hit (`hit`) or ran out of time. Then a rest before the next, by the move and the level. */
export function endMove(d: Driver, hit: boolean) {
  if (!d.move) return;
  const l = d.moveLevel;
  if (hit) d.struck = true;
  d.moveRest = d.move === 'pit' ? pitRest(l) : d.move === 'ram' ? (hit ? ramRest(l) : PURSUIT_MOVES.ram.miss) : d.move === 'swipe' ? swipeRest(l) : d.move === 'pin' || d.move === 'reverse' ? TACTICS.pin.rest : d.move === 'shunt' ? swipeRest(l) : TACTICS.intercept.rest;
  d.move = null;
}

/** Starts a move if the cop is placed for one (see `PURSUIT_MOVES`). */
export function startMove(d: Driver, cop: Moving, player: Moving, tactic: Tactic, dist: number, pinOnly = false) {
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
