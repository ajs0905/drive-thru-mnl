import { describe, expect, it } from 'vitest';
import { isHeldSideways, sidewaysStyle } from './sideways';

describe('sidewaysStyle', () => {
  it('swaps the size and turns a quarter clockwise around the top left, shifted back onto the screen', () => {
    const s = sidewaysStyle(390, 844);
    expect(s.width).toBe('844px');
    expect(s.height).toBe('390px');
    expect(s.transform).toBe('translateX(390px) rotate(90deg)');
    expect(s.transformOrigin).toBe('0 0');
  });
});

describe('isHeldSideways', () => {
  it('knows a turned phone from one held upright, lying flat, or turned the other way', () => {
    expect(isHeldSideways(9.5, 1, false)).toBe(true);
    expect(isHeldSideways(0.5, 9.7, false)).toBe(false);
    expect(isHeldSideways(1, 1, false)).toBe(false);
    expect(isHeldSideways(-9.5, 1, false)).toBe(false);
  });
  it('keeps its answer halfway through a turn', () => {
    expect(isHeldSideways(5, 3, false)).toBe(false);
    expect(isHeldSideways(5, 3, true)).toBe(true);
  });
});
