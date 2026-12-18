/** Fits a small map around some points (the tablet's maps): the view, and where each point lands on it. */
import type { Point } from '../map/types';

export interface Fit {
  center: Point;
  /** Map meters across the map's width. */
  across: number;
  /** A map point's place on the map, in percent of its width and height from the top left. */
  at: (p: Point) => { left: string; top: string };
}

/**
 * The view of a `w` by `h` map that shows all the points with some room, at least `least`
 * meters wide. `left` and `bottom` keep that much of the map
 * free there (a list or a card over it).
 */
export function fitMap(points: Point[], w: number, h: number, { least = 320, left = 0, bottom = 0 } = {}): Fit {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const room = w - left;
  const perPx = Math.max((Math.max(x1 - x0, least) * 1.4) / room, (Math.max(y1 - y0, least * 0.6) * 1.4) / (h - bottom));
  const center: Point = [(x0 + x1) / 2 - (left / 2) * perPx, (y0 + y1) / 2 - (bottom / 2) * perPx];
  return {
    center,
    across: w * perPx,
    at: (p) => ({ left: `${(50 + ((p[0] - center[0]) / (w * perPx)) * 100).toFixed(2)}%`, top: `${(50 - ((p[1] - center[1]) / (h * perPx)) * 100).toFixed(2)}%` }),
  };
}
