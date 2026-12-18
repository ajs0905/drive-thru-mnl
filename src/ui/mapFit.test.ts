import { describe, expect, it } from 'vitest';
import type { Point } from '../map/types';
import { fitMap } from './mapFit';

const pct = (s: string) => Number(s.replace('%', ''));

describe('fitMap', () => {
  const points: Point[] = [[0, 0], [1200, 300], [400, -200]];
  it('keeps every point on the map, north up', () => {
    for (const [w, h] of [[240, 68], [540, 232]]) {
      const fit = fitMap(points, w, h);
      for (const p of points) {
        const { left, top } = fit.at(p);
        expect(pct(left)).toBeGreaterThan(5);
        expect(pct(left)).toBeLessThan(95);
        expect(pct(top)).toBeGreaterThan(5);
        expect(pct(top)).toBeLessThan(95);
      }
      expect(pct(fit.at([0, 100]).top)).toBeLessThan(pct(fit.at([0, 0]).top));
    }
  });
  it('keeps clear of a list on the left and a card at the bottom', () => {
    const fit = fitMap(points, 540, 232, { left: 170, bottom: 64 });
    for (const p of points) {
      expect(pct(fit.at(p).left)).toBeGreaterThan((170 / 540) * 100);
      expect(pct(fit.at(p).top)).toBeLessThan((168 / 232) * 100);
    }
  });
  it('does not zoom in too far on two close points', () => {
    expect(fitMap([[0, 0], [10, 0]], 240, 68).across).toBeGreaterThanOrEqual(320);
  });
});
