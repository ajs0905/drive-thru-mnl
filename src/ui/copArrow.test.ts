import { describe, expect, it } from 'vitest';
import { SIRENS } from '../car/sirens';
import { copArrowColors } from './mapCanvas';

describe("a chasing cop's arrow on the maps", () => {
  it('flashes red, white and blue with its light bar', () => {
    const seen = new Set<string>();
    for (let t = 0; t < SIRENS.period; t += 0.005) seen.add(copArrowColors(t, false).fill);
    expect([...seen].sort()).toEqual(['#2f6bff', '#ff3b30', '#ffffff']);
  });

  it('stays one color with Reduce flashing', () => {
    const fills = new Set<string>();
    for (let t = 0; t < 3; t += 0.01) fills.add(JSON.stringify(copArrowColors(t, true)));
    expect(fills.size).toBe(1);
  });
});
