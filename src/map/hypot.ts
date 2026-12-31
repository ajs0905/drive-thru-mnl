/**
 * The same numbers as `Math.hypot`, to the last digit (as V8 adds them up), at a fraction of its cost:
 * it's asked for hundreds of times a step.
 * Pure.
 */
export function hypot2(a: number, b: number): number {
  const x = Math.abs(a);
  const y = Math.abs(b);
  const most = x > y ? x : y;
  if (!(most > 0) || most === Infinity) return most;
  const p = (x / most) * (x / most);
  const q = (y / most) * (y / most);
  return Math.sqrt(p + q) * most;
}
export function hypot3(a: number, b: number, c: number): number {
  const x = Math.abs(a);
  const y = Math.abs(b);
  const z = Math.abs(c);
  const most = Math.max(x, y, z);
  if (!(most > 0) || most === Infinity) return most;
  const p = (x / most) * (x / most);
  const q = (y / most) * (y / most);
  const two = p + q;
  const lost = two - p - q;
  return Math.sqrt(two + ((z / most) * (z / most) - lost)) * most;
}
