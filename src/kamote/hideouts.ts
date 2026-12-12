/**
 * Hiding in the parking decks (Kamote Mode, K4). Pure: the game session steps it each
 * frame with where the player is and whether a chasing cop sees them.
 *
 * - **Bays** (two a building, geometry/parkingDecks.ts) glow green unless a cop saw the
 *   player drive into that building in this chase (seen at the way in, or within
 *   `HIDE.enterGrace` s after it): then its bays are off and the cops follow inside. They
 *   come back on once the chase is over.
 * - **Hiding**: stopped (under `HIDE.speed` m/s) in a lit bay, on its deck. While the bays
 *   show (a chase's COOLDOWN, or LAY LOW: game/session.ts `baysShown`), the car's lights go
 *   off, the COOLDOWN bar fills `HIDE.cooldown` times as fast and LAY LOW drains
 *   `HIDE.layLow` times as fast (kamote/chase.ts, kamote/layLow.ts). A cop that sees the
 *   player there still starts the chase again, the usual way.
 */
import type { Point } from '../map/types';
import { deckPlace, inStall, type ParkingDeck } from '../geometry/parkingDecks';

export const HIDE = {
  /** Under this speed (m/s, 5 km/h) in a bay counts as parked there. */
  speed: 5 / 3.6,
  /** How much faster COOLDOWN fills and LAY LOW drains while hiding. */
  cooldown: 3,
  layLow: 3,
  /** Seen this long (s) after driving in still counts as seen going in. */
  enterGrace: 2,
  /** How far past a bay's lines (m) still counts as in it. */
  margin: 0.4,
};

export class Hideouts {
  readonly decks: ParkingDeck[];
  /** Buildings (index into `decks`) a cop saw the player go into this chase: their bays are off. */
  readonly spotted = new Set<number>();
  /** The building the player is in, if any, and how long ago they drove in (s). */
  inside: number | null = null;
  private since = Infinity;
  /** Parked in a lit bay. */
  hiding = false;
  /** Bumped whenever the bays' lights or `hiding` change. */
  version = 0;

  constructor(decks: ParkingDeck[]) {
    this.decks = decks;
  }

  /** Are building `deck`'s bays lit? */
  lit(deck: number): boolean {
    return !this.spotted.has(deck);
  }

  /**
   * One frame: the player's map position, the height of their car's base (m) and speed
   * (m/s), whether a chasing cop sees them now, and whether a chase is on. True when
   * something shown changed.
   */
  step(p: Point, height: number, speed: number, seen: boolean, chasing: boolean, dt: number): boolean {
    let changed = false;
    if (!chasing && this.spotted.size) {
      this.spotted.clear();
      changed = true;
    }
    const at = deckPlace(this.decks, p, height);
    const now = at ? at.deck : null;
    this.since = now !== null && now === this.inside ? this.since + dt : 0;
    this.inside = now;
    if (now !== null && chasing && seen && this.since <= HIDE.enterGrace && !this.spotted.has(now)) {
      this.spotted.add(now);
      changed = true;
    }
    const deck = at && this.lit(at.deck) ? this.decks[at.deck] : null;
    const bay = deck?.bays.find((b) => b.k === at!.k && inStall(deck.frame, b, p, HIDE.margin));
    const hiding = bay !== undefined && Math.abs(speed) < HIDE.speed;
    if (hiding !== this.hiding) {
      this.hiding = hiding;
      changed = true;
    }
    if (changed) this.version++;
    return changed;
  }

  /** Back to the start (a new map, leaving the drive). */
  reset() {
    this.spotted.clear();
    this.inside = null;
    this.since = Infinity;
    this.hiding = false;
    this.version++;
  }
}
