/** Where the sun's shadow map goes: a square around the camera's focus, in whole texels. */

/** Half-size of the shadowed square for a camera this far from what it looks at. */
export function shadowHalfSize(distance: number): number {
  return Math.min(1400, Math.max(120, distance * 0.8));
}

/**
 * Moves a point onto the shadow map's own grid, for light coming from `dir` (unit, not straight down): whole texels
 * along the map's two sides, whichever way it's moved, uphill too. Returns which texel, to tell when it's another one.
 */
export function snapToMap(p: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, half: number, mapSize: number): [number, number] {
  const flat = Math.hypot(dir.x, dir.z) || 1;
  // The map's right (level) and up, as three.js turns a light's camera.
  const right = { x: dir.z / flat, y: 0, z: -dir.x / flat };
  const up = { x: (-dir.x * dir.y) / flat, y: flat, z: (-dir.z * dir.y) / flat };
  const texel = (2 * half) / mapSize;
  return [right, up].map((a) => {
    const at = p.x * a.x + p.y * a.y + p.z * a.z;
    const n = Math.round(at / texel);
    const by = n * texel - at;
    p.x += a.x * by;
    p.y += a.y * by;
    p.z += a.z * by;
    return n;
  }) as [number, number];
}

/** The shadow's normal bias (m) for a square of this half-size on a map this many texels across: three quarters of a texel, between 0.06 and 0.4 m. The ground casts no shadow itself, so it only has to keep walls from shading themselves; more than that and shadows come loose from the foot of what throws them. */
export function normalBiasFor(half: number, mapSize: number): number {
  return Math.min(0.4, Math.max(0.06, (0.75 * 2 * half) / mapSize));
}
