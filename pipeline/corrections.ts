/**
 * Heights the estimate gets wrong and nobody tagged, looked up by hand (m).
 */
import type { Building } from '../src/map/types';

const HEIGHTS: Record<string, number> = {
  // The bus terminal's roofs by Market! Market!, guessed as towers.
  'way/317613131': 7,
  'way/317613134': 7,
  'way/205968612': 7,
};

export const correctHeights = (buildings: Building[]): Building[] => buildings.map((b) => (b.id in HEIGHTS && b.hSrc === 'estimate' ? { ...b, h: HEIGHTS[b.id] } : b));
