/**
 * The asphalt's noise, worked out once into a small texture that repeats without a seam:
 * red holds soft broad patches, green fine grain. Looking it up is one texture read per
 * pixel where noise worked out in the shader took dozens of steps, and its smaller copies
 * (mipmaps) fade the grain out with distance, so it never shimmers.
 */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, RGBAFormat } from 'three';

export const GROUND_NOISE = {
  size: 256,
  /** How much road one repeat covers (m): the patches, and the grain (its grains come out about 3 cm wide). */
  patches: 27,
  grain: 4.1,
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
      data.set([Math.round(patches * 255), Math.round(grain * 255), 0, 255], (y * size + x) * 4);
    }
  return data;
}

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
