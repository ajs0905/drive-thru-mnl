/**
 * Lines of sight on the map, flat (K5): is there a building between two points? For
 * putting cops where the player can't see them come in (kamote/units.ts): backup round a
 * corner, ambushers on the road ahead or out of a side street. Only the buildings' outer
 * walls count (not holes in them), and only buildings standing on the ground at least
 * `tall` m high (not canopies or low walls). Pure.
 */
import type { Building, Point } from '../map/types';
import { segmentsCross, SegmentGrid } from '../geometry/spatialGrid';

export const SIGHT_LINES = { tall: 3, cell: 40 };

export class SightLines {
  private readonly walls = new SegmentGrid<null>(SIGHT_LINES.cell);

  constructor(buildings: Building[]) {
    for (const b of buildings) {
      if (b.scenery || (b.minH ?? 0) > 1 || b.h < SIGHT_LINES.tall) continue;
      const ring = b.rings[0];
      if (!ring || ring.length < 3) continue;
      for (let i = 0; i < ring.length; i++) this.walls.insert(ring[i], ring[(i + 1) % ring.length], null);
    }
  }

  /** Is the straight line from `a` to `b` clear of buildings? */
  clear(a: Point, b: Point): boolean {
    for (const w of this.walls.query(a, b)) if (segmentsCross(a, b, w.a, w.b)) return false;
    return true;
  }
}
