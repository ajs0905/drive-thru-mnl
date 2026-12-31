/** A line along a street: smooth, and measured from its start. Everything on a street is placed by (s, o): meters along it, meters to its left. */
export type P = [number, number];
export const dist = (a: P, b: P) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const lerp = (a: P, b: P, t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const turnOf = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
export const headingOf = (a: P, b: P) => Math.atan2(b[1] - a[1], b[0] - a[0]);

export class Line {
  readonly at: number[] = [0];
  readonly long: number;
  readonly p: P[];
  constructor(p: P[]) {
    this.p = p;
    for (let i = 1; i < p.length; i++) this.at.push(this.at[i - 1] + dist(p[i - 1], p[i]));
    this.long = this.at[this.at.length - 1];
  }
  private seg(s: number): number {
    let [lo, hi] = [1, this.p.length - 1];
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.at[m] < s) lo = m + 1; else hi = m; }
    return lo;
  }
  /** The way it runs at a corner is the middle of both sides', so edges are mitered. */
  private corner(i: number): { h: number; k: number } {
    const p = this.p;
    if (i <= 0) return { h: headingOf(p[0], p[1]), k: 1 };
    if (i >= p.length - 1) return { h: headingOf(p[i - 1], p[i]), k: 1 };
    const [a, b] = [headingOf(p[i - 1], p[i]), headingOf(p[i], p[i + 1])];
    const t = turnOf(a, b);
    return { h: a + t / 2, k: Math.min(1.5, 1 / Math.max(0.3, Math.cos(t / 2))) };
  }
  heading(s: number): number {
    const i = this.seg(s);
    return headingOf(this.p[i - 1], this.p[i]);
  }
  point(s: number, o = 0): P {
    const i = this.seg(Math.max(0, Math.min(this.long, s)));
    const [a, b] = [this.p[i - 1], this.p[i]];
    const l = this.at[i] - this.at[i - 1] || 1;
    const t = (s - this.at[i - 1]) / l;
    const q = lerp(a, b, t);
    if (!o) return q;
    if (t <= 0 || t >= 1) { const h = headingOf(a, b); return [q[0] - Math.sin(h) * o, q[1] + Math.cos(h) * o]; }
    const [u, v] = [this.corner(i - 1), this.corner(i)];
    const side = (c: { h: number; k: number }, at: P): P => [at[0] - Math.sin(c.h) * o * c.k, at[1] + Math.cos(c.h) * o * c.k];
    return lerp(side(u, a), side(v, b), t);
  }
  /** Stations with every bend point in between. */
  stations(a: number, b: number, step = 12): number[] {
    const out = [a];
    for (const s of this.at) if (s > a + 0.05 && s < b - 0.05) out.push(s);
    out.push(b);
    const all: number[] = [a];
    for (let i = 1; i < out.length; i++) { const n = Math.ceil((out[i] - out[i - 1]) / step); for (let k = 1; k <= n; k++) all.push(out[i - 1] + ((out[i] - out[i - 1]) * k) / n); }
    return all;
  }
  /** The nearest spot on it. `near`: on a line that comes past the same place twice, the time around this station. */
  find(q: P, near?: number): { s: number; o: number; d: number } {
    let best = { s: 0, o: 0, d: Infinity };
    let least = Infinity;
    for (let i = 1; i < this.p.length; i++) {
      const [a, b] = [this.p[i - 1], this.p[i]];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2));
      const d = Math.hypot(a[0] + dx * t - q[0], a[1] + dy * t - q[1]);
      const cost = near === undefined ? d : d + 0.1 * Math.abs(this.at[i - 1] + t * Math.sqrt(l2) - near);
      if (cost < least) least = cost;
      else continue;
      best = { s: this.at[i - 1] + t * Math.sqrt(l2), o: Math.sign(dx * (q[1] - a[1]) - dy * (q[0] - a[0])) * d, d };
    }
    return best;
  }
}

/** Without the points nearer than `tol` to a straight line past them (Douglas-Peucker). */
export function simplify(p: P[], tol: number): P[] {
  if (p.length < 3) return p;
  let [worst, at] = [0, 0];
  const [a, b] = [p[0], p[p.length - 1]];
  const l2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
  for (let i = 1; i < p.length - 1; i++) {
    const t = l2 ? Math.max(0, Math.min(1, ((p[i][0] - a[0]) * (b[0] - a[0]) + (p[i][1] - a[1]) * (b[1] - a[1])) / l2)) : 0;
    const d = dist(p[i], lerp(a, b, t));
    if (d > worst) [worst, at] = [d, i];
  }
  return worst <= tol ? [a, b] : [...simplify(p.slice(0, at + 1), tol).slice(0, -1), ...simplify(p.slice(at), tol)];
}

/** Straights joined by arcs: every corner becomes the biggest arc there's room for (up to `most` m radius), so the way it runs never jumps. The arc passes at most `off` m from the corner, unless that makes it tighter than a car can take. `step`: how many degrees it turns at a point; any more and a dash in a curve looks bent. */
export function rounded(p: P[], most: number, step = 1.5, off = 2.5): P[] {
  if (p.length < 3) return p;
  const out: P[] = [p[0]];
  const n = p.length - 1;
  const push = (q: P) => { if (dist(out[out.length - 1], q) > 0.05) out.push(q); };
  for (let i = 1; i < n; i++) {
    const [a, b, c] = [p[i - 1], p[i], p[i + 1]];
    const t = turnOf(headingOf(a, b), headingOf(b, c));
    if (Math.abs(t) < 0.004) { push(b); continue; }
    const k = Math.tan(Math.abs(t) / 2);
    const [la, lc] = [dist(a, b) * (i === 1 ? 0.92 : 0.5), dist(b, c) * (i === n - 1 ? 0.92 : 0.5)];
    const cut = 1 / Math.cos(Math.min(Math.abs(t), 2.8) / 2) - 1;
    const T = Math.min(la, lc, Math.min(most, Math.max(14, off / cut)) * k);
    const r = T / k;
    const from = lerp(b, a, T / dist(a, b));
    const h = headingOf(a, b);
    const sg = Math.sign(t);
    const mid: P = [from[0] - Math.sin(h) * r * sg, from[1] + Math.cos(h) * r * sg];
    // Fine enough to look round; not so fine that saving them to the centimeter bends the pieces.
    const by = (deg: number) => Math.max(1, Math.ceil((Math.abs(t) * 180) / (deg * Math.PI)));
    const m = Math.max(by(4), Math.min(by(step), Math.floor(r * Math.abs(t))));
    for (let j = 0; j <= m; j++) { const g = h + (t * j) / m; push([mid[0] + Math.sin(g) * r * sg, mid[1] - Math.cos(g) * r * sg]); }
  }
  push(p[n]);
  return out;
}

export const smooth = (t: number) => { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x); };

/** A line without tiny zigzags: drawn with a width, those would stick out as spikes. */
/** An open line without the crumbs in its first and last half meter, where it was cut off. `corner`: from the first sharp corner that close to an end on, too. */
export function neatEnds(l: P[], corner = 0): P[] {
  if (l.length < 3 || dist(l[0], l[l.length - 1]) < 0.02) return l;
  const one = (q: P[]): P[] => {
    let s = 0;
    for (let i = 1; corner && i < q.length - 1; i++) {
      s += dist(q[i - 1], q[i]);
      if (s > corner) break;
      if (Math.abs(turnOf(headingOf(q[i - 1], q[i]), headingOf(q[i], q[i + 1]))) > 0.9) return q.slice(i);
    }
    let k = 1;
    while (k < q.length - 1 && dist(q[0], q[k]) < 0.5) k++;
    return [q[0], ...q.slice(k)];
  };
  return one(one(l).slice().reverse()).slice().reverse();
}
export function withoutCrumbs(l: P[]): P[] {
  let p = l;
  for (let more = true; more; ) {
    more = false;
    for (let i = 1; i < p.length - 1; i++) {
      const [a, b, c] = [p[i - 1], p[i], p[i + 1]];
      const least = Math.min(dist(a, b), dist(b, c));
      if (least > 0.3) continue;
      const turn = Math.abs(turnOf(headingOf(a, b), headingOf(b, c)));
      const off = Math.abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / (dist(a, c) || 1);
      if (least < 0.02 || (turn > 0.5 && off < 0.12)) { p = [...p.slice(0, i), ...p.slice(i + 1)]; more = true; i--; }
    }
  }
  return p;
}
