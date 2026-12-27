import { describe, expect, it } from 'vitest';
import { DIAL, gearName, kmhShown, litBlocks, REV_BLOCKS } from './dialShape';

describe('the speedometer', () => {
  it('lights no blocks standing still and all of them at the red line, never more', () => {
    expect(litBlocks(0)).toBe(0);
    expect(litBlocks(0.5)).toBe(DIAL.blocks / 2);
    expect(litBlocks(1)).toBe(DIAL.blocks);
    expect(litBlocks(1.1)).toBe(DIAL.blocks);
    expect(litBlocks(-1)).toBe(0);
  });

  it('says the gear, N standing still, and R backing up', () => {
    expect([-1, 0, 1, 5].map(gearName)).toEqual(['R', 'N', '1', '5']);
  });

  it('says 0 for a car standing still, wobble and all', () => {
    expect([0, 0.14, -0.14, 0.27].map(kmhShown)).toEqual([0, 0, 0, 0]);
    expect([0.3, 10, -10].map(kmhShown)).toEqual([1, 36, 36]);
  });

  it('keeps every block inside its drawing', () => {
    expect(REV_BLOCKS).toHaveLength(DIAL.blocks);
    for (const d of REV_BLOCKS) {
      const points = [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)(?=[LAZ])/g)].map((m) => [Number(m[1]), Number(m[2])]);
      expect(points.length).toBeGreaterThan(3);
      for (const [x, y] of points) {
        expect(x).toBeGreaterThan(0);
        expect(x).toBeLessThan(DIAL.width);
        expect(y).toBeGreaterThan(0);
        expect(y).toBeLessThan(DIAL.height);
      }
    }
  });
});
