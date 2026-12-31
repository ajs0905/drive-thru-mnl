/**
 * A Kamote Mode chase, as state: whether a cop sees the player, the alert level, the
 * BUSTED, EVADE and COOLDOWN bars, and how it ends. Pure: the game session steps it each
 * frame with what the drive reports (does a chasing cop see the player, how close is the
 * nearest one, where the player is and how fast it goes), and adds the violations a cop
 * saw.
 *
 * - **Heat and alert levels**: violations a cop sees add their points (kamote/violations.ts
 *   `VIOLATIONS`; the same kind again within `HEAT.repeat` s adds nothing more), and so
 *   does time in sight (a point every `HEAT.seenEvery` s). `HEAT.toLevel` points take the
 *   chase up a level, more for each, to 4; a level never goes back down in a chase. The
 *   HUD's bars show it: the bars of the levels reached full, and the next one filling
 *   with the heat toward it.
 * - **The manhunt**: level 5 isn't reached by heat. At level 4, once the chase has gone on for
 *   `MANHUNT.after` s and `MANHUNT.disabled` cop cars have been disabled in it, every unit
 *   there is comes: the last bar fills with how far along both are.
 * - **Busted**: the bar fills while the player is slow (under `bustKmh`) with a chasing
 *   cop close (`bustNear`, center to center): full after `bustTime` s stopped with one
 *   cop there, slower while still rolling, sooner with more cops (`perCop`, up to
 *   `mostCops`). Otherwise it drains: slowly while
 *   still slow-ish (a car pinned against a cop jitters, and a jitter shouldn't wipe it),
 *   faster once the player gets going again (over `freeKmh`). A reset doesn't clear it.
 *   The fine goes by the alert level (`FINES`).
 * - **Totaled** (`total`): level 5's rammer hit the player head on (kamote/takedowns.ts
 *   `TOTAL`, the drive decides): over there and then, at the same fine as busted.
 * - **Radio**: while a cop sees the player, every `RADIO.every` s it calls in where they
 *   are and which way they're going (`radio`). Cops that don't see the player go by the
 *   last call, not by where the player is this instant, so the rest close in a moment
 *   behind, the way people on radios would.
 * - **Getting away** takes two steps. Out of every cop's sight, the EVADE bar fills
 *   (`EVADE.time` s at the level, slower with a chasing cop near). Full, the cops have
 *   lost the player and search round where they last saw them (the search ring), and the
 *   COOLDOWN bar fills (`COOLDOWN.time` s, longer at higher levels; faster out of the
 *   ring; faster still parked in a parking deck's hiding bay, kamote/hideouts.ts). Seen
 *   again at either step, both empty and the chase is back on. COOLDOWN full: away, with
 *   the payout (`payoutFor`).
 */
import { hypot2 } from '../map/hypot';
import { HIDE } from './hideouts';
import { VIOLATIONS, type ViolationKind } from './violations';
import type { Point } from '../map/types';

export const CHASE = {
  /**
   * The BUSTED bar: under this speed (km/h), with a chasing cop this close (m, center to
   * center). Stopped with one cop there it's full in `bustTime` s; it fills slower the
   * faster the player still goes (none at `bustKmh`), so a car pulling away slowly has
   * time; each more cop that close adds `perCop` to the rate (up to `mostCops`). It drains
   * at `bustDrain` of the fill rate, or `freeDrain` over `freeKmh`, easing into
   * it (over about `bustEase` s).
   */
  bustKmh: 10,
  bustNear: 9,
  bustTime: 6,
  perCop: 0.15,
  mostCops: 3,
  bustDrain: 0.5,
  freeKmh: 20,
  freeDrain: 5,
  bustEase: 0.35,
  /** With `grip.cops` or more that close and the player under `grip.kmh`, from level `grip.from` on it hardly drains at all (this share of the fill rate, by alert level): rocking back and forth in a box doesn't wipe it. */
  grip: { cops: 2, kmh: 15, from: 4, drain: [0.5, 0.5, 0.5, 0.3, 0.2] },
  /** Boxed in, with this many sides shut (of four; a cop within `shutNear` m, or a wall), it fills this many times as fast, by alert level: with three cops there about 4.5 s at alert 4 and 3.5 s in the manhunt, time to react and drive out (it was 2.1 and 1.3 s). */
  boxedSides: 3,
  boxed: [1, 1, 1, 1.03, 1.32],
  /** And up to this speed (km/h), by alert level: crawling about inside a shut box is no way out at the top ones. */
  boxedKmh: [10, 10, 10, 14, 18],
  shutNear: 7.5,
  /** How far a cop sees (m). */
  sight: 140,
};

/**
 * Heat: points to go up from each level (1 to 2, 2 to 3, 3 to 4), seconds in a cop's sight
 * that add one point, and seconds before the same kind of violation adds points again (a
 * long run of speeding past a cop is one).
 */
export const HEAT = { toLevel: [30, 40, 50], seenEvery: 6, repeat: 15 };

/** The cops' radio: seconds between calls of where the player is while a cop sees them. */
export const RADIO = { every: 2.5 };

/** The highest alert level, and what it takes: at the level under it, the chase this long (s) and this many cop cars disabled in it. */
export const TOP_LEVEL = 5;
export const MANHUNT = { after: 20 * 60, disabled: 8 };

/** The EVADE bar: seconds out of sight to fill it at each alert level; slower by `slow` with a chasing cop within `near` m. */
export const EVADE = { time: [5, 6, 7, 8, 9], near: 100, slow: 0.35 };

/** The COOLDOWN bar: seconds to fill it at each alert level while the cops search; faster by `outside` out of the search ring (`ring` m round where they last saw the player). */
export const COOLDOWN = { time: [20, 30, 40, 55, 70], ring: 150, outside: 1.5 };

/** Fines (PHP) by the chase's alert level. */
export const FINES = [500, 1200, 2500, 4500, 25000];

/** A getaway's payout (PHP): per minute of the chase, for the alert level reached (by level), per violation a cop saw, per cop car disabled. Tuned in K6. */
export const PAYOUT = { perMinute: 60, level: [0, 150, 400, 800, 15000], perViolation: 15, perDisabled: 120 };

export type ChasePhase = 'chasing' | 'busted' | 'totaled' | 'escaped';

/** Where the player is: map position, heading (rad), forward speed (m/s), height of the road (m). */
export interface PlayerSpot {
  p: Point;
  heading: number;
  speed: number;
  z: number;
  /** The camera is turned to look back. */
  looksBack?: boolean;
}

export interface ChaseState {
  phase: ChasePhase;
  /** Seconds since the chase began. */
  time: number;
  /** A cop sees the player now; seconds out of sight; how many times the player got out of sight. */
  seen: boolean;
  unseen: number;
  breaks: number;
  /** The BUSTED, EVADE and COOLDOWN bars, 0..1; `cooling`: EVADE filled, the cops are searching. */
  bust: number;
  /** How fast the BUSTED bar is moving (a share a second; it eases into draining). */
  busting: number;
  evade: number;
  cooldown: number;
  cooling: boolean;
  /** Heat points, and the alert level they make (1 to `TOP_LEVEL`). */
  heat: number;
  level: number;
  /** The violations cops saw, by kind, and when each kind last added heat (chase time, s). */
  seenViolations: Partial<Record<ViolationKind, number>>;
  heatAt: Partial<Record<ViolationKind, number>>;
  /** Where a cop last saw the player (the search ring's middle), if known. */
  lastSeen: PlayerSpot | null;
  /** The last radio call of where the player was, and when (chase time, s). */
  radio: PlayerSpot | null;
  radioAt: number;
  /** Cop cars disabled in the chase (flipped over or wrecked): each pays `PAYOUT.perDisabled` on a getaway. */
  disabled: number;
}

/** What the drive reports each frame. */
export interface ChaseInput {
  /** A chasing cop sees the player. */
  seen: boolean;
  /** Center to center distance to the nearest chasing cop (m); Infinity with none. */
  copDistance: number;
  /** Chasing cops within `CHASE.bustNear` (at least 1 when `copDistance` is that close). */
  copsNear?: number;
  /** Sides of the player that are shut (`sidesShut`). */
  shut?: number;
  /** The player's speed (m/s, either way). */
  speed: number;
  /** Where the player is (for where they were last seen, and the search ring). */
  player?: PlayerSpot;
  /** Parked in a lit hiding bay (kamote/hideouts.ts): COOLDOWN fills `HIDE.cooldown` times as fast. */
  hiding?: boolean;
}

export type ChaseEvent = 'seen' | 'lost' | 'cooling' | 'busted' | 'totaled' | 'escaped' | 'level';

/** Heat points at which each level starts (level 1 at 0). */
const STARTS = HEAT.toLevel.reduce((acc, n) => [...acc, acc[acc.length - 1] + n], [0]);

/** The alert level `heat` points make (heat alone never makes a manhunt). */
export function levelFor(heat: number): number {
  let level = 1;
  while (level < STARTS.length && heat >= STARTS[level]) level++;
  return level;
}

/** How far along a manhunt is (0..1): half of it the chase's time, half the cop cars disabled. */
export function manhuntFill(s: Pick<ChaseState, 'time' | 'disabled'>): number {
  return (Math.min(1, s.time / MANHUNT.after) + Math.min(1, s.disabled / MANHUNT.disabled)) / 2;
}

/** How full the next level's bar is (0..1): the heat toward it, or at the level under the top, how far along the manhunt is. */
export function heatFill(s: Pick<ChaseState, 'heat' | 'level' | 'time' | 'disabled'>): number {
  if (s.level >= STARTS.length) return s.level >= TOP_LEVEL ? 1 : manhuntFill(s);
  return Math.min(1, Math.max(0, (s.heat - STARTS[s.level - 1]) / HEAT.toLevel[s.level - 1]));
}

/** The level a chase is at now: its heat's, or the manhunt. Never back down. */
function levelOf(s: ChaseState): number {
  const level = Math.max(s.level, levelFor(s.heat));
  return level === TOP_LEVEL - 1 && manhuntFill(s) >= 1 ? TOP_LEVEL : level;
}

/** A new chase, in sight, from where the player is, with any violations that started it. */
export function newChase(player: PlayerSpot | null = null, started: ViolationKind[] = []): ChaseState {
  let s: ChaseState = { phase: 'chasing', time: 0, seen: true, unseen: 0, breaks: 0, bust: 0, busting: 0, evade: 0, cooldown: 0, cooling: false, heat: 0, level: 1, seenViolations: {}, heatAt: {}, lastSeen: player, radio: player, radioAt: 0, disabled: 0 };
  for (const v of started) s = addViolation(s, v).state;
  return s;
}

/** A chase taken up to an alert level, for testing (`?chase=5`). */
export function atLevel(s: ChaseState, level: number): ChaseState {
  const to = Math.min(TOP_LEVEL, Math.max(1, Math.round(level)));
  return { ...s, level: to, heat: STARTS[Math.min(STARTS.length, to) - 1] };
}

/** A violation a cop saw: counted, and its points added to the heat (once per `HEAT.repeat` s for each kind; maybe a level up). */
export function addViolation(s: ChaseState, kind: ViolationKind): { state: ChaseState; events: ChaseEvent[] } {
  if (s.phase !== 'chasing') return { state: s, events: [] };
  const seenViolations = { ...s.seenViolations, [kind]: (s.seenViolations[kind] ?? 0) + 1 };
  const last = s.heatAt[kind];
  if (last !== undefined && s.time - last < HEAT.repeat) return { state: { ...s, seenViolations }, events: [] };
  const heat = s.heat + VIOLATIONS[kind].points;
  const level = Math.max(s.level, levelFor(heat));
  const state = { ...s, heat, level, seenViolations, heatAt: { ...s.heatAt, [kind]: s.time } };
  return { state, events: level > s.level ? ['level'] : [] };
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
  if (input.seen) {
    if (input.player) {
      next.lastSeen = { ...input.player, p: [input.player.p[0], input.player.p[1]] };
      // A call on the radio: right away after being out of sight, then every so often.
      if (!s.seen || next.time - s.radioAt >= RADIO.every) [next.radio, next.radioAt] = [next.lastSeen, next.time];
    }
    next.heat = s.heat + dt / HEAT.seenEvery;
    next.level = levelOf(next);
    if (next.level > s.level) events.push('level');
    next.evade = 0;
    next.cooldown = 0;
    next.cooling = false;
  } else if (!s.cooling) {
    // Losing them: EVADE, then the search.
    const rate = (1 / EVADE.time[next.level - 1]) * (input.copDistance < EVADE.near ? EVADE.slow : 1);
    next.evade = Math.min(1, s.evade + rate * dt);
    if (next.evade >= 1) {
      next.cooling = true;
      events.push('cooling');
    }
  } else {
    let rate = 1 / COOLDOWN.time[next.level - 1];
    const at = input.player?.p;
    const ring = next.lastSeen?.p;
    if (at && ring && hypot2(at[0] - ring[0], at[1] - ring[1]) > COOLDOWN.ring) rate *= COOLDOWN.outside;
    if (input.hiding) rate *= HIDE.cooldown;
    next.cooldown = Math.min(1, s.cooldown + rate * dt);
  }
  const kmh = Math.abs(input.speed) * 3.6;
  const near = input.copDistance < CHASE.bustNear ? Math.max(1, Math.min(CHASE.mostCops, input.copsNear ?? 1)) : 0;
  const rate = 1 / CHASE.bustTime;
  const shut = (input.shut ?? 0) >= CHASE.boxedSides;
  const boxed = shut ? CHASE.boxed[next.level - 1] : 1;
  const under = shut ? CHASE.boxedKmh[next.level - 1] : CHASE.bustKmh;
  const want = near && kmh < under ? rate * (1 - kmh / under) * (1 + CHASE.perCop * (near - 1)) * boxed : -rate * (near >= CHASE.grip.cops && kmh < CHASE.grip.kmh && next.level >= CHASE.grip.from ? CHASE.grip.drain[next.level - 1] : kmh > CHASE.freeKmh ? CHASE.freeDrain : CHASE.bustDrain);
  // Filling at once; draining, it stops where it is and sinks from there, quicker and quicker.
  const was = Math.min(0, s.busting);
  next.busting = want >= 0 ? want : was + (want - was) * Math.min(1, dt / CHASE.bustEase);
  next.bust = Math.min(1, Math.max(0, s.bust + next.busting * dt));
  if (next.bust <= 0) next.busting = 0;
  if (next.bust >= 1) {
    next.phase = 'busted';
    events.push('busted');
  } else if (next.cooldown >= 1) {
    next.phase = 'escaped';
    events.push('escaped');
  }
  return { state: next, events };
}

/** The player's car is wrecked by level 5's rammer: the chase is over. */
export function total(s: ChaseState): { state: ChaseState; events: ChaseEvent[] } {
  return s.phase === 'chasing' ? { state: { ...s, phase: 'totaled' }, events: ['totaled'] } : { state: s, events: [] };
}

/** How many of the player's four sides are shut: ahead, behind, left and right, each by a cop within `CHASE.shutNear` m there, or (the sides) a wall. */
export function sidesShut(player: { p: Point; heading: number }, cops: readonly Point[], walls: readonly [boolean, boolean] = [false, false]): number {
  const [c, s] = [Math.cos(player.heading), Math.sin(player.heading)];
  const shut = [false, false, walls[0], walls[1]];
  for (const p of cops) {
    const [dx, dy] = [p[0] - player.p[0], p[1] - player.p[1]];
    if (hypot2(dx, dy) > CHASE.shutNear) continue;
    const [along, left] = [dx * c + dy * s, -dx * s + dy * c];
    // Off a corner, it's at the end it's further out by.
    if (Math.abs(along) > 3) shut[along > 0 ? 0 : 1] = true;
    else shut[left > 0 ? 2 : 3] = true;
  }
  return shut.filter(Boolean).length;
}

/** Did the chase end with the player caught (busted, or totaled)? */
export function caught(s: Pick<ChaseState, 'phase'>): boolean {
  return s.phase === 'busted' || s.phase === 'totaled';
}

/** The fine for a chase that ended at this alert level (PHP). */
export function fineFor(level: number): number {
  return FINES[Math.min(FINES.length, Math.max(1, level)) - 1];
}

/** How many violations cops saw in a chase. */
export function violationCount(s: Pick<ChaseState, 'seenViolations'>): number {
  return Object.values(s.seenViolations).reduce((a, b) => a + (b ?? 0), 0);
}

/** A cop car disabled in a chase still on: counted. */
export function addDisabled(s: ChaseState): ChaseState {
  return s.phase === 'chasing' ? { ...s, disabled: s.disabled + 1 } : s;
}

/** A getaway's payout: what each part paid (time, level, violations, disabled cop cars) and the total (PHP). */
export function payoutFor(s: Pick<ChaseState, 'time' | 'level' | 'seenViolations'> & { disabled?: number }): { time: number; level: number; violations: number; disabled: number; total: number } {
  const time = Math.round((s.time / 60) * PAYOUT.perMinute);
  const level = PAYOUT.level[Math.min(PAYOUT.level.length, Math.max(1, s.level)) - 1];
  const violations = violationCount(s) * PAYOUT.perViolation;
  const disabled = (s.disabled ?? 0) * PAYOUT.perDisabled;
  return { time, level, violations, disabled, total: time + level + violations + disabled };
}
