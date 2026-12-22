import { describe, expect, it } from 'vitest';
import { PLAYER_HANDLING } from '../physics/handling';
import { ratings } from './ratings';

const bars = (id: keyof typeof PLAYER_HANDLING) => ratings(PLAYER_HANDLING[id]).map((r) => r.value);

describe('ratings', () => {
  it('rates the Supercar over the Compact Coupe over the Hot Hatch, with room left for parts', () => {
    const [hatch, coupe, supercar] = [bars('hot-hatch'), bars('compact-coupe'), bars('supercar')];
    expect([hatch, coupe, supercar]).toEqual([
      [4, 6, 6, 6],
      [5, 7, 6, 6],
      [9, 8, 8, 7],
    ]);
  });
});
