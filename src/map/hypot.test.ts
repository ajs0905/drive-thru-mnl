import { describe, expect, it } from 'vitest';
import { hypot2, hypot3 } from './hypot';
import { seeded } from './hash';

describe('hypot', () => {
  it('gives the same numbers as Math.hypot, to the last digit', () => {
    const rand = seeded('hypot');
    const any = () => (rand() - 0.5) * 10 ** (rand() * 8 - 4);
    for (let i = 0; i < 20000; i++) {
      const [a, b, c] = [any(), any(), any()];
      expect(hypot2(a, b)).toBe(Math.hypot(a, b));
      expect(hypot3(a, b, c)).toBe(Math.hypot(a, b, c));
    }
  });

  it('knows nothing and endlessly far', () => {
    expect(hypot2(0, 0)).toBe(0);
    expect(hypot3(0, 0, 0)).toBe(0);
    expect(hypot2(Infinity, 3)).toBe(Infinity);
    expect(hypot3(1, -Infinity, 3)).toBe(Infinity);
    expect(hypot2(Number.NaN, 1)).toBeNaN();
  });
});
