import { describe, expect, it } from 'vitest';
import { PLAYER_HANDLING } from '../physics/handling';
import { ratings } from './ratings';

const bars = (id: keyof typeof PLAYER_HANDLING) => ratings(PLAYER_HANDLING[id]).map((r) => r.value);

describe('ratings', () => {
  it('gives each car its bars', () => {
    expect(Object.fromEntries(Object.keys(PLAYER_HANDLING).map((id) => [id, bars(id as keyof typeof PLAYER_HANDLING)]))).toEqual({
      'hot-hatch': [4, 6, 6, 6],
      jeepney: [4, 5, 5, 4],
      'fb-van': [5, 5, 5, 5],
      'compact-coupe': [6, 7, 7, 6],
      'sports-coupe': [6, 7, 7, 7],
      'muscle-car': [7, 8, 7, 7],
      supercar: [9, 8, 8, 7],
      hypercar: [9, 9, 9, 8],
    });
  });
});
