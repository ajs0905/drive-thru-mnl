import { describe, expect, it } from 'vitest';
import type { Point, Road } from '../../src/map/types';
import { landStairs, STAIRS } from './stairs';

const road = (id: string, highway: string, points: Point[], z: number[]) => ({ id, highway, cls: 'path', w: 2.4, points, z }) as unknown as Road;
const bridge = road('bridge', 'footway', [[-40, 0], [0, 0]], [6, 6]);

describe('stairs that come down in a street', () => {
  it('land in front of it', () => {
    const { paths, cut } = landStairs([bridge, road('s', 'steps', [[0, 0], [10, 0], [20, 0]], [6, 3, 0])], (p) => p[0] > 15);
    const s = paths.find((r) => r.id === 's')!;
    expect(cut).toBe(1);
    expect(s.points.at(-1)![0]).toBeCloseTo(15 - STAIRS.clear, 0);
    expect(s.z![0]).toBe(6);
    expect(s.z!.at(-1)).toBe(0);
    expect(s.points).toHaveLength(s.z!.length);
  });

  it('go when there is no room, with the short bit they hung on', () => {
    const stub = road('stub', 'footway', [[0, 0], [1, 0]], [6, 6]);
    const { paths, gone } = landStairs([bridge, stub, road('s', 'steps', [[1, 0], [9, 0]], [6, 0])], (p) => p[0] > 5);
    expect(gone).toBe(1);
    expect(paths.map((r) => r.id)).toEqual(['bridge']);
  });

  it('stay as they are otherwise', () => {
    const s = road('s', 'steps', [[8, 0], [0, 0]], [0, 6]);
    expect(landStairs([bridge, s], () => false).paths[1]).toBe(s);
  });
});
