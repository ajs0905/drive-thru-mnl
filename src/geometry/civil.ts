/**
 * Road works: shapes swept along a path, so they follow any bend or slope. Points are map
 * points with a height; every surface carries its size in meters for the textures
 * (scene/civilMaterials.ts).
 */
import { TILE, type Mat } from './civilTiles';
import { hexToRgb, srgbToLinear, type RGB } from './meshBuilder';

export type P3 = [number, number, number];
export type P2 = [number, number];
export type Solid = 'road' | 'curb' | 'wall' | 'rail' | 'post';
interface Buf { p: number[]; n: number[]; uv: number[]; c: number[]; soil: number[] }
/** Which picture a road of this width gets: by its lanes. */
const roadMat = (w: number): Mat => (w > 17 ? 'r5' : w > 11 ? 'r3' : w > 5.5 ? 'r2' : 'r1');
const cache = new Map<string, RGB>();
export const rgb = (hex: string): RGB => { let c = cache.get(hex); if (!c) cache.set(hex, (c = srgbToLinear(hexToRgb(hex)))); return c; };
const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: P3): P3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const seeded = (seed: number) => { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

/** A path without the points that lie within `tol` m of the line between their neighbors: straight pieces cost next to nothing. */
export function thin(path: P3[], tol = 0.03): P3[] {
  if (path.length < 3) return path;
  const keep = new Set([0, path.length - 1]);
  const cut = (i: number, j: number) => {
    const [a, b] = [path[i], path[j]];
    const d = sub(b, a);
    const l = d[0] ** 2 + d[1] ** 2 + d[2] ** 2 || 1;
    let [far, at] = [tol, -1];
    for (let k = i + 1; k < j; k++) { const e = sub(path[k], a); const t = (e[0] * d[0] + e[1] * d[1] + e[2] * d[2]) / l; const o = Math.hypot(e[0] - d[0] * t, e[1] - d[1] * t, e[2] - d[2] * t); if (o > far) [far, at] = [o, k]; }
    if (at > 0) { keep.add(at); cut(i, at); cut(at, j); }
  };
  cut(0, path.length - 1);
  return path.filter((_, i) => keep.has(i));
}

export interface SweepOptions { color?: string | ((k: number, i: number) => string); /** Closed all round (a beam) or open (a road); `under`: closed but for the side it stands on, from its last point to its first. */ closed?: boolean | 'under'; /** v runs 0 to 1 over the profile, whatever its size (the tall wall). */ fit?: boolean; from?: number; caps?: boolean; /** Bends in the profile sharper than this stay sharp. */ crease?: number }

export class Civil {
  bufs = new Map<Mat, Buf>();
  triangles = 0;
  /** How far (m) a swept path may cut its bends. */
  tolerance = 0.03;
  /** What a car meets, three.js space, nine numbers a triangle: `road` to drive on, `curb` what lies a curb higher (curbs, sidewalks, islands), `wall` to scrape along, `rail` the same for a parapet's side along a road, that only stops what comes from its front, `post` the rest (columns, a roof from below). */
  solids: Record<Solid, number[]> = { road: [], curb: [], wall: [], rail: [], post: [] };
  private into: { kind: Solid; lift: number; only: boolean } | null = null;
  /** Everything `f` draws is solid too, `lift` m lower than it's drawn (layers of paint and asphalt are one road to a wheel); `only`: and not drawn. */
  solid(kind: Solid, f: () => void, lift = 0, only = false) { const was = this.into; this.into = { kind, lift, only }; f(); this.into = was; }
  /** Set to build in a frame of its own (along a road, say): where each point goes. */
  place: ((p: P3) => P3) | null = null;
  private buf(m: Mat): Buf { let b = this.bufs.get(m); if (!b) this.bufs.set(m, (b = { p: [], n: [], uv: [], c: [], soil: [] })); return b; }
  tri(m: Mat, p: [P3, P3, P3], uv: [P2, P2, P2], color: RGB | [RGB, RGB, RGB] = [1, 1, 1], n?: [P3, P3, P3], soil: P3 = [0, 0, 0]) {
    if (this.place) {
      const at = this.place;
      if (n) n = n.map((q, i) => { const o = at(p[i]); return unit(sub(at([p[i][0] + q[0] * 0.02, p[i][1] + q[1] * 0.02, p[i][2] + q[2] * 0.02]), o)); }) as [P3, P3, P3];
      p = p.map(at) as [P3, P3, P3];
    }
    if (this.into) {
      const list = this.solids[this.into.kind];
      let s = p;
      if (this.into.kind === 'rail' && n) { const f = cross(sub(p[1], p[0]), sub(p[2], p[0])); if (f[0] * n[0][0] + f[1] * n[0][1] + f[2] * n[0][2] < 0) s = [p[0], p[2], p[1]]; }
      for (const q of s) list.push(q[0], q[2] - this.into.lift, -q[1]);
      if (this.into.only) return;
    }
    const f = unit(cross(sub(p[1], p[0]), sub(p[2], p[0])));
    if (!Number.isFinite(f[0])) return;
    // Grass lies the same way everywhere, so one piece runs on into the next and nothing gets stretched along a bend.
    if (m === 'grass' && Math.abs(f[2]) > 0.5) uv = p.map((q): P2 => [q[0], q[1]]) as [P2, P2, P2];
    // Materials show both sides, and turn the normal on the back one: the corners must go round the way the normals point.
    if (n && f[0] * (n[0][0] + n[1][0] + n[2][0]) + f[1] * (n[0][1] + n[1][1] + n[2][1]) + f[2] * (n[0][2] + n[1][2] + n[2][2]) < 0) {
      p = [p[0], p[2], p[1]]; uv = [uv[0], uv[2], uv[1]]; n = [n[0], n[2], n[1]]; soil = [soil[0], soil[2], soil[1]];
      if (Array.isArray(color[0])) color = [color[0], color[2], color[1]] as [RGB, RGB, RGB];
    }
    const b = this.buf(m);
    const [tu, tv] = TILE[m];
    const each = Array.isArray(color[0]);
    for (let i = 0; i < 3; i++) {
      const q = n ? n[i] : f;
      b.p.push(p[i][0], p[i][2], -p[i][1]);
      b.n.push(q[0], q[2], -q[1]);
      b.uv.push(uv[i][0] / tu, uv[i][1] / tv);
      b.c.push(...((each ? color[i] : color) as RGB));
      b.soil.push(soil[i]);
    }
    this.triangles++;
  }
  quad(m: Mat, a: P3, b: P3, c: P3, d: P3, uv: [P2, P2, P2, P2], color: RGB = [1, 1, 1], n?: [P3, P3, P3, P3]) {
    this.tri(m, [a, b, c], [uv[0], uv[1], uv[2]], color, n && [n[0], n[1], n[2]]);
    this.tri(m, [a, c, d], [uv[0], uv[2], uv[3]], color, n && [n[0], n[2], n[3]]);
  }
  /** Distance along the path at each point, and the way it goes there. */
  static frame(path: P3[]) {
    const at = [0];
    for (let i = 1; i < path.length; i++) at.push(at[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1], path[i][2] - path[i - 1][2]));
    const right = path.map((_, i): P2 => { const [a, b] = [path[Math.max(0, i - 1)], path[Math.min(path.length - 1, i + 1)]]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; });
    return { at, right };
  }
  /** Sweeps a profile (meters to the right of the path, meters up) along it. */
  sweep(m: Mat, line: P3[], profile: P2[], o: SweepOptions = {}) {
    const path = thin(line, this.tolerance);
    const { at, right } = Civil.frame(path);
    const pr = o.closed === true ? [...profile, profile[0]] : profile;
    const v = [0];
    for (let k = 1; k < pr.length; k++) v.push(v[k - 1] + Math.hypot(pr[k][0] - pr[k - 1][0], pr[k][1] - pr[k - 1][1]));
    const total = v[v.length - 1] || 1;
    // Which way round the profile runs decides which side is out.
    const area = profile.reduce((s, p, i) => { const q = profile[(i + 1) % profile.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);
    const out = o.closed ? (area > 0 ? 1 : -1) : 1;
    const flat = pr.slice(1).map((q, k): P2 => { const p = pr[k]; const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [((q[1] - p[1]) / l) * out, (-(q[0] - p[0]) / l) * out]; });
    const lim = Math.cos(((o.crease ?? 40) * Math.PI) / 180);
    const nAt = (k: number, end: 0 | 1): P2 => {
      const own = flat[k];
      const j = end ? (k + 1 < flat.length ? k + 1 : o.closed ? 0 : -1) : k > 0 ? k - 1 : o.closed ? flat.length - 1 : -1;
      if (j < 0 || flat[j][0] * own[0] + flat[j][1] * own[1] < lim) return own;
      const s: P2 = [own[0] + flat[j][0], own[1] + flat[j][1]];
      const l = Math.hypot(...s) || 1;
      return [s[0] / l, s[1] / l];
    };
    const point = (i: number, p: P2): P3 => [path[i][0] + right[i][0] * p[0], path[i][1] + right[i][1] * p[0], path[i][2] + p[1]];
    const dir = (i: number, n: P2): P3 => [right[i][0] * n[0], right[i][1] * n[0], n[1]];
    const u0 = o.from ?? 0;
    for (let i = 0; i + 1 < path.length; i++) for (let k = 0; k + 1 < pr.length; k++) {
      const c = rgb(typeof o.color === 'function' ? o.color(k, i) : o.color ?? '#ffffff');
      const [a, b] = [v[k], v[k + 1]].map((q) => (o.fit ? q / total : q));
      const [n0, n1] = [nAt(k, 0), nAt(k, 1)];
      this.quad(m, point(i, pr[k]), point(i + 1, pr[k]), point(i + 1, pr[k + 1]), point(i, pr[k + 1]), [[u0 + at[i], a], [u0 + at[i + 1], a], [u0 + at[i + 1], b], [u0 + at[i], b]], c, [dir(i, n0), dir(i + 1, n0), dir(i + 1, n1), dir(i, n1)]);
    }
    if (o.closed && o.caps !== false) for (const i of [0, path.length - 1]) for (let k = 1; k + 1 < profile.length; k++) {
      const t: [P2, P2, P2] = [profile[0], profile[k], profile[k + 1]];
      const c = rgb(typeof o.color === 'function' ? o.color(0, i) : o.color ?? '#ffffff');
      this.tri(m, t.map((p) => point(i, p)) as [P3, P3, P3], t, c);
    }
  }
  /** A surface between two lines of the same number of points: `a` on the right of the way they run, `b` on the left. */
  strip(m: Mat, a: P3[], b: P3[], o: { color?: string; fit?: boolean; from?: number; soil?: number; rows?: number; /** Seen from below. */ down?: boolean } = {}) {
    const c = rgb(o.color ?? '#ffffff');
    // A flat strip faces up, whichever line is given first.
    const m0 = Math.floor(a.length / 2);
    const flat = Math.hypot(a[m0][0] - b[m0][0], a[m0][1] - b[m0][1]) > Math.abs(a[m0][2] - b[m0][2]) * 1.5;
    const e = Math.min(m0 + 1, a.length - 1) === m0 ? m0 - 1 : m0 + 1;
    const turn = (a[e][0] - a[m0][0]) * (b[m0][1] - a[m0][1]) - (a[e][1] - a[m0][1]) * (b[m0][0] - a[m0][0]);
    if (flat && !o.down && turn * (e - m0) < 0) [a, b] = [b, a];
    let u = o.from ?? 0;
    for (let i = 0; i + 1 < a.length; i++) {
      const l = Math.hypot(a[i + 1][0] - a[i][0], a[i + 1][1] - a[i][1]);
      const v = [0, 1].map((k) => (o.fit ? 1 : Math.hypot(...sub(a[i + k], b[i + k]))));
      const n = Math.max(1, o.rows ?? 1);
      const mix = (p: P3, q: P3, t: number): P3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
      for (let k = 0; k < n; k++) {
        const [s, t] = [k / n, (k + 1) / n];
        const q = [mix(a[i], b[i], s), mix(a[i + 1], b[i + 1], s), mix(a[i + 1], b[i + 1], t), mix(a[i], b[i], t)];
        const w: P2[] = [[u, v[0] * s], [u + l, v[1] * s], [u + l, v[1] * t], [u, v[0] * t]];
        const d = o.soil ?? 0;
        this.tri(m, [q[0], q[1], q[2]], [w[0], w[1], w[2]], c, undefined, [d, d, d]);
        this.tri(m, [q[0], q[2], q[3]], [w[0], w[2], w[3]], c, undefined, [d, d, d]);
      }
      u += l;
    }
  }
  /**
   * A road from rows across it: the middle, the way to its right, how wide. The picture's v runs from the left edge
   * to the right one (`bare`: the plain asphalt instead).
   */
  roadway(row: { p: P3; n: P2; w: number; d: number; room?: number }[], from = 0, crown = 0.015, bare = false) {
    for (let i = 0; i + 1 < row.length; i++) for (const k of [0, 1]) {
      const [a, b] = [row[i], row[i + 1]];
      // One picture over a stretch where the width changes, the wider one's: its wheel tracks run together with the lanes.
      const m = bare ? 'tar' : roadMat(Math.max(a.w, b.w, row[i - 1]?.w ?? 0, row[i + 2]?.w ?? 0));
      const at = (r: (typeof row)[number], t: number): P3 => { const w = r.w + 2 * (r.room ?? 0); return [r.p[0] + r.n[0] * (t - 0.5) * w, r.p[1] + r.n[1] * (t - 0.5) * w, r.p[2] + (t === 0.5 ? crown : 0)]; };
      const v = (r: (typeof row)[number], t: number) => (m === 'tar' ? 6 - (t - 0.5) * r.w : (1 - t) * TILE[m][1]);
      const [s, t] = [k / 2, (k + 1) / 2];
      this.quad(m, at(a, t), at(b, t), at(b, s), at(a, s), [[from + a.d, v(a, t)], [from + b.d, v(b, t)], [from + b.d, v(b, s)], [from + a.d, v(a, s)]]);
    }
  }
  box(m: Mat, x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, color = '#ffffff', bevel = 0.02) {
    const b = Math.min(bevel, (x1 - x0) / 3, (y1 - y0) / 3);
    const ring = (e: number, z: number): P3[] => [[x0 + e, y0 + e, z], [x1 - e, y0 + e, z], [x1 - e, y1 - e, z], [x0 + e, y1 - e, z]];
    this.loft(m, [ring(0, z0), ring(0, z1 - b), ring(b, z1)], color, true, true);
  }
  /** Rings of the same number of points, one above the other. */
  loft(m: Mat, rings: P3[][], color = '#ffffff', top = true, bottom = false, smooth = false) {
    const c = rgb(color);
    const n = rings[0].length;
    const peri = [0];
    for (let i = 0; i < n; i++) { const [a, b] = [rings[0][i], rings[0][(i + 1) % n]]; peri.push(peri[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
    for (let j = 0; j + 1 < rings.length; j++) for (let i = 0; i < n; i++) {
      const k = (i + 1) % n;
      const [a, b, d, e] = [rings[j][i], rings[j][k], rings[j + 1][k], rings[j + 1][i]];
      const nr = (q: P3, r: P3[]): P3 => { const mid = r.reduce((s, p): P3 => [s[0] + p[0] / n, s[1] + p[1] / n, 0], [0, 0, 0] as P3); return unit([q[0] - mid[0], q[1] - mid[1], 0]); };
      const uv: [P2, P2, P2, P2] = [[peri[i], a[2]], [peri[i + 1], b[2]], [peri[i + 1], d[2]], [peri[i], e[2]]];
      this.quad(m, a, b, d, e, uv, c, smooth ? [nr(a, rings[j]), nr(b, rings[j]), nr(d, rings[j + 1]), nr(e, rings[j + 1])] : undefined);
    }
    for (const [on, r, up] of [[top, rings[rings.length - 1], 1], [bottom, rings[0], -1]] as const) if (on) for (let i = 1; i + 1 < n; i++) { const t = up > 0 ? [r[0], r[i], r[i + 1]] : [r[0], r[i + 1], r[i]]; this.tri(m, t as [P3, P3, P3], t.map((p): P2 => [p[0], p[1]]) as [P2, P2, P2], c); }
  }
  ring(x: number, y: number, z: number, r: number, n = 12, sy = 1): P3[] { return Array.from({ length: n }, (_, i): P3 => { const a = (i / n) * 2 * Math.PI; return [x + Math.cos(a) * r, y + Math.sin(a) * r * sy, z]; }); }
  pole(m: Mat, x: number, y: number, z0: number, z1: number, r0: number, r1 = r0, color = '#ffffff', n = 10) { this.loft(m, [this.ring(x, y, z0, r0, n), this.ring(x, y, z1, r1, n)], color, true, false, true); }
  /** A round bar between two points. */
  bar(m: Mat, a: P3, b: P3, r: number, color = '#ffffff', n = 6) {
    const d = unit(sub(b, a));
    const s = unit(Math.abs(d[2]) > 0.9 ? cross(d, [1, 0, 0]) : cross(d, [0, 0, 1]));
    const t = cross(s, d);
    const at = (p: P3, i: number): [P3, P3] => { const q = (i / n) * 2 * Math.PI; const o: P3 = [0, 1, 2].map((k) => s[k] * Math.cos(q) + t[k] * Math.sin(q)) as P3; return [[p[0] + o[0] * r, p[1] + o[1] * r, p[2] + o[2] * r], o]; };
    const l = Math.hypot(...sub(b, a));
    for (let i = 0; i < n; i++) { const [p0, n0] = at(a, i); const [p1, n1] = at(a, i + 1); const [q0] = at(b, i); const [q1] = at(b, i + 1); this.quad(m, p0, p1, q1, q0, [[i * r, 0], [(i + 1) * r, 0], [(i + 1) * r, l], [i * r, l]], rgb(color), [n0, n1, n1, n0]); }
  }
  /** A surface from a grid of points, smooth all over; `soil` 0 grass, 1 bare. */
  sheet(m: Mat, nx: number, ny: number, at: (i: number, j: number) => P3, soil: (p: P3) => number = () => 0, shadeOf: (p: P3) => number = () => 1) {
    const pt = Array.from({ length: nx + 1 }, (_, i) => Array.from({ length: ny + 1 }, (_, j) => at(i, j)));
    const nr = pt.map((col, i) => col.map((_, j): P3 => { const [a, b, c, d] = [pt[Math.max(0, i - 1)][j], pt[Math.min(nx, i + 1)][j], pt[i][Math.max(0, j - 1)], pt[i][Math.min(ny, j + 1)]]; const n = unit(cross(sub(b, a), sub(d, c))); return n[2] < 0 ? [-n[0], -n[1], -n[2]] : n; }));
    const v = pt.map((col) => { const o = [0]; for (let j = 1; j < col.length; j++) o.push(o[j - 1] + Math.hypot(...sub(col[j], col[j - 1]))); return o; });
    const col = (p: P3): RGB => { const s = shadeOf(p); return [s, s, s]; };
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      const q = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
      for (const t of [[0, 1, 2], [0, 2, 3]]) {
        const k = t.map((e) => q[e]);
        const ps = k.map(([a, b]) => pt[a][b]) as [P3, P3, P3];
        this.tri(m, ps, k.map(([a, b]): P2 => [pt[a][b][0], v[a][b]]) as [P2, P2, P2], ps.map(col) as [RGB, RGB, RGB], k.map(([a, b]) => nr[a][b]) as [P3, P3, P3], ps.map(soil) as P3);
      }
    }
  }
}
