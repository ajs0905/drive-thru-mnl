/** Lists of points in the map file: x, y in centimeters, each after the first as the step from the one before. */
import type { Point } from './types';

export function pack(points: Point[]): number[] {
  const out: number[] = [];
  let [a, b] = [0, 0];
  for (const [x, y] of points) {
    const [p, q] = [Math.round(x * 100), Math.round(y * 100)];
    out.push(p - a, q - b);
    [a, b] = [p, q];
  }
  return out;
}

export function unpack(list: number[]): Point[] {
  const out: Point[] = [];
  let [x, y] = [0, 0];
  for (let i = 0; i < list.length; i += 2) {
    x += list[i];
    y += list[i + 1];
    out.push([x / 100, y / 100]);
  }
  return out;
}
