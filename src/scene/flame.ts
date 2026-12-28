/** What the car's flames and lights are made of (nitroFx.ts, carFx.ts): soft spots, streaks and a flame's shape. */
import { AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, MeshBasicMaterial, Sprite, SpriteMaterial, type Texture } from 'three';

let blot: Texture | null = null;
let streak: Texture | null = null;

/** A soft round spot and a soft-edged line across, made once and shared. */
export function textures(): { blot: Texture; streak: Texture } {
  if (!blot || !streak) {
    const round = document.createElement('canvas');
    round.width = round.height = 64;
    const a = round.getContext('2d')!;
    const g = a.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    a.fillStyle = g;
    a.fillRect(0, 0, 64, 64);
    blot = new CanvasTexture(round);
    const line = document.createElement('canvas');
    line.width = 64;
    line.height = 1;
    const b = line.getContext('2d')!;
    const pixels = b.createImageData(64, 1);
    for (let i = 0; i < 64; i++) {
      const t = (i - 31.5) / 32;
      const v = Math.exp(-t * t * 5.5) * (1 - t ** 4) * 255;
      pixels.data.set([v, v, v, 255], i * 4);
    }
    b.putImageData(pixels, 0, 0);
    streak = new CanvasTexture(line);
  }
  return { blot, streak };
}

export type Ring = [z: number, radius: number, color: string, level: number];

/** A flame: rings from the pipe (z 0) back to its tip (z -1). */
export function flame(rings: Ring[]): BufferGeometry {
  const sides = 8;
  const [position, color, index]: number[][] = [[], [], []];
  const c = new Color();
  for (const [z, r, name, level] of rings) {
    c.set(name).multiplyScalar(level);
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      position.push(Math.cos(a) * r, Math.sin(a) * r, -z);
      color.push(c.r, c.g, c.b);
    }
  }
  for (let j = 0; j + 1 < rings.length; j++)
    for (let i = 0; i < sides; i++) {
      const [a, b] = [j * sides + i, j * sides + ((i + 1) % sides)];
      index.push(a, b, a + sides, b, b + sides, a + sides);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(color), 3));
  g.setIndex(index);
  return g;
}

export const light = (map: Texture | null = null) => new MeshBasicMaterial({ map, vertexColors: true, blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false, fog: false });
export const glow = (map: Texture, color: string) => new Sprite(new SpriteMaterial({ map, color, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false, fog: false }));
