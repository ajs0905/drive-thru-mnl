/**
 * Materials for roads, walls and slopes, painted by code: a color picture and a height
 * picture each; the bumps come from the height. All of them share one broad noise over the world,
 * so a tile never shows as a tile.
 */
import { CanvasTexture, DoubleSide, MeshLambertMaterial, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, Vector2, type Material } from 'three';
import type { Mat } from '../geometry/civilTiles';
import { groundMaterial } from './groundMaterial';
import { LOOK_UNIFORM } from './look';
import { canvas, clouds, gray, grit, picture, road, specks, type G, type Spec } from './asphalt';

/** Rain that ran down from the top: thin gray streaks, longest where they started wet. */
function streaks(g: G, r: () => number, w: number, h: number, n: number, dark: string, long: [number, number], top = 0) {
  for (let i = 0; i < n; i++) {
    const [x, s, l] = [r() * w, 3 + r() * 20, h * (long[0] + r() * (long[1] - long[0]))];
    for (const o of [0, x + s > w ? -w : 0]) { const d = g.createLinearGradient(0, top, 0, top + l); d.addColorStop(0, dark); d.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = d; g.beginPath(); g.moveTo(x + o - s / 2, top); g.lineTo(x + o + s / 2, top); g.lineTo(x + o + s * 0.16, top + l); g.lineTo(x + o - s * 0.16, top + l); g.fill(); }
  }
}
const SPECS = {
  /** A tall wall of cast panels, base to top in one tile: slim joints, small drain holes, streaks from the top, moss at its foot. */
  wall: { w: 2048, h: 1536, seed: 4, bump: 1.5, rough: 0.9, broad: 0.13, paint: (g, z, r, w, h) => {
    g.fillStyle = '#b5b4ae'; g.fillRect(0, 0, w, h);
    z.fillStyle = gray(150); z.fillRect(0, 0, w, h);
    const [cols, rows] = [4, 6];
    const [pw, ph] = [w / cols, h / rows];
    for (let j = 0; j < rows; j++) for (let i = 0; i <= cols; i++) {
      const x = i * pw - (j % 2 ? pw / 2 : 0);
      const v = (((i % cols) * 7 + j * 5) % 9) / 9;
      g.fillStyle = v > 0.5 ? `rgba(255,255,250,${(v - 0.5) * 0.15})` : `rgba(70,72,72,${(0.5 - v) * 0.17})`; g.fillRect(x, j * ph, pw, ph);
      // The joint, soft shoulders on the panel.
      z.strokeStyle = gray(120); z.lineWidth = 15; z.strokeRect(x, j * ph, pw, ph);
      z.strokeStyle = gray(40); z.lineWidth = 6; z.strokeRect(x, j * ph, pw, ph);
      g.strokeStyle = 'rgba(74,74,70,0.62)'; g.lineWidth = 4.5; g.strokeRect(x, j * ph, pw, ph);
      g.strokeStyle = 'rgba(236,236,228,0.3)'; g.lineWidth = 2; g.strokeRect(x + 5, j * ph + 5, pw - 10, ph - 10);
      if (j % 2 === 0 && j) for (const o of [0]) { const [cx, cy] = [x + pw / 2 + o, j * ph + ph * 0.72]; for (const [c, k] of [[g, 'rgba(38,38,36,0.95)'], [z, gray(10)]] as const) { c.fillStyle = k; c.beginPath(); c.arc(cx, cy, 8.5, 0, 7); c.fill(); } const d = g.createLinearGradient(0, cy, 0, cy + ph * 1.1); d.addColorStop(0, 'rgba(70,64,52,0.5)'); d.addColorStop(1, 'rgba(70,64,52,0)'); g.fillStyle = d; g.fillRect(cx - 7, cy, 14, ph * 1.1); }
    }
    clouds(g, r, w, h, 40, [60, 260], (v) => (v > 0.5 ? ['rgba(240,238,228,0.14)', 'rgba(240,238,228,0)'] : ['rgba(96,98,94,0.15)', 'rgba(96,98,94,0)']));
    streaks(g, r, w, h, 74, 'rgba(58,58,54,0.36)', [0.1, 0.62]);
    grit(g, z, r, w, h, 9, 12);
    const foot = g.createLinearGradient(0, h, 0, h * 0.82); foot.addColorStop(0, 'rgba(70,74,50,0.62)'); foot.addColorStop(0.5, 'rgba(84,88,66,0.24)'); foot.addColorStop(1, 'rgba(84,88,66,0)'); g.fillStyle = foot; g.fillRect(0, h * 0.8, w, h * 0.2);
    clouds(g, r, w, h * 0.12, 0, [1, 2], () => ['', '']);
    for (let i = 0; i < 26; i++) { const [x, y, q] = [r() * w, h - r() * h * 0.12, 24 + r() * 70]; const d = g.createRadialGradient(x, y, 0, x, y, q); d.addColorStop(0, 'rgba(84,92,62,0.24)'); d.addColorStop(1, 'rgba(76,88,48,0)'); g.fillStyle = d; g.fillRect(x - q, y - q, q * 2, q * 2); }
  } },
  /** Concrete poured on site: faint board lines, tie holes, streaks. */
  cast: { w: 1024, h: 1024, seed: 9, bump: 0.8, rough: 0.88, broad: 0.13, paint: (g, z, r, w, h) => {
    g.fillStyle = '#c0bfb8'; g.fillRect(0, 0, w, h);
    z.fillStyle = gray(140); z.fillRect(0, 0, w, h);
    for (let i = 0; i < 5; i++) { const y = (i * h) / 5; g.fillStyle = 'rgba(90,90,86,0.22)'; g.fillRect(0, y, w, 2.5); z.fillStyle = gray(104); z.fillRect(0, y - 1, w, 4); }
    for (const x of [0, w / 2]) { g.fillStyle = 'rgba(90,90,86,0.26)'; g.fillRect(x, 0, 3, h); z.fillStyle = gray(98); z.fillRect(x - 1, 0, 5, h); }
    clouds(g, r, w, h, 34, [50, 210], (v) => (v > 0.45 ? ['rgba(246,245,238,0.1)', 'rgba(246,245,238,0)'] : ['rgba(104,104,98,0.08)', 'rgba(104,104,98,0)']));
    grit(g, z, r, w, h, 10, 12);
  } },
  grass: { w: 1024, h: 1024, seed: 12, bump: 0.75, rough: 1, broad: 0.26, paint: (g, z, r, w, h) => {
    g.fillStyle = '#69823f'; g.fillRect(0, 0, w, h);
    z.fillStyle = gray(90); z.fillRect(0, 0, w, h);
    clouds(g, r, w, h, 60, [40, 170], (v) => (v > 0.6 ? ['rgba(148,156,72,0.34)', 'rgba(148,156,72,0)'] : v > 0.3 ? ['rgba(56,84,36,0.42)', 'rgba(56,84,36,0)'] : ['rgba(122,104,66,0.2)', 'rgba(122,104,66,0)']));
    // Blades, clump by clump.
    const tones = ['#5a7734', '#6f8a41', '#7f9749', '#627f39', '#8d9d52', '#566f32'];
    for (let i = 0; i < 26000; i++) {
      const [x, y, a, l] = [r() * w, r() * h, -Math.PI / 2 + (r() - 0.5) * 2.2, 5 + r() * 11];
      const v = r();
      for (const [c, k, t] of [[g, tones[Math.floor(v * 6)], 1.5], [z, gray(70 + v * 120), 2]] as const) { c.strokeStyle = k; c.lineWidth = t; c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + Math.cos(a) * l * 0.5, y + Math.sin(a) * l * 0.6, x + Math.cos(a + 0.4) * l, y + Math.sin(a + 0.4) * l); c.stroke(); }
    }
  } },
  dirt: { w: 1024, h: 1024, seed: 15, bump: 1.8, rough: 1, broad: 0.24, paint: (g, z, r, w, h) => {
    g.fillStyle = '#8c7050'; g.fillRect(0, 0, w, h);
    z.fillStyle = gray(110); z.fillRect(0, 0, w, h);
    clouds(g, r, w, h, 60, [30, 150], (v) => (v > 0.5 ? ['rgba(172,144,106,0.36)', 'rgba(172,144,106,0)'] : ['rgba(86,64,44,0.38)', 'rgba(86,64,44,0)']));
    clouds(z, r, w, h, 90, [14, 80], (v) => (v > 0.5 ? [gray(180, 0.4), gray(180, 0)] : [gray(50, 0.4), gray(50, 0)]));
    specks(g, r, w, h, 2600, 4.2, (v) => (v > 0.5 ? 'rgba(186,166,136,0.75)' : 'rgba(78,60,44,0.65)'));
    specks(z, r, w, h, 2600, 4.6, (v) => gray(v > 0.5 ? 215 : 70, 0.7));
  } },
  /** Sidewalks and level ground, plain as the city's (geometry/streets.ts): the color comes with the shape. */
  slab: { w: 512, h: 512, seed: 18, bump: 0.3, rough: 0.95, broad: 0.05, paint: (g, z, r, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); z.fillStyle = gray(128); z.fillRect(0, 0, w, h);
    clouds(g, r, w, h, 14, [60, 200], () => ['rgba(80,78,70,0.05)', 'rgba(80,78,70,0)']);
  } },
  /** Painted metal or plastic: nearly plain, small scuffs. */
  paint: { w: 512, h: 512, seed: 21, bump: 0.3, rough: 0.5, broad: 0.03, paint: (g, z, r, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h); z.fillStyle = gray(128); z.fillRect(0, 0, w, h);
    specks(g, r, w, h, 420, 1.6, (v) => (v > 0.4 ? 'rgba(120,120,116,0.2)' : 'rgba(60,58,54,0.22)'));
  } },
  /** Plastered walls of small houses. */
  plaster: { w: 1024, h: 1024, seed: 24, bump: 0.7, rough: 0.95, broad: 0.1, paint: (g, z, r, w, h) => {
    g.fillStyle = '#efede6'; g.fillRect(0, 0, w, h); z.fillStyle = gray(128); z.fillRect(0, 0, w, h);
    clouds(g, r, w, h, 40, [40, 200], (v) => (v > 0.5 ? ['rgba(255,255,255,0.3)', 'rgba(255,255,255,0)'] : ['rgba(150,144,130,0.22)', 'rgba(150,144,130,0)']));
    grit(g, z, r, w, h, 7, 16);
  } },
} satisfies Record<string, Spec>;

/** One-way roads by their number of lanes and width: the wheel tracks of each lane, no lines (geometry/c5Lanes.ts paints those). */
const oneWay = (width: number, lanes: number, seed: number): Spec => {
  const lane = (width - 1.5) / lanes;
  const mid = Array.from({ length: lanes }, (_, i) => 0.75 + lane * (i + 0.5));
  return road({ width, seed, lanes: mid });
};
const ROADS = {
  /** Asphalt with nothing painted on it: junctions and merges. */
  tar: road({ width: 12, seed: 43, lanes: [] }),
  r5: oneWay(19.92, 5, 31),
  r3: oneWay(12.24, 3, 33),
  r2: oneWay(8.4, 2, 35),
  r1: oneWay(4.4, 1, 37),
} satisfies Record<string, Spec>;

const FLAT = new Set<Mat>(['tar', 'r5', 'r3', 'r2', 'r1', 'slab', 'dirt']);
/** The lines share the paint's picture. */
const ALL: Record<Exclude<Mat, 'line'>, Spec> = { ...SPECS, ...ROADS };
/** The city's streets are drawn a little towards the camera (scene/roadMaterial.ts); a line that runs out onto them has to be too, or it sinks into them. */
const LINE = { vertexColors: true, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };

function normals(z: G, w: number, h: number, k: number) {
  const d = z.getImageData(0, 0, w, h).data;
  const { c, g } = canvas(w, h);
  const out = g.createImageData(w, h);
  const at = (x: number, y: number) => d[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [dx, dy] = [(at(x - 1, y) - at(x + 1, y)) * k * 2, (at(x, y - 1) - at(x, y + 1)) * k * 2];
    const l = 1 / Math.hypot(dx, dy, 1);
    const i = (y * w + x) * 4;
    out.data[i] = (dx * l * 0.5 + 0.5) * 255; out.data[i + 1] = (-dy * l * 0.5 + 0.5) * 255; out.data[i + 2] = (l * 0.5 + 0.5) * 255; out.data[i + 3] = 255;
  }
  g.putImageData(out, 0, 0);
  return c;
}
const NOISE = `
float cvNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(lookHash(i), lookHash(i + vec2(1.0, 0.0)), f.x), mix(lookHash(i + vec2(0.0, 1.0)), lookHash(i + vec2(1.0, 1.0)), f.x), f.y); }
float cvBroad(vec3 p) { vec2 q = p.xz + p.y * vec2(0.7, 0.3); return cvNoise(q * 0.045) * 0.5 + cvNoise(q * 0.16 + 9.0) * 0.32 + cvNoise(q * 0.55 + 31.0) * 0.18; }`;

export type WorksDetail = 'full' | 'half' | 'plain';

/**
 * The materials: `full` for High. On Medium (`half`) and Low (`plain`) they're the city's own
 * ground material with a smaller picture on it (it brings its own damp and puddles) and no
 * bumps, which cost too much there on a road that fills the screen.
 */
export function civilMaterials(anisotropy: number, detail: WorksDetail): Record<Mat, Material> {
  const k = detail === 'full' ? 1 : detail === 'half' ? 0.5 : 0.375;
  const rough = detail === 'full';
  const made = Object.fromEntries((Object.entries(ALL) as [Mat, Spec][]).map(([name, s]) => {
    const { color, height: b } = picture(s, k, rough);
    const tex = (c: HTMLCanvasElement) => { const t = new CanvasTexture(c); t.wrapS = t.wrapT = RepeatWrapping; t.anisotropy = anisotropy; return t; };
    const map = tex(color);
    map.colorSpace = SRGBColorSpace;
    if (!rough) return [name, groundMaterial(new MeshLambertMaterial({ map, vertexColors: true, side: DoubleSide }))];
    const bump = { normalMap: tex(normals(b.g, b.c.width, b.c.height, 1.6)), normalScale: new Vector2(s.bump ?? 1, s.bump ?? 1) };
    // What lies flat is the city's ground on High too, so rain, puddles and the light in them are the same down here.
    if (FLAT.has(name)) return [name, groundMaterial(new MeshLambertMaterial({ map, ...bump, vertexColors: true, side: DoubleSide }))];
    const m = new MeshStandardMaterial({ map, ...bump, roughness: s.rough ?? 0.9, vertexColors: true, side: DoubleSide });
    m.userData.broad = s.broad ?? 0.12;
    return [name, m];
  })) as unknown as Record<Mat, MeshStandardMaterial>;
  // The lines are part of the ground too: lamps, headlights and rain fall on them as on the asphalt round them and the city's own lines.
  made.line = groundMaterial(new MeshLambertMaterial({ map: made.paint.map, ...LINE })) as unknown as MeshStandardMaterial;
  if (!rough) return made;
  for (const [name, m] of Object.entries(made) as [Mat, MeshStandardMaterial][]) {
    if (FLAT.has(name) || name === 'line') continue;
    const soil = name === 'grass';
    m.onBeforeCompile = (q) => {
      q.uniforms.look = LOOK_UNIFORM;
      if (soil) { q.uniforms.dirtMap = { value: made.dirt.map }; q.vertexShader = q.vertexShader.replace('#include <common>', '#include <common>\nattribute float soil;\nvarying float vSoil;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSoil = soil;'); }
      // `lookHash` comes in with the fog's chunk.
      q.fragmentShader = q.fragmentShader.replace('void main() {', `${soil ? 'uniform sampler2D dirtMap;\nvarying float vSoil;' : ''}${NOISE}\nvoid main() {`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 cvAt = vLookDir + cameraPosition;
        float cvN = cvBroad(cvAt);
        ${soil ? `diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.3, 1.16, 0.74), smoothstep(0.42, 0.72, cvN) * 0.6);
        float cvS = smoothstep(0.38, 0.6, vSoil + (cvNoise(cvAt.xz * 0.9) - 0.5) * 0.5 + (cvNoise(cvAt.xz * 3.1) - 0.5) * 0.25);
        diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(dirtMap, vMapUv * 1.28).rgb * vColor.rgb, cvS);` : ''}
        diffuseColor.rgb *= 1.0 + (cvN - 0.5) * 2.0 * ${(m.userData.broad as number).toFixed(3)};
        // Rain: darker, and shinier (not grass: it soaks it up).
        float cvWet = lookWetAt(length(vLookDir));
        diffuseColor.rgb *= 1.0 - 0.36 * cvWet;`)
        .replace('#include <roughnessmap_fragment>', soil ? '#include <roughnessmap_fragment>' : '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.42), cvWet);');
    };
    m.customProgramCacheKey = () => `civil-${name}`;
  }
  return made;
}
