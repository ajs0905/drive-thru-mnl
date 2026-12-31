/** Crossings that make sense where they are: none twice, none under a ramp too low to walk under, and no stripes under a flyover's pier. */
import type { Crossing, Pillar, Point, Road } from '../../src/map/types';

const ZEBRA = { headroom: 2.5, same: 2, room: 0.35, least: 1.6 };
const cm = (n: number) => Math.round(n * 100) / 100;
/** Along the street and across it, from the crossing's middle. */
const local = (c: Crossing, p: Point): [number, number] => [(p[0] - c.c[0]) * c.dir[0] + (p[1] - c.c[1]) * c.dir[1], -(p[0] - c.c[0]) * c.dir[1] + (p[1] - c.c[1]) * c.dir[0]];

export function sensible(crossings: Crossing[], roads: Road[]): Crossing[] {
  const raised = roads.filter((r) => r.z && !r.scenery);
  const covered = (c: Crossing) => Math.abs(c.z) < 0.1 && raised.some((r) => r.points.some((q, i) => {
    if (!i) return false;
    const p = r.points[i - 1];
    const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1])));
    for (let k = 0; k <= n; k++) {
      const z = r.z![i - 1] + ((r.z![i] - r.z![i - 1]) * k) / n;
      const [a, x] = local(c, [p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
      if (z > 0.05 && z < ZEBRA.headroom && Math.abs(a) < c.w / 2 + r.w / 2 && Math.abs(x) < c.half + 0.5) return true;
    }
    return false;
  }));
  const out: Crossing[] = [];
  for (const c of crossings) if (!covered(c) && !out.some((o) => Math.hypot(o.c[0] - c.c[0], o.c[1] - c.c[1]) < ZEBRA.same && Math.abs(o.dir[0] * c.dir[0] + o.dir[1] * c.dir[1]) > 0.9)) out.push(c);
  return out;
}

/** A crossing with a pier in it as the pieces beside the pier. */
export function roundPiers(crossings: Crossing[], pillars: Pillar[]): Crossing[] {
  return crossings.flatMap((c) => {
    if (Math.abs(c.z) > 0.1) return [c];
    const gaps = pillars.flatMap((p): [number, number][] => { const [a, x] = local(c, p.p); const r = (p.size / 2) * 1.2 + (p.curb ?? 0) + ZEBRA.room; return Math.abs(a) < c.w / 2 + r && Math.abs(x) < c.half + r ? [[x - r, x + r]] : []; }).sort((a, b) => a[0] - b[0]);
    if (!gaps.length) return [c];
    const out: Crossing[] = [];
    let from = -c.half;
    for (const [a, b] of [...gaps, [c.half, c.half] as [number, number]]) {
      if (a - from > ZEBRA.least) { const m = (a + from) / 2; out.push({ ...c, c: [cm(c.c[0] - c.dir[1] * m), cm(c.c[1] + c.dir[0] * m)], half: cm((a - from) / 2) }); }
      from = Math.max(from, b);
    }
    return out;
  });
}
