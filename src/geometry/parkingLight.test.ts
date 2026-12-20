/**
 * The light under the parking decks (Kamote Mode, K4), on the real map's decks: the lamps'
 * pools, daylight where it comes in, the shade of the parked cars and the columns.
 */
import { describe, expect, it } from 'vitest';
import bgcRaw from '../../public/data/bgc.json?raw';
import type { MapData, Point } from '../map/types';
import { DECK, deckAt, parkingDecks } from './parkingDecks';
import { DECK_LIGHT, deckLightMap, deckLightSize, lightAt } from './parkingLight';

const decks = parkingDecks(JSON.parse(bgcRaw) as MapData);
const deck = decks[1];
const map = deckLightMap(deck)!;

describe('parking deck light', () => {
  it('has a row of texels for each covered floor, and a byte a channel', () => {
    for (const d of decks) {
      const size = deckLightSize(d);
      expect(size.floors).toBe(d.top);
      const m = deckLightMap(d)!;
      expect(m.data.length).toBe(size.width * size.rowHeight * size.floors * 4);
      expect(m.width).toBeGreaterThanOrEqual(2 * d.frame.hu * DECK_LIGHT.perM);
    }
  });

  it('fills a buffer it is given, the same as it makes', () => {
    const size = deckLightSize(deck);
    const out = new Uint8Array(size.width * size.rowHeight * size.floors * 4);
    deckLightMap(deck, out);
    expect(out).toEqual(map.data);
  });

  it('lights the aisle a little more than the back of the stalls beside it, with no bright spot under each lamp', () => {
    for (let k = 0; k < deck.top; k++) {
      const lamp = deck.lamps.find((l) => l.k === k && Math.hypot(l.p[0] - deck.frame.o[0], l.p[1] - deck.frame.o[1]) > 40)!;
      const back: Point = [lamp.p[0] + deck.frame.V[0] * (DECK.period / 2), lamp.p[1] + deck.frame.V[1] * (DECK.period / 2)];
      expect(lightAt(map, deck, lamp.p, k)).toBeGreaterThan(lightAt(map, deck, back, k) + 0.05);
      // Halfway to the next lamp along the aisle it's all but as bright.
      const next: Point = [lamp.p[0] + deck.frame.U[0] * (DECK.lampEvery / 2), lamp.p[1] + deck.frame.U[1] * (DECK.lampEvery / 2)];
      const bare = deckLightMap({ ...deck, cars: [], columns: [] })!;
      expect(Math.abs(lightAt(bare, deck, next, k) - lightAt(bare, deck, lamp.p, k))).toBeLessThan(0.1);
    }
  });

  it('lets daylight in over the parapets on the decks, and keeps the middle of the ground floor dimmer', () => {
    const e = deck.walls.reduce((a, b) => (b.len > a.len ? b : a));
    const edge: Point = [(e.a[0] + e.b[0]) / 2 + e.n[0] * 1.5, (e.a[1] + e.b[1]) / 2 + e.n[1] * 1.5];
    expect(lightAt(map, deck, edge, 1)).toBeGreaterThan(lightAt(map, deck, edge, 0));
  });

  it('brightens the ground floor at the entrances', () => {
    for (const door of deck.doors) {
      const inside: Point = [door.p[0] + door.n[0] * 2, door.p[1] + door.n[1] * 2];
      const far = deckAt(deck.frame, 0, 0);
      expect(lightAt(map, deck, inside, 0)).toBeGreaterThan(DECK_LIGHT.ambient + DECK_LIGHT.day.door * 0.5);
      expect(lightAt(map, deck, inside, 0)).toBeGreaterThan(lightAt(map, deck, far, 0) * 0.8);
    }
  });

  it('shades under a parked car', () => {
    const k = 0;
    const car = deck.cars.find((c) => c.y === deck.stalls.find((s) => s.k === k)!.y)!;
    const without = deckLightMap({ ...deck, cars: [] })!;
    expect(lightAt(map, deck, car.p, k)).toBeLessThan(lightAt(without, deck, car.p, k) * 0.6);
  });

  it('stays between the least and the most', () => {
    for (const daylight of [0, 1])
      for (const p of [deckAt(deck.frame, 0, 0), ...deck.cars.map((c) => c.p), ...deck.lamps.map((l) => l.p)]) {
        const lit = lightAt(map, deck, p, 0, daylight);
        expect(lit).toBeGreaterThanOrEqual(DECK_LIGHT.least);
        expect(lit).toBeLessThanOrEqual(DECK_LIGHT.most);
      }
  });

  it('keeps the daylight apart from the lamps, so it can go at night', () => {
    const door = deck.doors[0];
    const inside: Point = [door.p[0] + door.n[0] * 2, door.p[1] + door.n[1] * 2];
    expect(lightAt(map, deck, inside, 0, 0)).toBeLessThan(lightAt(map, deck, inside, 0) * 0.7);
    // Under a lamp in the middle of the ground floor it hardly matters.
    const lamp = deck.lamps.filter((l) => l.k === 0).sort((a, b) => Math.hypot(a.p[0] - deck.frame.o[0], a.p[1] - deck.frame.o[1]) - Math.hypot(b.p[0] - deck.frame.o[0], b.p[1] - deck.frame.o[1]))[0];
    expect(lightAt(map, deck, lamp.p, 0, 0)).toBeGreaterThan(lightAt(map, deck, lamp.p, 0) * 0.8);
  });
});
