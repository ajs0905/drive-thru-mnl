/** The line the player drove, as the cops behind follow it. */
import { describe, expect, it } from 'vitest';
import type { Point } from '../../map/types';
import { TRAIL, Trail } from './trail';

/** Along a road, then left round a corner at 60 m. */
function corner(on = 30): Trail {
  const t = new Trail();
  for (let x = 0; x <= 60; x += 0.5) t.push([x, 0]);
  for (let y = 0.5; y <= on; y += 0.5) t.push([60, y]);
  return t;
}

describe('the line the player drove', () => {
  it('knows how far back along it a cop is, round a corner too, and which side of it', () => {
    const t = corner();
    const on = t.find([30, 1.5])!;
    expect(on.back).toBeCloseTo(60, 0);
    expect(on.left).toBeCloseTo(1.5, 1);
    expect(on.heading).toBeCloseTo(0, 2);
    expect(t.find([60, 10])!.heading).toBeCloseTo(Math.PI / 2, 2);
    expect(t.find([30, 1 + TRAIL.side + 1])).toBeNull();
  });

  it('gives the place so far back on it, and the speed for its bends', () => {
    const t = corner();
    const at = t.at(50);
    expect(at.p[0]).toBeCloseTo(40, 0);
    expect(at.p[1]).toBeCloseTo(0, 1);
    // Before the corner it slows for it; on the straight after it, it needn't.
    expect(t.bendSpeed(36, 30, 9.5, 6.5)).toBeLessThan(20);
    expect(t.bendSpeed(20, 15, 9.5, 6.5)).toBeGreaterThan(40);
  });

  it('keeps only the last of it, and starts again when the player is put somewhere else', () => {
    const t = new Trail();
    for (let x = 0; x <= 400; x += 1) t.push([x, 0]);
    expect(t.length).toBeLessThan(TRAIL.most + 2 * TRAIL.every);
    t.push([400, 300] as Point);
    expect(t.length).toBe(0);
  });
});
