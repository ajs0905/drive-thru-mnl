/** Shapes painted on the asphalt. Pure. */
import type { Point } from '../map/types';

/** The ways a turn arrow points, as flags added up. */
const TURN = { left: 1, ahead: 2, right: 4 } as const;

/** A turn arrow's pieces for each way, as triangles: x to the right, y ahead, the tail at 0 (m). */
export const ARROW: Record<number, Point[][]> = (() => {
  const box = (x0: number, y0: number, x1: number, y1: number): Point[][] => [[[x0, y0], [x1, y0], [x1, y1]], [[x0, y0], [x1, y1], [x0, y1]]];
  const ahead: Point[][] = [...box(-0.11, 0, 0.11, 2.3), [[-0.5, 2.25], [0.5, 2.25], [0, 3.6]]];
  const side = (s: 1 | -1): Point[][] => {
    const at = (x: number, y: number): Point => [x * s, y];
    const list: Point[][] = [
      ...box(-0.11, 0, 0.11, 1.6),
      [at(-0.11, 1.6), at(0.11, 1.6), at(0.55, 1.95)], [at(-0.11, 1.6), at(0.55, 1.95), at(0.55, 2.2)],
      [at(0.5, 1.5), at(1.35, 2.08), at(0.5, 2.66)],
    ];
    // Mirrored, they turn over.
    return s > 0 ? list : list.map((t, i) => (i < 2 ? t : [t[0], t[2], t[1]]));
  };
  return { [TURN.ahead]: ahead, [TURN.right]: side(1), [TURN.left]: side(-1) };
})();
