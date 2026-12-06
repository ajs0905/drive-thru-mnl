/**
 * The parking decks' meshes and collision (Kamote Mode, K4), on the real map's decks: sound
 * triangles, a deck for the car to drive on at every floor, the ramps up, the hole each
 * ramp comes up through, and the solid parts the physics gets.
 */
import { describe, expect, it } from 'vitest';
import bgcRaw from '../../public/data/bgc.json?raw';
import type { MapData } from '../map/types';
import { buildCollision } from './collision';
import { DECK, deckAt, levelY, parkingDecks } from './parkingDecks';
import { DECK_ATLAS, DECK_TEXTURED, deckMesh, type TriList } from './parkingMesh';

const map = JSON.parse(bgcRaw) as MapData;
const decks = parkingDecks(map);
const meshes = decks.map((d) => deckMesh(d));

/** The highest surface a ray straight down from `height` at map point `p` meets in a triangle list, or -Infinity. */
function surfaceBelow(t: TriList, p: [number, number], height: number): number {
  const [x, z] = [p[0], -p[1]];
  let best = -Infinity;
  for (let i = 0; i < t.indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => t.vertices.slice(t.indices[i + k] * 3, t.indices[i + k] * 3 + 3));
    const den = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
    if (Math.abs(den) < 1e-9) continue;
    const w0 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / den;
    const w1 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / den;
    const w2 = 1 - w0 - w1;
    if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
    const y = w0 * a[1] + w1 * b[1] + w2 * c[1];
    if (y <= height && y > best) best = y;
  }
  return best;
}

describe('parking deck meshes', () => {
  it('makes sound triangles: unit normals, no NaN, a uv for each vertex of the textured ones', () => {
    for (const m of meshes) {
      expect(m.triangles).toBeGreaterThan(1000);
      for (const [name, layer] of Object.entries(m.layers)) {
        expect(layer!.position.length % 9).toBe(0);
        expect(layer!.normal.length).toBe(layer!.position.length);
        expect(layer!.position.every(Number.isFinite)).toBe(true);
        for (let i = 0; i < layer!.normal.length; i += 3) expect(Math.hypot(layer!.normal[i], layer!.normal[i + 1], layer!.normal[i + 2])).toBeCloseTo(1, 4);
        if (DECK_TEXTURED[name as keyof typeof DECK_TEXTURED]) expect(layer!.uv!.length).toBe((layer!.position.length / 3) * 2);
        else expect(layer!.uv).toBeUndefined();
      }
    }
  });

  it('keeps every atlas cell inside the atlas', () => {
    for (const r of [...DECK_ATLAS.P, ...DECK_ATLAS.col, DECK_ATLAS.entrance, DECK_ATLAS.boom, DECK_ATLAS.stop, DECK_ATLAS.exit, DECK_ATLAS.slow, DECK_ATLAS.arrow, DECK_ATLAS.bayOn, DECK_ATLAS.bayOff]) {
      expect(r[0]).toBeGreaterThanOrEqual(0);
      expect(r[2]).toBeLessThanOrEqual(1);
      expect(r[1]).toBeLessThan(r[3]);
    }
  });

  it('gives the car a deck at every floor, and the ramp where the deck has its hole', () => {
    decks.forEach((d, i) => {
      const solid = meshes[i].structures;
      // A spot on every floor, well away from the ramps.
      const spot = deckAt(d.frame, -(DECK.rampRun + DECK.runOut + 3), 0);
      for (let k = 1; k <= d.top; k++) expect(surfaceBelow(solid, spot, levelY(k) + 0.5)).toBeCloseTo(levelY(k), 3);
      for (const r of d.ramps) {
        // Halfway up a ramp: its surface, half a floor up (the deck above has a hole there).
        const mid = deckAt(d.frame, 0, r.mid);
        expect(surfaceBelow(solid, mid, r.yB + 1)).toBeCloseTo((r.yA + r.yB) / 2, 2);
      }
    });
  });

  it('builds solid walls, decks and posts, and puts the columns with the posts', () => {
    decks.forEach((d, i) => {
      const m = meshes[i];
      expect(m.walls.indices.length).toBeGreaterThan(0);
      expect(m.structures.indices.length).toBeGreaterThan(0);
      // Four sides a column, two triangles a side; plus the gate and sign posts.
      expect(m.posts.indices.length / 3).toBeGreaterThanOrEqual(d.columns.length * 8);
      for (const t of [m.walls, m.structures, m.posts]) {
        expect(t.indices.length % 3).toBe(0);
        expect(Math.max(...t.indices)).toBeLessThan(t.vertices.length / 3);
      }
    });
  });

  it('stands in for the buildings in the collision mesh', () => {
    const without = buildCollision(map, { surfaceY: { major: 0.24, minor: 0.2, service: 0.16, path: 0.12 } });
    const withDecks = buildCollision(map, { surfaceY: { major: 0.24, minor: 0.2, service: 0.16, path: 0.12 }, decks });
    expect(withDecks.counts.parking).toBe(5);
    expect(withDecks.counts.buildings).toBe(without.counts.buildings - 5);
    expect(withDecks.posts.indices.length).toBeGreaterThan(0);
    expect(without.posts.indices.length).toBe(0);
  });
});
