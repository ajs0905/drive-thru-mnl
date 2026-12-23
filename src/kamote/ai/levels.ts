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
  flankers: number;
  /** The ones at the sides keep up level with the player's doors, not back at the rear corners. */
  doors: boolean;
  /** The most cops in a box, how long a box or a rolling block is held (s), and the share of them that end in a full stop. */
  box: number;
  hold: [number, number];
  halt: number;
  /** A box of three leaves the side with more road on it open (its cars are too heavy to shove out of the way). */
  open?: boolean;
  /** Seconds between tries of the rammer that wrecks the player's car (left out: the rammers come by the plays' odds). */
  rammer?: number;
  /** Cops pushing into a stopped player at once. */
  pins: number;
}

export const LEVELS: LevelTactics[] = [
  { calm: 12, tell: 1.5, breather: 5, plays: { nudge: 1 }, roadblocks: 0, hammer: 0, scouts: 0, flankers: 0, doors: false, box: 0, hold: [0, 0], halt: 0, pins: 0 },
  { calm: 9, tell: 1.2, breather: 4, plays: { nudge: 1, pit: 3, curb: 2, check: 2 }, roadblocks: 60, hammer: 0, scouts: 0, flankers: 1, doors: false, box: 0, hold: [0, 0], halt: 0, pins: 1 },
  { calm: 6, tell: 1, breather: 3, plays: { pit: 3, curb: 2, check: 1.5, squeeze: 1, box: 5, side: 2, headon: 2.5 }, roadblocks: 40, hammer: 0, scouts: 2, flankers: 2, doors: true, box: 3, hold: [4, 6], halt: 0.5, pins: 1 },
  { calm: 4, tell: 0.8, breather: 2.5, plays: { pit: 3, curb: 1.5, check: 1, squeeze: 1, box: 5, rolling: 5, side: 1, pincer: 1.5, headon: 2.5 }, roadblocks: 20, hammer: 0.35, scouts: 2, flankers: 2, doors: true, box: 6, hold: [5, 8], halt: 0.5, pins: 2 },
  { calm: 3.5, tell: 0.7, breather: 2.2, plays: { pit: 3, curb: 1.5, check: 1, squeeze: 1, box: 5, rolling: 5, side: 1, pincer: 1.5 }, roadblocks: 22, hammer: 0.4, scouts: 2, flankers: 2, doors: true, box: 3, open: true, hold: [5, 8], halt: 0.5, pins: 2, rammer: 37 },
];

export const tacticsAt = (level: number): LevelTactics => LEVELS[Math.min(LEVELS.length, Math.max(1, level)) - 1];
