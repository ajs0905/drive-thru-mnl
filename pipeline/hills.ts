/**
 * The real ground, from `data/ground.json`: heights every 20 m over the city, in cm, already worked out from
 * satellite readings on open ground (docs/DATA.md), then leveled across the roads (levelHills.ts). Rows are written
 * as how much each step changes, which packs smallest.
 */
import type { HillGrid } from '../src/map/types';

export interface GroundFile { x0: number; y0: number; s: number; nx: number; ny: number; h: number[][] }

export const hillGrid = (g: GroundFile): HillGrid => ({ x0: g.x0, y0: g.y0, s: g.s, nx: g.nx, ny: g.ny, h: g.h.flatMap((row) => row.map((v, i) => (i > 1 ? v - 2 * row[i - 1] + row[i - 2] : i ? v - row[0] : v))) });
