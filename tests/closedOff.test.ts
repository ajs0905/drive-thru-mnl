/** The open ground of the real map stays closed to cars (pipeline/closeOff.ts). Whether a piece touches anything else is checked when the map is built. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { distanceToSegment } from '../src/geometry/polygon';
import { STREET_Y } from '../src/geometry/streets';
import type { MapData, Point } from '../src/map/types';

const map = JSON.parse(readFileSync('public/data/bgc.json', 'utf8')) as MapData;
const edges = (map.barriers ?? []).filter((b) => b.id.startsWith('close/'));
const railings = edges.filter((b) => b.kind === 'railing');
const posts = (kind: string) => (map.fixtures ?? []).filter((f) => f.kind === kind && f.y !== undefined);
const apart = (p: Point, lines: typeof edges) => Math.min(...lines.flatMap((b) => b.points.slice(1).map((q, i) => (Math.abs(q[0] - p[0]) > 60 ? 99 : distanceToSegment(p, b.points[i], q)))));

describe('the closed off ground', () => {
  it('has every kind of edge, standing on the sidewalks’ height', () => {
    for (const kind of ['railing', 'lotwall', 'steelgate', 'hoarding']) expect(edges.filter((b) => b.kind === kind).length).toBeGreaterThan(20);
    expect(posts('bollard').length).toBeGreaterThan(5000);
    expect([...edges, ...posts('bollard'), ...posts('pier')].every((b) => b.y === STREET_Y.walk)).toBe(true);
  });
  it('never has bollards and railings meet', () => {
    expect(posts('bollard').filter((f) => apart(f.p, railings) < 5)).toEqual([]);
  });
  it('ends a railing at a pier, a wall, a building or the next railing', () => {
    const piers = posts('pier').map((f) => f.p);
    const walls = (map.barriers ?? []).filter((b) => b.kind !== 'railing' && b.points.length > 1);
    const solid = map.buildings.map((b) => ({ ...b, id: b.id, kind: 'wall' as const, points: [...b.rings[0], b.rings[0][0]] }));
    const loose = railings.flatMap((b) => [b.points[0], b.points[b.points.length - 1]].filter((p) => apart(p, railings.filter((q) => q !== b && Math.hypot(q.points[0][0] - p[0], q.points[0][1] - p[1]) < 60)) > 1)).filter((p) => !piers.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.6) && apart(p, walls) > 1 && apart(p, solid as never) > 1);
    expect(loose).toEqual([]);
  });
});
