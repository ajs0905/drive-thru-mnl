/** Worn asphalt and the brushes it's painted with: a color picture and a height picture. C5, the flyovers (scene/roadMaterial.ts) and the rest of the road works (civilMaterials.ts) share it. */
export type G = CanvasRenderingContext2D;
export const rand = (seed: number) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
export const canvas = (w: number, h: number) => { const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); return { c, g: c.getContext('2d', { willReadFrequently: true })! }; };

export interface Spec { w: number; h: number; seed: number; paint: (g: G, z: G, r: () => number, w: number, h: number) => void; bump?: number; rough?: number; broad?: number }

/** Speckle over the whole picture: `n` dots of up to `s` px, light or dark; drawn again across the edges, so it tiles. */
export function specks(g: G, r: () => number, w: number, h: number, n: number, s: number, color: (v: number) => string) {
  for (let i = 0; i < n; i++) {
    const [x, y, q] = [r() * w, r() * h, 0.4 + r() * s];
    g.fillStyle = color(r());
    for (const [a, b] of [[0, 0], [x < s ? w : x > w - s ? -w : 0, 0], [0, y < s ? h : y > h - s ? -h : 0]]) { g.beginPath(); g.arc(x + a, y + b, q, 0, 7); g.fill(); if (!a && !b) continue; }
  }
}
/** Soft blotches. */
export function clouds(g: G, r: () => number, w: number, h: number, n: number, s: [number, number], color: (v: number) => [string, string]) {
  for (let i = 0; i < n; i++) {
    const [x, y, q] = [r() * w, r() * h, s[0] + r() * (s[1] - s[0])];
    const [a, b] = color(r());
    for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) {
      if (x + dx + q < 0 || x + dx - q > w || y + dy + q < 0 || y + dy - q > h) continue;
      const d = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, q);
      d.addColorStop(0, a); d.addColorStop(1, b);
      g.fillStyle = d;
      g.fillRect(x + dx - q, y + dy - q, q * 2, q * 2);
    }
  }
}
/** Fine grain, a different value for every dot of the picture. */
export function grit(g: G, z: G, r: () => number, _w: number, _h: number, a = 17, b = 34) {
  for (const [c, k] of [[g, a], [z, b]] as const) { if (!k) continue; const { width, height } = c.canvas; const d = c.getImageData(0, 0, width, height); for (let i = 0; i < d.data.length; i += 4) { const v = (r() + r() - 1) * k; d.data[i] += v; d.data[i + 1] += v; d.data[i + 2] += v; } c.putImageData(d, 0, 0); }
}
export const gray = (v: number, a = 1) => `rgba(${v | 0},${v | 0},${v | 0},${a})`;

/** `lanes`: the middle of each, for its wheel tracks. */
export interface RoadPaint { width: number; lanes: number[]; seed: number }
/** A whole road across: u along it (40 m), v from its left edge to its right one. Even asphalt with soft wheel tracks and dust along the curbs, no patches or cracks; no lines (geometry/c5Lanes.ts). */
export const road = (q: RoadPaint): Spec => ({
  w: 2048, h: Math.min(1024, Math.round((q.width * 51.2) / 2) * 2), seed: q.seed, bump: 0.55, rough: 0.94, broad: 0.15,
  paint: (g, z, r, w, h) => {
    const my = h / q.width;
    g.fillStyle = '#5b5e62'; g.fillRect(0, 0, w, h);
    z.fillStyle = gray(128); z.fillRect(0, 0, w, h);
    // Wheel tracks: smoother and a bit lighter, a dark drip line between them.
    for (const lane of q.lanes) for (const [o, s, c] of [[-0.82, 0.42, 'rgba(120,122,122,0.09)'], [0.82, 0.42, 'rgba(120,122,122,0.09)'], [0, 0.4, 'rgba(26,27,29,0.1)']] as const) {
      const y = (lane + o) * my;
      const d = g.createLinearGradient(0, y - s * 1.7 * my, 0, y + s * 1.7 * my);
      d.addColorStop(0, 'rgba(0,0,0,0)'); d.addColorStop(0.5, c); d.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = d; g.fillRect(0, y - s * 1.7 * my, w, s * 3.4 * my);
    }
    clouds(g, r, w, h, 26, [40, 190], (v) => (v > 0.5 ? ['rgba(110,112,110,0.08)', 'rgba(110,112,110,0)'] : ['rgba(24,25,28,0.08)', 'rgba(24,25,28,0)']));
    grit(g, z, r, w, h);
    specks(g, r, w, h, 9000, 0.5, (v) => (v > 0.5 ? gray(150, 0.16) : gray(18, 0.2)));
    // Dust and damp along both edges.
    if (q.lanes.length) for (const s of [0, 1]) { const d = g.createLinearGradient(0, s ? h : 0, 0, s ? h - 0.75 * my : 0.75 * my); d.addColorStop(0, 'rgba(116,104,84,0.38)'); d.addColorStop(0.35, 'rgba(98,90,76,0.18)'); d.addColorStop(1, 'rgba(98,90,76,0)'); g.fillStyle = d; g.fillRect(0, s ? h - 0.75 * my : 0, w, 0.75 * my); }
  },
});

/** Plain asphalt, 40 by 12 m, without C5's wheel tracks: for the flyovers and where a street runs into C5. */
export const WORN: Spec = road({ width: 12, seed: 47, lanes: [] });
/** Paints a picture `k` times its size. */
export function picture(s: Spec, k: number, bumps = false) {
  const size = (q: number) => Math.round((q * k) / 4) * 4;
  // Painted at its size, so half the size is a quarter of the work.
  const [a, b] = [canvas(size(s.w), size(s.h)), canvas(bumps ? size(s.w) : 4, bumps ? size(s.h) : 4)];
  a.g.scale(size(s.w) / s.w, size(s.h) / s.h);
  b.g.scale(b.c.width / s.w, b.c.height / s.h);
  s.paint(a.g, b.g, rand(s.seed), s.w, s.h);
  return { color: a.c, height: b };
}
