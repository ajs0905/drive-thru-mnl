import { describe, expect, it } from 'vitest';
import { PLAYER_CAR_IDS } from '../car/playerCars';
import { carFromLink, CARS } from './cars';

describe('the car a link asks for (`?drive=`)', () => {
  it('goes by its number', () => {
    for (const c of CARS) expect(carFromLink(c.name.replace(' ', '').toLowerCase())).toBe(c.id);
    expect(carFromLink('mnl11')).toBe('hypercar');
    expect(['MNL01', 'mnl1', 'mnl-01', 'mnl 01', '1', '01'].map(carFromLink)).toEqual(Array(6).fill('hot-hatch'));
  });

  it('still goes by its id, and leaves a cop or a number nothing has alone', () => {
    for (const id of PLAYER_CAR_IDS) expect(carFromLink(id)).toBe(id);
    expect(carFromLink('heavy-suv')).toBe('heavy-suv');
    expect(carFromLink('mnl99')).toBe('mnl99');
    expect(carFromLink(null)).toBeNull();
  });
});
