import { describe, expect, it } from 'vitest';
import type { Barrier, Pillar, Point, Road } from '../src/map/types';
import { clearRoads } from './clearRoads';

const road = (o: Partial<Road> = {}): Road => ({ id: 'r', highway: 'primary', cls: 'major', w: 10, points: [[0, 0], [200, 0]], ...o });
const wall = (points: Point[], o: Partial<Barrier> = {}): Barrier => ({ id: 'w', kind: 'wall', h: 1, points, ...o }) as Barrier;
const pier = (x: number, y = 0): Pillar => ({ p: [x, y], size: 2, z: 6 }) as unknown as Pillar;

describe('clearRoads', () => {
  it('cuts a wall open where it runs across a street, and keeps the rest', () => {
    const { barriers, stats } = clearRoads([road()], { barriers: [wall([[100, -30], [100, 30]])], fixtures: [], pillars: [] });
    expect(stats.cut).toBe(1);
    expect(barriers).toHaveLength(2);
    for (const b of barriers) for (const [, y] of b.points) expect(Math.abs(y)).toBeGreaterThan(4.5);
  });

  it("leaves a wall along the curb and a lot's shut gate alone", () => {
    const all = [wall([[10, 5.2], [90, 5.2]]), wall([[100, -30], [100, 30]], { id: 'lot/gate' })];
    const { barriers, stats } = clearRoads([road()], { barriers: all, fixtures: [], pillars: [] });
    expect(barriers).toEqual(all);
    expect(stats.cut).toBe(0);
  });

  it('takes concrete blocks out of the lanes, not the bollards', () => {
    const fixtures = [{ kind: 'block', p: [50, 2] }, { kind: 'block', p: [50, 9] }, { kind: 'bollard', p: [60, 2] }] as never[];
    expect(clearRoads([road()], { barriers: [], fixtures, pillars: [] }).fixtures).toEqual(fixtures.slice(1));
  });

  it('joins piers along the middle of a two-way street with an island', () => {
    const { barriers } = clearRoads([road()], { barriers: [], fixtures: [], pillars: [pier(60), pier(90, 0.4), pier(120)] });
    expect(barriers).toHaveLength(1);
    expect(barriers[0]).toMatchObject({ kind: 'island', points: [[57, 0], [123, 0]] });
    expect(clearRoads([road({ oneway: true })], { barriers: [], fixtures: [], pillars: [pier(60), pier(90)] }).barriers).toHaveLength(0);
    expect(clearRoads([road()], { barriers: [], fixtures: [], pillars: [pier(60, 4), pier(90, 4)] }).barriers).toHaveLength(0);
  });
});
