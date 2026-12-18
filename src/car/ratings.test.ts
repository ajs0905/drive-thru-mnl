import { describe, expect, it } from 'vitest';
import { PLAYER_CARS } from './playerCars';
import { ratings } from './ratings';

const bars = (id: keyof typeof PLAYER_CARS) => ratings(PLAYER_CARS[id]).map((r) => r.value);

describe('ratings', () => {
  it('rates the Supercar over the Compact Coupe over the Hot Hatch, with room left for parts', () => {
    const [hatch, coupe, supercar] = [bars('hot-hatch'), bars('compact-coupe'), bars('supercar')];
    expect([hatch, coupe, supercar]).toEqual([
      [4, 5, 6, 5],
      [5, 7, 5, 5],
      [8, 9, 8, 7],
    ]);
  });
});
