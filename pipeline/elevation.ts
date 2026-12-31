/**
 * Road heights: raises flyovers and footbridges and builds ramps up to them.
 *
 * OSM only says "this way is a bridge on layer 1". It doesn't say how high, or where
 * the slope is. The rules here:
 *
 *  1. Roads are connected where they share a point (same OSM node -> same coordinates),
 *     within their own network: a footbridge node that sits on a road (a common OSM
 *     shortcut) doesn't lift the road, or the other way round.
 *  2. A chain of connected bridge ways is raised only if some part of it crosses over
 *     another road. Small bridges over creeks stay at ground level.
 *  3. Raised decks sit at layer x 7 m (drivable) or layer x 6 m (footbridges).
 *  4. Where a deck meets a ground road ("attachment"), the ground road becomes the
 *     ramp: it climbs from 0 to deck height over up to 130 m, stopping early at the
 *     first junction so side streets aren't lifted. Where that leaves it too short, the
 *     last of the climb goes onto the bridge, as far as it still clears what's under it.
 *     For footbridges only stairs can be the ramp; a sidewalk never rises to meet a
 *     footbridge.
 *  5. A ramp never rises inside another road's lanes: wherever its surface overlaps a
 *     ground road (a gore where it splits from a frontage road, a main road running
 *     close alongside, a street passing under), it's either still at ground level or
 *     already high enough to pass over (`RAMP_OVER`). The climb is shortened until that
 *     holds.
 *  6. If there's no room for a ramp on the ground side (a junction right at the foot
 *     of the bridge, or a long gore), the bridge itself slopes down instead.
 *
 * A road ramp climbs evenly between a long soft bottom and a round top (`climb`): only a
 * fast car leaves the ground there, a little. Points every few meters keep it a curve.
 * Stairs and footbridges follow a smoothstep.
 */
import type { Point, Road } from '../src/map/types';
import { distanceToSegment } from '../src/geometry/polygon';
import { SegmentGrid, segmentsCross } from '../src/geometry/spatialGrid';

export const DECK_HEIGHT = { drive: 7, walk: 6 } as const;
/**
 * Ramp lengths (m): up to `length`; at least `min`, or `hardMin` when the bridge can't
 * take the slope either. `onBridge`: the most of a climb that goes onto the bridge.
 */
export const RAMP = {
  drive: { length: 130, min: 45, hardMin: 25, onBridge: 70 },
  walk: { length: 20, min: 3, hardMin: 3, onBridge: 0 },
} as const;
/** Height (m) at which a ramp clears a road it overlaps: deck underside about 2.8 m up (rule 5). */
export const RAMP_OVER = 4;
/** The same for a climb that goes on over the bridge: a truck still fits under it. */
const BRIDGE_OVER = 5.4;
/** The soft bottom of a road ramp (m, or this share of a short one), the radius (m) of its round top, and a point every so many meters. */
const CURVE = { foot: 32, share: 0.35, top: 110, step: 6 } as const;
/** Ribbons closer than this (m) don't count as overlapping (edges just touching). */
const OVERLAP_SLACK = 0.3;
/** Longest stretch (m) a sloping bridge stays at ground level before climbing (rule 5). */
const MAX_FLAT = 150;

type Net = 'drive' | 'walk';
const netOf = (r: Road): Net => (r.cls === 'path' ? 'walk' : 'drive');
const keyOf = (p: Point) => `${p[0]},${p[1]}`;
/** Height keys are per network (see rule 1). */
const zKey = (net: Net, p: Point) => `${net}:${keyOf(p)}`;
const smooth = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};
/** How high (m) a road ramp is `d` meters up its climb of `h` over `length` m: soft at the foot, even, round at the top. */
export function climb(d: number, h: number, length: number): number {
  if (d <= 0) return 0;
  if (d >= length) return h;
  const foot = Math.min(CURVE.foot, length * CURVE.share);
  let slope = h / (length - foot / 2);
  let top = 0;
  for (let i = 0; i < 6; i++) {
    top = Math.min(CURVE.top * slope, length * 0.3);
    slope = h / (length - foot / 2 - top / 2);
  }
  if (d < foot) return (slope * d * d) / (2 * foot);
  if (d > length - top) return h - (slope * (length - d) ** 2) / (2 * top);
  return slope * (d - foot / 2);
}
const dist = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** A road is a candidate for raising if OSM puts it above ground and it isn't a tunnel. */
export const isRaisedCandidate = (r: Road) => !r.tunnel && (r.bridge === true || (r.layer ?? 0) > 0);

interface Insert {
  seg: number; // segment index (between points seg and seg+1)
  t: number; // 0..1 from points[seg]
  z: number;
}

interface Step {
  road: number;
  from: number; // point index
  to: number; // point index (from +/- 1)
  d0: number;
  d1: number;
}

export interface ElevationStats {
  raisedRoads: number;
  rampsOnGround: number;
  rampsOnBridge: number;
  /** Ramps whose climb was moved to stay out of another road's lanes (rule 5). */
  goresKeptLow: number;
  /** Ramps that still overlap another road's lanes: no way to avoid it found. */
  overlapsLeft: number;
  bridgesLeftAtGround: number;
}

export function elevateRoads(input: Road[]): { roads: Road[]; stats: ElevationStats } {
  const roads = input.map((r) => ({ ...r, points: r.points }));

  // Node index per network: node key -> list of [road, point index].
  const at = { drive: new Map<string, [number, number][]>(), walk: new Map<string, [number, number][]>() };
  roads.forEach((r, ri) =>
    r.points.forEach((p, pi) => {
      const m = at[netOf(r)];
      const k = keyOf(p);
      const list = m.get(k);
      if (list) list.push([ri, pi]);
      else m.set(k, [[ri, pi]]);
    }),
  );

  const neighbors = (net: Net, k: string): Set<string> => {
    const s = new Set<string>();
    for (const [ri, pi] of at[net].get(k) ?? []) {
      const pts = roads[ri].points;
      if (pi > 0) s.add(keyOf(pts[pi - 1]));
      if (pi < pts.length - 1) s.add(keyOf(pts[pi + 1]));
    }
    return s;
  };

  // --- 2. Which bridge chains actually pass over a road? -----------------------------
  const candidate = roads.map(isRaisedCandidate);
  const parent = roads.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (const net of ['drive', 'walk'] as Net[]) {
    for (const list of at[net].values()) {
      const cands = list.map(([ri]) => ri).filter((ri) => candidate[ri]);
      for (let i = 1; i < cands.length; i++) parent[find(cands[i])] = find(cands[0]);
    }
  }

  const grid = new SegmentGrid<number>(40);
  roads.forEach((r, ri) => {
    if (candidate[ri]) return;
    for (let i = 0; i < r.points.length - 1; i++) grid.insert(r.points[i], r.points[i + 1], ri);
  });
  const crossesRoad = new Set<number>(); // component roots
  roads.forEach((r, ri) => {
    if (!candidate[ri]) return;
    for (let i = 0; i < r.points.length - 1; i++) {
      const [a, b] = [r.points[i], r.points[i + 1]];
      if (grid.query(a, b).some((e) => segmentsCross(a, b, e.a, e.b))) {
        crossesRoad.add(find(ri));
        return;
      }
    }
  });

  const raised = roads.map((_, ri) => candidate[ri] && crossesRoad.has(find(ri)));
  const deck = (r: Road) => Math.max(1, r.layer ?? 1) * DECK_HEIGHT[netOf(r)];

  // --- 3. Decks -----------------------------------------------------------------------
  const nodeZ = new Map<string, number>();
  const nodeCap = new Map<string, number>(); // lowered by bridge-side ramps
  const raisedNode = new Set<string>();
  roads.forEach((r, ri) => {
    if (!raised[ri]) return;
    const h = deck(r);
    for (const p of r.points) {
      const k = zKey(netOf(r), p);
      raisedNode.add(k);
      nodeZ.set(k, Math.max(nodeZ.get(k) ?? 0, h));
    }
  });

  const inserts = roads.map((): Insert[] => []);

  /**
   * Walks from a point along one road in one direction and keeps going through
   * plain joins (nodes with exactly 2 neighbors) into the next road, up to maxDist.
   * Stops at junctions, dead ends, or when the road type (raised or not) changes.
   */
  function walk(
    net: Net,
    startRoad: number,
    startIdx: number,
    dir: 1 | -1,
    maxDist: number,
    wantRaised: boolean,
    allow: (r: Road) => boolean = () => true,
  ): Step[] {
    const steps: Step[] = [];
    const seen = new Set<string>([keyOf(roads[startRoad].points[startIdx])]);
    let ri = startRoad;
    let i = startIdx;
    let d = 0;
    for (;;) {
      const pts = roads[ri].points;
      const j = i + dir;
      if (j < 0 || j >= pts.length) {
        // End of this way: continue into the next way if this is a plain join.
        const k = keyOf(pts[i]);
        if (neighbors(net, k).size !== 2) break;
        const next = (at[net].get(k) ?? []).find(([r2]) => r2 !== ri && raised[r2] === wantRaised && allow(roads[r2]));
        if (!next) break;
        const [r2, i2] = next;
        const len = roads[r2].points.length;
        // The next way must start or end here; anything else would be a junction.
        if (i2 !== 0 && i2 !== len - 1) break;
        ri = r2;
        i = i2;
        dir = i2 === 0 ? 1 : -1;
        continue;
      }
      const k = keyOf(pts[j]);
      if (seen.has(k)) break;
      seen.add(k);
      const len = dist(pts[i], pts[j]);
      steps.push({ road: ri, from: i, to: j, d0: d, d1: d + len });
      d += len;
      if (d >= maxDist) break;
      // A junction in the middle of a way also ends the walk.
      if (neighbors(net, k).size > 2) break;
      i = j;
    }
    return steps;
  }

  /** Adds ramp sample points inside the walked segments at the given distances. */
  function sample(steps: Step[], distances: number[], zAt: (d: number) => number) {
    for (const s of steps) {
      for (const target of distances) {
        if (target <= s.d0 + 0.5 || target >= s.d1 - 0.5) continue;
        const f = (target - s.d0) / (s.d1 - s.d0);
        const seg = Math.min(s.from, s.to);
        inserts[s.road].push({ seg, t: s.from < s.to ? f : 1 - f, z: zAt(target) });
      }
    }
  }

  // Ground drive roads, for rule 5.
  const groundGrid = new SegmentGrid<number>(40);
  roads.forEach((r, ri) => {
    if (raised[ri] || netOf(r) !== 'drive') return;
    for (let i = 0; i < r.points.length - 1; i++) groundGrid.insert(r.points[i], r.points[i + 1], ri);
  });

  /**
   * Distances (every 2 m from the walk's start) where a ramp's or sloping bridge's
   * surface overlaps another ground road (rule 5). `crossing` when that road passes
   * under it, not alongside.
   */
  function overlaps(steps: Step[]): { d: number; crossing: boolean }[] {
    const own = new Set(steps.map((s) => s.road));
    const out: { d: number; crossing: boolean }[] = [];
    for (const s of steps) {
      const r = roads[s.road];
      const [a, b] = [r.points[s.from], r.points[s.to]];
      for (let d = Math.ceil(s.d0 / 2) * 2; d <= s.d1; d += 2) {
        const t = (d - s.d0) / Math.max(1e-9, s.d1 - s.d0);
        const p: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const reach = r.w / 2 + 15;
        const hits = groundGrid
          .query([p[0] - reach, p[1] - reach], [p[0] + reach, p[1] + reach])
          .filter((e) => !own.has(e.item) && distanceToSegment(p, e.a, e.b) < (r.w + roads[e.item].w) / 2 - OVERLAP_SLACK);
        if (hits.length) out.push({ d, crossing: hits.some((e) => segmentsCross(a, b, e.a, e.b)) });
      }
    }
    return out;
  }

  const stats: ElevationStats = { raisedRoads: raised.filter(Boolean).length, rampsOnGround: 0, rampsOnBridge: 0, bridgesLeftAtGround: 0, goresKeptLow: 0, overlapsLeft: 0 };
  stats.bridgesLeftAtGround = candidate.filter((c, i) => c && !raised[i]).length;

  // --- 4 & 5. Ramps at each attachment ---------------------------------------------------
  for (const net of ['drive', 'walk'] as Net[]) {
    const { length: R, min: MIN, hardMin: HARD_MIN, onBridge: ON_BRIDGE } = RAMP[net];
    /** Height `d` meters up a climb of `h` over `L` meters. */
    const up = (d: number, h: number, L: number) => (net === 'drive' ? climb(d, h, L) : h * smooth(d / L));
    /** Where points go along a climb of `L` meters. */
    const stops = (L: number) => (net === 'drive' ? Array.from({ length: Math.ceil(L / CURVE.step) }, (_, i, n = Math.ceil(L / CURVE.step)) => (L * (i + 1)) / n) : [L / 4, L / 2, (3 * L) / 4, L]);
    for (const [k, list] of at[net]) {
      const zk = `${net}:${k}`;
      if (!raisedNode.has(zk)) continue;
      // Walkways come down by stairs, not by lifting the sidewalk they connect to.
      const canRamp = (r: Road) => net === 'drive' || r.highway === 'steps';
      const groundHere = list.filter(([ri]) => !raised[ri]);
      const rampable = groundHere.filter(([ri]) => canRamp(roads[ri]));
      const raisedHere = list.filter(([ri]) => raised[ri]);
      if (groundHere.length === 0 || raisedHere.length === 0) continue;
      const h = nodeZ.get(zk) ?? 0;

      // Try the ground side: every ground direction leaving this node.
      const plainJoin = neighbors(net, k).size === 2;
      const groundWalks: Step[][] = [];
      if (plainJoin && rampable.length === groundHere.length) {
        for (const [ri, pi] of rampable) {
          const len = roads[ri].points.length;
          if (pi > 0) groundWalks.push(walk(net, ri, pi, -1, R, false, canRamp));
          if (pi < len - 1) groundWalks.push(walk(net, ri, pi, 1, R, false, canRamp));
        }
      }
      // Room to climb: up to the first junction (the full room), and shortened so the
      // ramp is at ground or clear overhead wherever it overlaps another road (rule 5).
      const fullRoom = groundWalks.length ? Math.min(...groundWalks.map((w) => (w.length ? Math.min(w[w.length - 1].d1, R) : 0))) : 0;
      const shortRoom = (w: Step[]) => {
        let L = w.length ? Math.min(w[w.length - 1].d1, R) : 0;
        if (net !== 'drive') return L;
        const over = overlaps(w);
        while (L >= HARD_MIN && over.some(({ d }) => d < L && up(L - d, h, L) < RAMP_OVER)) L -= 1;
        return L;
      };
      const room = groundWalks.length ? Math.min(...groundWalks.map(shortRoom)) : 0;

      // The bridge-side slope (rule 6), staying at ground for the first `g` meters where
      // that keeps it out of a road it overlaps (rule 5). `ok` when that fully works.
      const bridgeSlopes = raisedHere.flatMap(([ri, pi]) => {
        const dirs: (1 | -1)[] = [];
        if (pi > 0) dirs.push(-1);
        if (pi < roads[ri].points.length - 1) dirs.push(1);
        return dirs.map((dir) => {
          const steps = walk(net, ri, pi, dir, R + MAX_FLAT, true);
          const over = net === 'drive' ? overlaps(steps) : [];
          const zFrom = (g: number) => (d: number) => round2(up(d - g, h, R));
          // Roads alongside: at ground or clear overhead. Roads it crosses: always clear
          // overhead (staying flat across them would turn the flyover into a crossing).
          const clear = (g: number) => !over.some(({ d, crossing }) => (crossing || d > g) && zFrom(g)(d) < RAMP_OVER);
          let g = 0;
          while (g < MAX_FLAT && !clear(g)) g += 1;
          return { steps, g, ok: clear(g) };
        });
      });

      // Prefer a gentle ground ramp that stays out of other lanes, then a bridge slope
      // that does, then a steeper ground ramp that does, then the full ground ramp (some
      // overlap is better than a low deck over a road), and last the plain bridge slope.
      const bridgeOk = bridgeSlopes.every((b) => b.ok);
      const plan =
        plainJoin && room >= MIN
          ? { ground: room }
          : bridgeOk
            ? { ground: 0 }
            : plainJoin && room >= HARD_MIN
              ? { ground: room }
              : plainJoin && fullRoom >= HARD_MIN
                ? { ground: fullRoom }
                : { ground: 0 };
      if (plan.ground > 0) {
        const L = plan.ground;
        if (L < fullRoom) stats.goresKeptLow++;
        if (L === fullRoom && room < HARD_MIN) stats.overlapsLeft++;
        // Too short to be gentle: the last of the climb goes onto the bridge.
        let on = 0;
        const [bridge] = bridgeSlopes;
        if (net === 'drive' && L < R && bridgeSlopes.length === 1) {
          const { steps } = bridge;
          on = Math.min(ON_BRIDGE, R - L, 0.45 * (steps.length ? steps[steps.length - 1].d1 : 0));
          // Only what passes under it counts: a street alongside ends at the ramp's wall (roads/surface.ts).
          const under = overlaps(steps).filter((o) => o.crossing);
          const fits = (b: number) => !under.some(({ d }) => d < b && climb(L + d, h, L + b) < BRIDGE_OVER);
          while (on > 0 && !fits(on)) on -= 1;
          on = Math.max(0, on);
          if (on > 0) {
            const zOn = (d: number) => round2(climb(L + d, h, L + on));
            nodeCap.set(zk, Math.min(nodeCap.get(zk) ?? Infinity, zOn(0)));
            for (const s of steps) {
              const pk = zKey(net, roads[s.road].points[s.to]);
              nodeCap.set(pk, Math.min(nodeCap.get(pk) ?? Infinity, zOn(s.d1)));
            }
            sample(steps, stops(on), zOn);
          }
        }
        const zAt = (d: number) => round2(up(L - d, h, L + on));
        for (const steps of groundWalks) {
          for (const s of steps) {
            const pk = zKey(net, roads[s.road].points[s.to]);
            nodeZ.set(pk, Math.max(nodeZ.get(pk) ?? 0, zAt(s.d1)));
          }
          sample(steps, stops(L), zAt);
        }
        stats.rampsOnGround++;
      } else {
        // No room on the ground: slope the bridge down to this node instead.
        nodeCap.set(zk, 0);
        for (const b of bridgeSlopes) {
          const g = bridgeOk ? b.g : 0;
          if (g > 0) stats.goresKeptLow++;
          const zAt = (d: number) => round2(up(d - g, h, R));
          for (const s of b.steps) {
            const pk = zKey(net, roads[s.road].points[s.to]);
            nodeCap.set(pk, Math.min(nodeCap.get(pk) ?? Infinity, zAt(s.d1)));
          }
          sample(b.steps, [g, ...stops(R).map((d) => g + d)], zAt);
        }
        stats.rampsOnBridge++;
      }
    }
  }

  // --- Rebuild roads with heights and inserted ramp points --------------------------------
  const zOf = (net: Net, p: Point) => {
    const k = zKey(net, p);
    return Math.min(nodeZ.get(k) ?? 0, nodeCap.get(k) ?? Infinity);
  };

  const out = roads.map((r, ri) => {
    const ins = inserts[ri].sort((a, b) => a.seg - b.seg || a.t - b.t);
    const points: Point[] = [];
    const z: number[] = [];
    let n = 0;
    for (let i = 0; i < r.points.length; i++) {
      points.push(r.points[i]);
      z.push(zOf(netOf(r), r.points[i]));
      while (n < ins.length && ins[n].seg === i) {
        const { t } = ins[n];
        const [a, b] = [r.points[i], r.points[i + 1]];
        const p: Point = [round2(a[0] + (b[0] - a[0]) * t), round2(a[1] + (b[1] - a[1]) * t)];
        const prev = points[points.length - 1];
        if (dist(prev, p) > 0.3 && dist(p, b) > 0.3) {
          points.push(p);
          z.push(ins[n].z);
        }
        n++;
      }
    }
    const { z: _old, ...rest } = r;
    return z.some((v) => v > 0) ? { ...rest, points, z } : { ...rest, points };
  });

  return { roads: out, stats };
}
