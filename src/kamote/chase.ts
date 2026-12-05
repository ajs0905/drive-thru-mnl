/**
 * A Kamote Mode chase, as state: whether a cop sees the player, the BUSTED bar, and how
 * it ends. Pure: the game session steps it each frame with what the drive reports (is a
 * cop in sight, how close is the nearest one, how fast is the player going).
 *
 * - **Busted**: the bar fills while the player is nearly stopped (under `bustKmh`) with
 *   a cop close (`bustNear`, center to center: about 4.5 m bumper to bumper), full after
 *   `bustTime` s. Otherwise it drains slowly (a car pinned against a cop jitters, and a
 *   jitter shouldn't wipe it). A reset doesn't clear it.
 * - **Escaped**: for now (one cop), out of every cop's sight for `lostTime` s. The
 *   cooldown bar of the alert levels replaces this.
 * - **Seen**: flips with the cops' line of sight; the screen tint and the banner follow it.
 */

export const CHASE = {
  /** The BUSTED bar: under this speed (km/h), a cop this close (m, center to center), for this long (s); drains at `bustDrain` of the fill rate. */
  bustKmh: 5,
  bustNear: 9,
  bustTime: 6,
  bustDrain: 0.35,
  /** Seconds out of sight to get away (until the alert levels' cooldown bar). */
  lostTime: 12,
  /** How far a cop sees (m). */
  sight: 140,
};

export type ChasePhase = 'chasing' | 'busted' | 'escaped';

export interface ChaseState {
  phase: ChasePhase;
  /** Seconds since the chase began. */
  time: number;
  /** A cop sees the player now; seconds out of sight; how many times the player got out of sight. */
  seen: boolean;
  unseen: number;
  breaks: number;
  /** The BUSTED bar, 0..1. */
  bust: number;
}

/** What the drive reports each frame. */
export interface ChaseInput {
  seen: boolean;
  /** Center to center distance to the nearest cop (m); Infinity with none. */
  copDistance: number;
  /** The player's speed (m/s, either way). */
  speed: number;
}

export type ChaseEvent = 'seen' | 'lost' | 'busted' | 'escaped';

/** A new chase: the cop starts right there, in sight. */
export function newChase(): ChaseState {
  return { phase: 'chasing', time: 0, seen: true, unseen: 0, breaks: 0, bust: 0 };
}

/** One step of a chase; a finished chase stays as it is. */
export function stepChase(s: ChaseState, input: ChaseInput, dt: number): { state: ChaseState; events: ChaseEvent[] } {
  if (s.phase !== 'chasing') return { state: s, events: [] };
  const events: ChaseEvent[] = [];
  const next = { ...s, time: s.time + dt };
  if (input.seen !== s.seen) {
    events.push(input.seen ? 'seen' : 'lost');
    if (!input.seen) next.breaks++;
  }
  next.seen = input.seen;
  next.unseen = input.seen ? 0 : s.unseen + dt;
  const pinned = Math.abs(input.speed) * 3.6 < CHASE.bustKmh && input.copDistance < CHASE.bustNear;
  const rate = dt / CHASE.bustTime;
  next.bust = Math.min(1, Math.max(0, s.bust + (pinned ? rate : -rate * CHASE.bustDrain)));
  if (next.bust >= 1) {
    next.phase = 'busted';
    events.push('busted');
  } else if (next.unseen >= CHASE.lostTime) {
    next.phase = 'escaped';
    events.push('escaped');
  }
  return { state: next, events };
}
