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

/** Does the segment from a to b (three.js space) cross any triangle of the list? */
function blocked(t: TriList, a: number[], b: number[]): boolean {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  for (let i = 0; i < t.indices.length; i += 3) {
    const [p, q, r] = [0, 1, 2].map((k) => t.vertices.slice(t.indices[i + k] * 3, t.indices[i + k] * 3 + 3));
    const e1 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    const e2 = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const h = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = e1[0] * h[0] + e1[1] * h[1] + e1[2] * h[2];
    if (Math.abs(det) < 1e-12) continue;
    const s = [a[0] - p[0], a[1] - p[1], a[2] - p[2]];
    const u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) / det;
    if (u < 0 || u > 1) continue;
    const qv = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = (d[0] * qv[0] + d[1] * qv[1] + d[2] * qv[2]) / det;
    if (v < 0 || u + v > 1) continue;
    const t2 = (e2[0] * qv[0] + e2[1] * qv[1] + e2[2] * qv[2]) / det;
    if (t2 > 0 && t2 < 1) return true;
  }
  return false;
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

  it('lights the floors under the decks with their own lights, and only the open top deck by the sun', () => {
    decks.forEach((d, i) => {
      const { layers } = meshes[i];
      const heights = (name: 'floor' | 'floorIn') => {
        const p = layers[name]!.position;
        const ys = new Set<number>();
        for (let k = 1; k < p.length; k += 3) ys.add(Math.round(p[k] * 100) / 100);
        return [...ys].sort((a, b) => a - b);
      };
      expect(heights('floor')).toEqual([Math.round(levelY(d.top) * 100) / 100]);
      const inside = heights('floorIn');
      expect(inside).toHaveLength(d.top);
      inside.forEach((y, k) => expect(y).toBeCloseTo(levelY(k), 1));
      expect(layers.ceiling).toBeDefined();
      expect(layers.concreteIn).toBeDefined();
      expect(layers.atlasIn).toBeDefined();
    });
  });

  it('screens the covered decks from the street, and leaves the top deck open', () => {
    decks.forEach((d, i) => {
      const e = d.walls.reduce((a, b) => (b.len > a.len ? b : a));
      const mid: [number, number] = [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2];
      // A cop 25 m out on the street, eyes at 1.4 m; the player 6 m inside, roof height.
      const out = [mid[0] - e.n[0] * 25, 1.4, -(mid[1] - e.n[1] * 25)];
      const at = (k: number) => [mid[0] + e.n[0] * 6, levelY(k) + 1.5, -(mid[1] + e.n[1] * 6)];
      // What blocks a cop's view: the walls and the structures (the decks).
      const sight = (a: number[], b: number[]) => blocked(meshes[i].walls, a, b) || blocked(meshes[i].structures, a, b);
      for (let k = 1; k < d.top; k++) expect(sight(out, at(k)), `${d.site.name} P${k + 1}`).toBe(true);
      // The top deck: from high up (a cop on a flyover), over the parapet.
      const above = [mid[0] - e.n[0] * 25, levelY(d.top) + 6, -(mid[1] - e.n[1] * 25)];
      expect(sight(above, at(d.top))).toBe(false);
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
