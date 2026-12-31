import { describe, expect, it } from 'vitest';
import type { Point } from '../map/types';
import { Ramps } from './ramps';

describe('lowered curbs', () => {
  const ramps = new Ramps([[10, 0, Math.PI / 2, 1.8]]);
  it('goes all the way down at the curb and is level again at the back and the sides', () => {
    expect(ramps.down([10, 0])).toBe(1);
    expect(ramps.down([10, 1.5])).toBeCloseTo(0);
    expect(ramps.down([10, 0.75])).toBeCloseTo(0.5);
    expect(ramps.down([12.8, 0])).toBe(0);
    expect(ramps.down([30, 0])).toBe(0);
  });
  it('adds points to the curb where its height changes', () => {
    const line: Point[] = [[0, 0], [20, 0]];
    expect(ramps.split(line).map((p) => Math.round(p[0] * 10) / 10)).toEqual([0, 7.3, 8.2, 11.8, 12.7, 20]);
  });
});
