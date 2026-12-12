import { describe, expect, it } from 'vitest';
import bgc from '../../public/data/bgc.json?raw';
import type { MapData, Road } from '../map/types';
import { anchorPose, buildRoadGraph, type RoadGraph } from '../routing/graph';
import { internalEdge } from '../traffic/junctions';
import { CYCLE, Signals, type Lamp } from '../traffic/signals';
import { DamageTally } from './damage';
import { KAMOTE, postedLimit, stopLine, stopSignEdges, ViolationWatch, type KamoteCar, type KamoteWorld, type Violation, type ViolationKind } from './violations';

const DT = 1 / 60;

/** A road for the small test maps: straight from (x0, 0) to (x1, 0). */
function road(id: string, x0: number, x1: number, extra: Partial<Road> = {}): Road {
  return { id, highway: 'secondary', cls: 'major', w: 8, points: [[x0, 0], [x1, 0]], ...extra };
}

/** A world on `roads`, with every approach showing `lamp` and the given stop sign edges. */
function world(roads: Road[], lamp: () => Lamp | undefined = () => undefined, stopEdges = new Set<number>()): KamoteWorld & { graph: RoadGraph } {
  const graph = buildRoadGraph({ roads });
  return { graph, roads, signals: { edgeLamp: lamp }, stopEdges };
}

function car(p: [number, number], heading: number, kmh: number, extra: Partial<KamoteCar> = {}): KamoteCar {
  return { p, heading, height: 0, speed: kmh / 3.6, damage: 0, copHits: 0, ...extra };
}

/**
 * Drives along edge `edge` from s = `from` to `to` (backward when `to` < `from`, facing
 * the way it goes) at `kmh`, `side` m left of the centerline. Returns what it broke.
 */
function drive(watch: ViolationWatch, graph: RoadGraph, edge: number, from: number, to: number, kmh: number, side = 0, speed?: (s: number) => number): Violation[] {
  const found: Violation[] = [];
  const dir = Math.sign(to - from);
  for (let s = from; dir > 0 ? s <= to : s >= to; ) {
    const pose = anchorPose(graph, { edge, s });
    const heading = dir > 0 ? pose.heading : pose.heading + Math.PI;
    const left: [number, number] = [-Math.sin(pose.heading), Math.cos(pose.heading)];
    const v = speed ? speed(s) : kmh;
    found.push(...watch.step(car([pose.p[0] + left[0] * side, pose.p[1] + left[1] * side], heading, v, { height: pose.z }), DT));
    s += (dir * Math.max(v, 0.5)) / 3.6 * DT;
  }
  return found;
}

const kinds = (vs: Violation[]): ViolationKind[] => vs.map((v) => v.kind);

describe('red lights', () => {
  const roads = [road('a', 0, 200), road('b', 200, 400)];

  it('counts crossing the stop line on red, once', () => {
    const w = world(roads, () => 'red');
    expect(kinds(drive(new ViolationWatch(w), w.graph, 0, 100, 199, 40, -2))).toEqual(['red-light']);
  });

  it("doesn't count amber, green, or a car that stops before the line", () => {
    for (const lamp of ['amber', 'green'] as const) {
      const w = world(roads, () => lamp);
      expect(drive(new ViolationWatch(w), w.graph, 0, 100, 199, 40, -2)).toEqual([]);
    }
    const w = world(roads, () => 'red');
    const line = stopLine(w.graph.edges[0]);
    expect(drive(new ViolationWatch(w), w.graph, 0, 100, line - 1, 40, -2)).toEqual([]);
  });
});

describe('stop signs', () => {
  const roads = [road('a', 0, 200, { cls: 'minor', highway: 'residential' }), road('b', 200, 400, { cls: 'minor', highway: 'residential' })];

  it('counts rolling through without slowing down', () => {
    const w = world(roads, () => undefined, new Set([0]));
    expect(kinds(drive(new ViolationWatch(w), w.graph, 0, 100, 199, 30, -2))).toEqual(['stop-sign']);
  });

  it("doesn't count a car that slowed to a crawl before the line", () => {
    const w = world(roads, () => undefined, new Set([0]));
    const line = stopLine(w.graph.edges[0]);
    const slow = (s: number) => (s > line - 8 && s < line - 4 ? 5 : 30);
    expect(drive(new ViolationWatch(w), w.graph, 0, 100, 199, 30, -2, slow)).toEqual([]);
  });

  it('finds the approach a sign stands on: on its right-hand curb, facing the traffic coming at it', () => {
    const graph = buildRoadGraph({ roads });
    const e = graph.edges.findIndex((x) => x.road === 0 && x.forward); // eastbound, toward x = 200
    const line = stopLine(graph.edges[e]);
    // Eastbound traffic: its right is -y; a sign facing west turns its face (-sin rot, cos rot) to (-1, 0).
    const facingWest = Math.PI / 2;
    expect([...stopSignEdges(graph, [{ k: 'signstop', p: [line - 2, -4.5], rot: facingWest }])]).toEqual([e]);
    // On the left curb, or facing the other way: not this approach's.
    expect(stopSignEdges(graph, [{ k: 'signstop', p: [line - 2, 4.5], rot: facingWest }]).has(e)).toBe(false);
    expect(stopSignEdges(graph, [{ k: 'signstop', p: [line - 2, -4.5], rot: -facingWest }]).has(e)).toBe(false);
  });
});

describe('counterflow', () => {
  it('counts driving against a one-way after a second, once per stretch', () => {
    const w = world([road('a', 0, 300, { oneway: true })]);
    const watch = new ViolationWatch(w);
    expect(kinds(drive(watch, w.graph, 0, 250, 50, 30))).toEqual(['counterflow']);
    expect(drive(new ViolationWatch(w), w.graph, 0, 250, 245, 30)).toEqual([]); // under a second
    expect(drive(new ViolationWatch(w), w.graph, 0, 50, 250, 30)).toEqual([]); // the right way
  });

  it('counts the wrong side of a two-way road, not the right side or a narrow street', () => {
    const w = world([road('a', 0, 300)]);
    expect(kinds(drive(new ViolationWatch(w), w.graph, 0, 50, 250, 40, 2))).toEqual(['counterflow']);
    expect(drive(new ViolationWatch(w), w.graph, 0, 50, 250, 40, -2)).toEqual([]);
    const narrow = world([road('a', 0, 300, { w: 5, cls: 'minor', highway: 'residential' })]);
    expect(drive(new ViolationWatch(narrow), narrow.graph, 0, 50, 250, 40, 1.5)).toEqual([]);
  });

  it('counts again after the car has been back on the right side a while', () => {
    const w = world([road('a', 0, 600)]);
    const watch = new ViolationWatch(w);
    const found = [...drive(watch, w.graph, 0, 50, 150, 40, 2), ...drive(watch, w.graph, 0, 150, 150 + 3 * (40 / 3.6), 40, -2), ...drive(watch, w.graph, 0, 300, 400, 40, 2)];
    expect(kinds(found)).toEqual(['counterflow', 'counterflow']);
  });
});

describe('overspeeding', () => {
  const w = world([road('a', 0, 3000, { maxspeed: 40 })]);
  const steady = (watch: ViolationWatch, kmh: number, seconds: number) => {
    const found: Violation[] = [];
    for (let i = 0; i < seconds / DT; i++) found.push(...watch.step(car([100, -2], 0, kmh), DT));
    return found;
  };

  it('counts going over the free roam limit for a second, once per stretch', () => {
    const watch = new ViolationWatch(w);
    expect(steady(watch, KAMOTE.freeRoamKmh + 10, 0.5)).toEqual([]);
    expect(kinds(steady(watch, KAMOTE.freeRoamKmh + 10, 10))).toEqual(['speeding']);
    // Back under the limit, but not by much: still the same stretch.
    expect(steady(watch, KAMOTE.freeRoamKmh - 5, 5)).toEqual([]);
    expect(steady(watch, KAMOTE.freeRoamKmh + 10, 3)).toEqual([]);
    // Well under it for a while: the next one counts.
    expect(steady(watch, 50, 3)).toEqual([]);
    expect(kinds(steady(watch, KAMOTE.freeRoamKmh + 10, 3))).toEqual(['speeding']);
  });

  it('goes by the posted limit plus 10 while the cops are alerted', () => {
    const calm = new ViolationWatch(w);
    expect(steady(calm, 55, 3)).toEqual([]);
    const alerted = Object.assign(new ViolationWatch(w), { alerted: true });
    expect(kinds(steady(alerted, 55, 3))).toEqual(['speeding']);
    expect(steady(Object.assign(new ViolationWatch(w), { alerted: true }), 48, 3)).toEqual([]);
  });

  it('reads posted limits like the speed limit signs: the tag, or 60 on primary and trunk roads and 40 elsewhere', () => {
    expect(postedLimit({ highway: 'tertiary', maxspeed: 30 })).toBe(30);
    expect(postedLimit({ highway: 'primary' })).toBe(60);
    expect(postedLimit({ highway: 'trunk_link' })).toBe(60);
    expect(postedLimit({ highway: 'residential' })).toBe(40);
  });
});

describe('property damage and ramming', () => {
  const w = world([road('a', 0, 300)]);
  const at = (watch: ViolationWatch, seconds: number, extra: Partial<KamoteCar>) => {
    const found: Violation[] = [];
    for (let i = 0; i < seconds / DT; i++) found.push(...watch.step(car([100, -2], 0, 20, extra), DT));
    return found;
  };

  it('counts knocking things over, a spree as one, and not what was down before the watch began', () => {
    const watch = new ViolationWatch(w);
    expect(at(watch, 1, { damage: 4 })).toEqual([]);
    expect(kinds(at(watch, 0.5, { damage: 5 }))).toEqual(['property']);
    expect(at(watch, 1, { damage: 7 })).toEqual([]);
    expect(at(watch, KAMOTE.damageWindow + 0.5, { damage: 7 })).toEqual([]);
    expect(kinds(at(watch, 0.5, { damage: 8 }))).toEqual(['property']);
  });

  it('counts each hit on a cop that comes a while after the last', () => {
    const watch = new ViolationWatch(w);
    expect(at(watch, 0.5, { copHits: 0 })).toEqual([]);
    expect(kinds(at(watch, 0.5, { copHits: 1 }))).toEqual(['ramming']);
    expect(at(watch, 0.5, { copHits: 2 })).toEqual([]); // the same shove
    expect(at(watch, KAMOTE.ramWindow + 0.2, { copHits: 2 })).toEqual([]);
    expect(kinds(at(watch, 0.5, { copHits: 3 }))).toEqual(['ramming']);
  });

  it('counts hitting traffic or a parked car as reckless driving, a run of hits as one, and not hits from before the watch began', () => {
    const watch = new ViolationWatch(w);
    expect(at(watch, 0.5, { carHits: 2 })).toEqual([]);
    expect(kinds(at(watch, 0.5, { carHits: 3 }))).toEqual(['reckless']);
    expect(at(watch, 1, { carHits: 5 })).toEqual([]); // the same pile-up
    expect(at(watch, KAMOTE.carHitWindow + 0.5, { carHits: 5 })).toEqual([]);
    expect(kinds(at(watch, 0.5, { carHits: 6 }))).toEqual(['reckless']);
    // Cop hits stay ramming.
    expect(kinds(at(watch, 0.5, { carHits: 6, copHits: 1 }))).toEqual(['ramming']);
  });

  it("tallies pieces knocked over from the drive's lists, again once one is back on its spot", () => {
    const tally = new DamageTally([[3], []]);
    expect(tally.update(0, [3])).toBe(0);
    expect(tally.update(0, [3, 4, 5])).toBe(2);
    expect(tally.update(1, [0])).toBe(1);
    expect(tally.update(0, [4])).toBe(0); // 3 and 5 put back
    expect(tally.update(0, [4, 5])).toBe(1); // 5 knocked again
    expect(tally.count).toBe(4);
  });

  it("doesn't count pieces someone else knocked over (a cop, traffic)", () => {
    const tally = new DamageTally([[]]);
    expect(tally.update(0, [1, 2], (k) => k === 2)).toBe(1);
    expect(tally.update(0, [1, 2, 3])).toBe(1); // 1 was known already: never counts
    expect(tally.count).toBe(2);
  });
});

describe('a reset or a teleport', () => {
  it("doesn't count as crossing anything", () => {
    const w = world([road('a', 0, 200), road('b', 200, 400)], () => 'red');
    const watch = new ViolationWatch(w);
    const line = stopLine(w.graph.edges[0]);
    expect(drive(watch, w.graph, 0, 100, line - 2, 40, -2)).toEqual([]);
    expect(watch.step(car([300, -2], 0, 40), DT)).toEqual([]);
  });
});

describe('on the real map', () => {
  const map = JSON.parse(bgc) as MapData;
  const graph = buildRoadGraph(map);
  const signals = new Signals(graph, map.dressing ?? []);
  const stopEdges = stopSignEdges(graph, map.dressing ?? []);
  const real: KamoteWorld = { graph, roads: map.roads, signals, stopEdges };
  /** A lane's offset (m, left of the centerline; negative is right): the middle of the right half on two-way roads. */
  const lane = (e: number) => (graph.edges[e].oneway ? 0 : -Math.min(graph.edges[e].w / 4, 2));
  /** Long enough to drive 40 m up to the stop line on (and the junction polygon past it). */
  const long = (e: number) => !internalEdge(graph.edges[e]) && stopLine(graph.edges[e]) - graph.edges[e].trimStart > 45;

  it('finds a road for most of the stop signs', () => {
    const signs = (map.dressing ?? []).filter((d) => d.k === 'signstop').length;
    expect(signs).toBeGreaterThan(50);
    expect(stopEdges.size).toBeGreaterThan(signs * 0.8);
  });

  it('catches beating a real red light, and not the same crossing on green', () => {
    const e = graph.edges.findIndex((_, i) => signals.phaseOfEdge(i) >= 0 && long(i));
    expect(e).toBeGreaterThanOrEqual(0);
    const line = stopLine(graph.edges[e]);
    const timeFor = (want: Lamp) => {
      for (let t = 0; t < CYCLE; t += 0.5) {
        signals.time = t;
        if (signals.edgeLamp(e) === want) return;
      }
    };
    timeFor('red');
    expect(kinds(drive(new ViolationWatch(real), graph, e, line - 40, line + 2, 40, lane(e)))).toEqual(['red-light']);
    timeFor('green');
    expect(drive(new ViolationWatch(real), graph, e, line - 40, line + 2, 40, lane(e))).toEqual([]);
  });

  it('catches driving the wrong way down a real one-way street', () => {
    const e = graph.edges.findIndex((x, i) => x.oneway && !x.roundabout && x.cls !== 'service' && long(i) && x.length - x.trimStart - x.trimEnd > 60);
    expect(e).toBeGreaterThanOrEqual(0);
    const x = graph.edges[e];
    expect(kinds(drive(new ViolationWatch(real), graph, e, x.length - x.trimEnd - 8, x.trimStart + 8, 30))).toEqual(['counterflow']);
    expect(drive(new ViolationWatch(real), graph, e, x.trimStart + 8, x.length - x.trimEnd - 8, 30)).toEqual([]);
  });

  it('catches rolling through a real stop sign, and not a stop before it', () => {
    const e = [...stopEdges].find(long);
    expect(e).toBeDefined();
    const line = stopLine(graph.edges[e!]);
    expect(kinds(drive(new ViolationWatch(real), graph, e!, line - 40, line + 2, 30, lane(e!)))).toEqual(['stop-sign']);
    const stop = (s: number) => (s > line - 6 && s < line - 3 ? 4 : 25);
    expect(drive(new ViolationWatch(real), graph, e!, line - 40, line + 2, 25, lane(e!), stop)).toEqual([]);
  });
});
