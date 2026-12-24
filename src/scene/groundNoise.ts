/**
 * The asphalt's noise, worked out once into a small texture that repeats without a seam:
 * red holds soft broad patches, green fine grain, blue the dips where rain water stands. Looking it up is one texture read per
 * pixel where noise worked out in the shader took dozens of steps, and its smaller copies
 * (mipmaps) fade the grain out with distance, so it never shimmers.
 */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat } from 'three';

export const GROUND_NOISE = {
  size: 256,
  /** How much road one repeat covers (m): the patches, the grain (its grains come out about 3 cm wide), and the dips (a few meters each). */
  patches: 27,
  grain: 4.1,
  dips: 29,
};

/** A repeatable random number (0 to 1) for a grid corner. */
function corner(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 974634777);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Smooth noise (0 to 1) at u, v (0 to 1, repeating) with this many cells across. */
export function tiledNoise(u: number, v: number, cells: number, seed: number): number {
  const [x, y] = [u * cells, v * cells];
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const s = (t: number) => t * t * (3 - 2 * t);
  const [fx, fy] = [s(x - i), s(y - j)];
  const at = (a: number, b: number) => corner(((a % cells) + cells) % cells, ((b % cells) + cells) % cells, seed);
  const top = at(i, j) + (at(i + 1, j) - at(i, j)) * fx;
  const low = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fx;
  return top + (low - top) * fy;
}

/** The texture's bytes (RGBA). */
export function groundNoiseData(size = GROUND_NOISE.size): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const [u, v] = [(x + 0.5) / size, (y + 0.5) / size];
      const patches = tiledNoise(u, v, 8, 1) * 0.5 + tiledNoise(u, v, 17, 2) * 0.28 + tiledNoise(u, v, 37, 3) * 0.15 + tiledNoise(u, v, 79, 4) * 0.07;
      const grain = tiledNoise(u, v, 128, 5) * 0.65 + corner(x, y, 6) * 0.35;
      const dips = tiledNoise(u, v, 12, 7) * 0.46 + tiledNoise(u, v, 25, 8) * 0.27 + tiledNoise(u, v, 53, 9) * 0.17 + tiledNoise(u, v, 113, 10) * 0.1;
      data.set([Math.round(patches * 255), Math.round(grain * 255), Math.round(dips * 255), 255], (y * size + x) * 4);
    }
  return data;
}

/**
 * GLSL: where water stands on the road (0 damp asphalt, 1 puddle), the one mask the road and
 * every light on it read. Broad soft dips, some stretches with more of them than others, and
 * the asphalt's own stones standing out of the water round their edges.
 */
export const PUDDLES = /* glsl */ `
float lookPuddle(vec2 p, float dist) {
  float dips = texture2D(groundNoise, p / ${GROUND_NOISE.dips.toFixed(1)}).b;
  float area = texture2D(groundNoise, mat2(0.8, 0.6, -0.6, 0.8) * p / 163.0).r;
  float stones = mix(0.5, texture2D(groundNoise, p / ${GROUND_NOISE.grain.toFixed(1)}).g, 1.0 - smoothstep(5.0, 15.0, dist));
  float water = smoothstep(0.47, 0.66, dips + (area - 0.5) * 0.62 + (stones - 0.5) * 0.06);
  return mix(water, 0.3, smoothstep(45.0, 130.0, dist)) * smoothstep(0.2, 1.0, lookWetAt(dist));
}
`;

const made: { texture: DataTexture | null } = { texture: null };
/** The texture, made the first time it's needed and shared by every material. */
export function groundNoise(): DataTexture {
  if (made.texture) return made.texture;
  const { size } = GROUND_NOISE;
  const t = new DataTexture(groundNoiseData(), size, size, RGBAFormat);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  made.texture = t;
  return t;
}
