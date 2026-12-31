/**
 * Heights the estimate gets wrong and nobody tagged, looked up by hand (m).
 */
import { pointInRing } from '../src/geometry/polygon';
import type { Building, Point } from '../src/map/types';

/** One-way roads tagged a lane short: the way up from C5 to the flyover is as wide as the flyover itself, two lanes. */
export const LANES: Record<string, number> = { 'way/748795298': 2 };

const HEIGHTS: Record<string, number> = {
  // The bus terminal's roofs by Market! Market!, guessed as towers.
  'way/317613131': 7,
  'way/317613134': 7,
  'way/205968612': 7,
};

/** Buildings that stand in the way of a road worth driving, moved (m east, m north): the tower beside Sampaguita Street, right where 26th Street ends. */
const MOVED: Record<string, Point> = { 'way/1074359791': [46, 22] };
export function moveBuildings(buildings: Building[]): Building[] {
  const moved = buildings.map((b) => { const d = MOVED[b.id]; return d ? { ...b, rings: b.rings.map((r) => r.map(([x, y]): Point => [Math.round((x + d[0]) * 100) / 100, Math.round((y + d[1]) * 100) / 100])) } : b; });
  const big = moved.filter((b) => b.id in MOVED);
  // What stood where it stands now makes room.
  return moved.filter((b) => b.id in MOVED || !big.some((o) => b.rings[0].some((p) => pointInRing(p, o.rings[0])) || o.rings[0].some((p) => pointInRing(p, b.rings[0]))));
}

export const correctHeights = (buildings: Building[]): Building[] => buildings.map((b) => (b.id in HEIGHTS && b.hSrc === 'estimate' ? { ...b, h: HEIGHTS[b.id] } : b));
