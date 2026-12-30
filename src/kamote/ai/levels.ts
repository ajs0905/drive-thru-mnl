/**
 * How the cops fight at each alert level, one row a level: how long they only follow between
 * plays, how long they show what's coming, the breather after a hit, which plays they know
 * and how often each comes, and how hard the hits land. Higher levels are harder through
 * better plays and shorter breathers, not through faster cops (those go by the player's car,
 * pace.ts). kamote/ai/director.ts runs them. Pure numbers.
 */
import type { PlayName } from './director';

export interface LevelTactics {
  /** Following between plays (s), the warning before a strike (s), and the breather after a hit, from when the player is driving again (s). */
  calm: number;
  tell: number;
  breather: number;
  /** The plays, by how often each is picked against the others. */
  plays: Partial<Record<PlayName, number>>;
  /** Seconds between roadblocks (none: 0), and how many of them come with a line of cops closing in behind (a share). */
  roadblocks: number;
  hammer: number;
  /** Between plays: cops keeping ahead of the player, and ones at the rear corners, ready for a play. With the one right behind, that's all that come close: the rest hang back in support. */
  scouts: number;
  /** Cops keeping further ahead still, down the player's road, whatever play is on: always someone in front of them (left out: none). */
  van?: number;
  flankers: number;
  /** The ones at the sides keep up level with the player's doors, not back at the rear corners. */
  doors: boolean;
  /** The most cops in a box, how long a box or a rolling block is held (s), and the share of them that end in a full stop. */
  box: number;
  hold: [number, number];
  halt: number;
  /** A full stop comes once the player is slowed under this (m/s), the brake lights on for `stopTell` s first. */
  stopUnder?: number;
  stopTell?: number;
  /** The side a box leaves open is shut this long after it closes in (s); left out: it stays open, the way out. */
  shuts?: number;
  /** After a hit, the box starts this soon (s), with no more knocks for `spare` s after the hit; left out: the player is left alone for the breather. */
  boxIn?: number;
  spare: number;
  /** The brake check: how long it shows itself first (s), how many brake at once, and whether a box follows. */
  check: { warn: number; cops: number; box: boolean };
  /** The player under this speed (m/s) for this long (s): the ring closes round them. */
  slow: [number, number];
  /** They're out of the ring again only over this (m/s), and for this long (s); left out: `DIRECTOR.going` and `goingFor`. */
  off?: [number, number];
  /** Seconds between slingshots (a cop behind surging past on a straight); left out: none. */
  sling?: number;
  /** Seconds between tries of the rammer that wrecks the player's car (left out: the rammers come by the plays' odds). */
  rammer?: number;
  /** Between plays the cops at the doors lean on the player all the time. */
  leans?: boolean;
  /** Seconds between rolling blocks put on the road ahead, while the cops there go on with their own plays (left out: only when they can't make one). */
  walls?: number;
  /** Cops pushing into a stopped player at once. */
  pins: number;
}

export const LEVELS: LevelTactics[] = [
  { calm: 12, tell: 1.5, breather: 5, spare: 0, plays: { nudge: 1 }, roadblocks: 0, hammer: 0, scouts: 0, flankers: 0, doors: false, box: 0, hold: [0, 0], halt: 0, check: { warn: 1.5, cops: 1, box: false }, slow: [4.5, 0.7], pins: 0 },
  { calm: 9, tell: 1.2, breather: 4.5, spare: 0, plays: { nudge: 1, pit: 3, curb: 2, check: 2 }, roadblocks: 60, hammer: 0, scouts: 0, flankers: 1, doors: false, box: 0, hold: [0, 0], halt: 0, check: { warn: 1.2, cops: 1, box: false }, slow: [4.5, 0.7], pins: 1 },
  { calm: 4.5, tell: 0.9, breather: 3, boxIn: 1, spare: 5, plays: { pit: 3, curb: 2, check: 2.5, squeeze: 1, box: 6, rolling: 5, side: 2, headon: 2.5 }, roadblocks: 36, hammer: 0, scouts: 2, van: 1, flankers: 2, doors: true, box: 3, hold: [5, 8], halt: 0.65, stopUnder: 22, stopTell: 0.8, check: { warn: 0, cops: 1, box: false }, slow: [6, 0.4], sling: 10, pins: 1 },
  { calm: 1.4, tell: 0.45, breather: 2.5, boxIn: 0.5, spare: 4, plays: { pit: 3, curb: 1.5, check: 2, squeeze: 1, box: 6, rolling: 14, side: 1, pincer: 1.5, headon: 2.5 }, roadblocks: 18, hammer: 0.35, scouts: 2, van: 2, flankers: 2, doors: true, box: 4, shuts: 1.2, hold: [6, 10], halt: 0.8, stopUnder: 60, stopTell: 0.6, check: { warn: 0, cops: 1, box: true }, slow: [7.5, 0.3], off: [16, 0.8], sling: 5, leans: true, walls: 9, pins: 2 },
  { calm: 0.5, tell: 0.3, breather: 2.2, boxIn: 0, spare: 3, plays: { pit: 3, curb: 1.5, check: 2, squeeze: 1, box: 6, rolling: 14, side: 1, pincer: 1.5 }, roadblocks: 18, hammer: 0.4, scouts: 2, van: 2, flankers: 2, doors: true, box: 6, shuts: 0, hold: [8, 12], halt: 1, stopUnder: 60, stopTell: 0.45, check: { warn: 0, cops: 2, box: true }, slow: [9, 0.2], off: [22, 1], sling: 3, leans: true, walls: 6, pins: 3, rammer: 37 },
];

export const tacticsAt = (level: number): LevelTactics => LEVELS[Math.min(LEVELS.length, Math.max(1, level)) - 1];
