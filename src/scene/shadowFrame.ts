/** Where the sun's shadow map goes: a square around the camera's focus, in whole texels. */

/** Half-size of the shadowed square for a camera this far from what it looks at. */
export function shadowHalfSize(distance: number): number {
  return Math.min(1400, Math.max(120, distance * 0.8));
}

/** Snaps a coordinate to the shadow map's texel grid. */
export function snapToTexel(v: number, half: number, mapSize: number): number {
  const texel = (2 * half) / mapSize;
  return Math.round(v / texel) * texel;
}

/** The shadow's normal bias (m) for a square of this half-size on a map this many texels across: three quarters of a texel, between 0.06 and 0.4 m. The ground casts no shadow itself, so it only has to keep walls from shading themselves; more than that and shadows come loose from the foot of what throws them. */
export function normalBiasFor(half: number, mapSize: number): number {
  return Math.min(0.4, Math.max(0.06, (0.75 * 2 * half) / mapSize));
}
