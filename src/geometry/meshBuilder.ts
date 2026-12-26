/**
 * Accumulates flat-shaded triangles (position, normal, color) into growable
 * typed arrays, so a whole layer of the city becomes ONE geometry / draw call.
 *
 * Everything here is in three.js space: x east, y up, z south (map y -> -z).
 *
 * With `hills`, what's added is laid over the real ground (geometry/hills.ts): every point is lifted by
 * the ground's height there, and triangles are cut in two until no straight edge strays from it by more than
 * that (m).
 */
import { hill, HILLS, hillAt } from './hills';

export type Vec3 = [number, number, number];
export type Vec4 = [number, number, number, number];
export type RGB = [number, number, number];

class FloatList {
  data: Float32Array;
  length = 0;
  constructor(initial = 1024) {
    this.data = new Float32Array(initial);
  }
  push3(a: number, b: number, c: number) {
    this.reserve(3);
    this.data[this.length++] = a;
    this.data[this.length++] = b;
    this.data[this.length++] = c;
  }
  push4(v: Vec4) {
    this.reserve(4);
    for (let i = 0; i < 4; i++) this.data[this.length++] = v[i];
  }
  private reserve(n: number) {
    if (this.length + n > this.data.length) {
      const next = new Float32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
  }
  toArray(): Float32Array {
    return this.data.slice(0, this.length);
  }
}

/** How long an edge is across the ground (m, near enough). */
const across = (a: Vec3, b: Vec3) => Math.abs(b[0] - a[0]) + Math.abs(b[2] - a[2]);

const NO_AUX: [Vec4, Vec4, Vec4] = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];

export interface BuilderOptions {
  aux?: boolean;
  /** Laid over the hills, straying from them by at most this much (m)... */
  hills?: number;
  /** ...in here (map coordinates); farther out by `LOOSE` times that. */
  near?: (x: number, y: number) => boolean;
}
const LOOSE = 8;

export class MeshBuilder {
  private pos = new FloatList();
  private nrm = new FloatList();
  private col = new FloatList();
  /** Optional extra vec4 per vertex (road markings use it for u, v, half width, style). */
  private aux: FloatList | null;

  /** How far an edge may stray from the ground (m). 0: this mesh isn't laid over it. */
  private readonly hills: number;
  /** Where it has to be that close; anywhere else (seen from afar only) `LOOSE` times as far will do. */
  private readonly near?: (x: number, y: number) => boolean;
  /** Set while something that stands level is added (a building): the height of its floor. */
  level: number | null = null;
  /** With it: walls starting at `base` reach this far down past it, to the ground on the low side (m). */
  foot: { base: number; drop: number } | null = null;

  constructor(opts: BuilderOptions = {}) {
    this.hills = opts.hills ?? 0;
    this.near = opts.near;
    this.aux = opts.aux ? new FloatList() : null;
  }

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  get triangleCount(): number {
    return this.vertexCount / 3;
  }

  /** Adds one triangle. Vertices must be counter-clockwise when seen from the side the normal points to. */
  triangle(a: Vec3, b: Vec3, c: Vec3, n: Vec3, color: RGB, aux: [Vec4, Vec4, Vec4] = NO_AUX) {
    if (this.hills && HILLS.on && this.level === null) return this.laid(a, b, c, hillAt(a[0], -a[2]), hillAt(b[0], -b[2]), hillAt(c[0], -c[2]), n, color, aux);
    const up = this.level ?? 0;
    for (const v of [a, b, c]) {
      this.pos.push3(v[0], v[1] + up, v[2]);
      this.nrm.push3(n[0], n[1], n[2]);
      this.col.push3(color[0], color[1], color[2]);
    }
    if (this.aux) for (const x of aux) this.aux.push4(x);
  }

  /** A triangle over the hills, cut in two until every edge follows the ground. Whether an edge is cut goes by its two ends alone, so what meets along it stays joined. */
  private laid(a: Vec3, b: Vec3, c: Vec3, ha: number, hb: number, hc: number, n: Vec3, color: RGB, aux: [Vec4, Vec4, Vec4], ab = this.strays(a, b, ha, hb), bc = this.strays(b, c, hb, hc), ca = this.strays(c, a, hc, ha), deep = 0): void {
    // The longest of those that stray (0: it doesn't). Never without end: slivers inside a triangle could go on for ever.
    if (deep < 16 && (ab > 0 || bc > 0 || ca > 0)) {
      if (bc > ab && bc >= ca) return this.laid(b, c, a, hb, hc, ha, n, color, [aux[1], aux[2], aux[0]], bc, ca, ab, deep);
      if (ca > ab && ca > bc) return this.laid(c, a, b, hc, ha, hb, n, color, [aux[2], aux[0], aux[1]], ca, ab, bc, deep);
      const m: Vec3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      const hm = hillAt(m[0], -m[2]);
      const x = this.aux ? (aux[0].map((v, i) => (v + aux[1][i]) / 2) as Vec4) : aux[0];
      const mc = this.strays(m, c, hm, hc);
      this.laid(a, m, c, ha, hm, hc, n, color, [aux[0], x, aux[2]], this.strays(a, m, ha, hm), mc, ca, deep + 1);
      this.laid(m, b, c, hm, hb, hc, n, color, [x, aux[1], aux[2]], this.strays(m, b, hm, hb), bc, mc, deep + 1);
      return;
    }
    for (const v of [a, b, c]) {
      const g = hill(v[0], -v[2]);
      this.pos.push3(v[0], v[1] + g.h, v[2]);
      // Turned with the slope: flat ground leans, walls stay upright.
      const [x, z] = [n[0] - g.east * n[1], n[2] + g.north * n[1]];
      const l = 1 / Math.hypot(x, n[1], z);
      this.nrm.push3(x * l, n[1] * l, z * l);
      this.col.push3(color[0], color[1], color[2]);
    }
    if (this.aux) for (const x of aux) this.aux.push4(x);
  }

  /** The length of an edge that strays from the ground more than this mesh may, or 0. */
  private strays(a: Vec3, b: Vec3, ha: number, hb: number): number {
    const long = across(a, b);
    if (long < 5) return 0;
    // Long ones also a quarter of the way in from both ends: the ground can cross a straight line in the middle.
    const off = (k: number) => Math.abs(hillAt(a[0] + (b[0] - a[0]) * k, -a[2] - (b[2] - a[2]) * k) - ha - (hb - ha) * k);
    const most = this.near && !this.near((a[0] + b[0]) / 2, -(a[2] + b[2]) / 2) ? this.hills * LOOSE : this.hills;
    return off(0.5) > most || (long > 20 && (off(0.25) > most || off(0.75) > most)) ? long : 0;
  }

  build(): { position: Float32Array; normal: Float32Array; color: Float32Array; aux?: Float32Array } {
    const out = { position: this.pos.toArray(), normal: this.nrm.toArray(), color: this.col.toArray() };
    return this.aux ? { ...out, aux: this.aux.toArray() } : out;
  }
}

/** Map space [x, y] at height h -> three.js [x, h, -y]. */
export const to3 = (x: number, y: number, h: number): Vec3 => [x, h, -y];

/** Geometric normal of a triangle (right-hand rule, counter-clockwise front). */
export function triangleNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const n: Vec3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const len = Math.hypot(n[0], n[1], n[2]) || 1;
  return [n[0] / len, n[1] / len, n[2] / len];
}

export function hexToRgb(hex: string): RGB {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** sRGB (what color pickers show) -> linear (what lighting math and vertex colors expect). */
export function srgbToLinear([r, g, b]: RGB): RGB {
  const f = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return [f(r), f(g), f(b)];
}

export function shade(c: RGB, f: number): RGB {
  return [Math.min(1, c[0] * f), Math.min(1, c[1] * f), Math.min(1, c[2] * f)];
}
