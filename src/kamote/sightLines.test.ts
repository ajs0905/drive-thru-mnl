/**
 * Lines of sight past the buildings, flat.
 */
import { describe, expect, it } from 'vitest';
import type { Building, Point } from '../map/types';
import { SightLines } from './sightLines';

const block = (x: number, y: number, h = 10, minH?: number): Building => ({ id: `${x},${y}`, type: 'yes', h, minH, hSrc: 'estimate', rings: [[[x - 5, y - 5], [x + 5, y - 5], [x + 5, y + 5], [x - 5, y + 5]] as Point[]] });

describe('sight lines', () => {
  it('are blocked by a building in the way, not by one off to the side, a low wall or a canopy', () => {
    const s = new SightLines([block(50, 0), block(50, 40), block(150, 0, 1.5), block(250, 0, 10, 4)]);
    expect(s.clear([0, 0], [100, 0])).toBe(false);
    expect(s.clear([0, 20], [100, 20])).toBe(true);
    expect(s.clear([120, 0], [180, 0])).toBe(true);
    expect(s.clear([220, 0], [280, 0])).toBe(true);
  });
});
