/**
 * Hiding in the parking decks' bays (Kamote Mode, K4), on the real map's decks: when the
 * bays are lit, when the player counts as hiding, and when a cop saw them go in.
 */
import { describe, expect, it } from 'vitest';
import bgcRaw from '../../public/data/bgc.json?raw';
import { deckAt, levelY, parkingDecks } from '../geometry/parkingDecks';
import type { MapData, Point } from '../map/types';
import { HIDE, Hideouts } from './hideouts';

const decks = parkingDecks(JSON.parse(bgcRaw) as MapData);
const DT = 1 / 60;
const deck = decks[1];
const bay = deck.bays[0];
/** Height of the car's base on the bay's deck, and on the ground. */
const up = levelY(bay.k);
const outside: Point = [deck.doors[0].p[0] - deck.doors[0].n[0] * 8, deck.doors[0].p[1] - deck.doors[0].n[1] * 8];
const doorway: Point = [deck.doors[0].p[0] + deck.doors[0].n[0] * 3, deck.doors[0].p[1] + deck.doors[0].n[1] * 3];

describe('hideouts', () => {
  it('lights every bay to start with', () => {
    const h = new Hideouts(decks);
    expect(decks.every((_, i) => h.lit(i))).toBe(true);
    expect(h.hiding).toBe(false);
  });

  it('hides a player stopped in a lit bay (either of its stalls), on its deck only, and not while moving', () => {
    const wide = new Hideouts(decks);
    for (const s of bay.stalls) {
      wide.step(s.p, up, 0, false, true, DT);
      expect(wide.hiding).toBe(true);
    }
    const h = new Hideouts(decks);
    expect(h.step(bay.p, up, 0.5, false, true, DT)).toBe(true);
    expect(h.hiding).toBe(true);
    h.step(bay.p, up, HIDE.speed + 1, false, true, DT);
    expect(h.hiding).toBe(false);
    // The same spot a deck down is just a stall.
    h.step(bay.p, levelY(bay.k - 1), 0, false, true, DT);
    expect(h.hiding).toBe(false);
    // The next stall over isn't the bay.
    h.step(deckAt(deck.frame, bay.u + bay.w / 2 + 2.5, bay.v), up, 0, false, true, DT);
    expect(h.hiding).toBe(false);
  });

  it("turns a building's bays off when a cop sees the player go in, for the rest of the chase", () => {
    const h = new Hideouts(decks);
    h.step(outside, 0, 10, true, true, DT);
    expect(h.inside).toBeNull();
    h.step(doorway, 0, 10, true, true, DT);
    expect(h.inside).toBe(1);
    expect(h.lit(1)).toBe(false);
    expect(h.lit(0)).toBe(true);
    // Off, so parking in the bay isn't hiding.
    h.step(bay.p, up, 0, false, true, DT);
    expect(h.hiding).toBe(false);
    // Back on once the chase is over.
    h.step(bay.p, up, 0, false, false, DT);
    expect(h.lit(1)).toBe(true);
    expect(h.hiding).toBe(true);
  });

  it('counts being seen just after going in as being seen going in, but not later', () => {
    const soon = new Hideouts(decks);
    soon.step(outside, 0, 10, false, true, DT);
    soon.step(doorway, 0, 10, false, true, DT);
    for (let t = 0; t < HIDE.enterGrace - 0.5; t += DT) soon.step(doorway, 0, 5, false, true, DT);
    soon.step(doorway, 0, 5, true, true, DT);
    expect(soon.lit(1)).toBe(false);

    const late = new Hideouts(decks);
    late.step(outside, 0, 10, false, true, DT);
    for (let t = 0; t < HIDE.enterGrace + 1; t += DT) late.step(doorway, 0, 5, false, true, DT);
    late.step(doorway, 0, 5, true, true, DT);
    expect(late.lit(1)).toBe(true);
  });

  it('never turns the bays off outside a chase', () => {
    const h = new Hideouts(decks);
    h.step(outside, 0, 10, true, false, DT);
    h.step(doorway, 0, 10, true, false, DT);
    expect(h.lit(1)).toBe(true);
  });
});
