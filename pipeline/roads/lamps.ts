/** Every road that comes to traffic lights sees one: where the far corner had no room for a pole (lights.ts), it stands on the near one. */
import { DRESSING } from '../../src/geometry/dressing';
import { dist, Line, type P } from '../../src/geometry/line';
import type { Dressing, MapData } from '../../src/map/types';
import { buildRoadGraph } from '../../src/routing/graph';
import { junctionGroups } from '../../src/traffic/junctions';
import { Signals } from '../../src/traffic/signals';
import { Inside, type Rings } from './surface';

const cm = (n: number) => Math.round(n * 100) / 100;
/** The way a light's heads face traffic: the direction that traffic goes. */
export const facesTraffic = (rot: number) => Math.atan2(-Math.cos(rot), Math.sin(rot));

/** The roads that end at lights none of which they can see: edge ids of the road graph. */
export function blindApproaches(map: MapData): { graph: ReturnType<typeof buildRoadGraph>; edges: number[] } {
  const graph = buildRoadGraph(map);
  const groups = junctionGroups(graph);
  const signals = new Signals(graph, map.dressing ?? [], groups);
  const lights = (map.dressing ?? []).filter((d) => d.k === 'signal' || d.k === 'signalpole');
  const edges = graph.edges.flatMap((e, i) => {
    if (e.cls === 'service' || map.roads[e.road].part || signals.edgeLamp(i) === undefined) return [];
    const l = new Line(e.points as P[]);
    const h = l.heading(l.long - 0.5);
    return lights.some((d) => dist(d.p as P, graph.nodes[e.to] as P) < 60 && Math.cos(facesTraffic(d.rot) - h) > 0.7) ? [] : [i];
  });
  return { graph, edges };
}

/** `road`: the asphalt; `houses`: what a pole can't stand in. */
export function nearLights(map: MapData, road: Rings, houses: Rings): Dressing[] {
  const { graph, edges } = blindApproaches(map);
  const [on, inside] = [new Inside(road), new Inside(houses)];
  const out: Dressing[] = [];
  const taken = (p: P) => [...(map.dressing ?? []), ...out].some((d) => DRESSING[d.k].solid && dist(d.p as P, p) < 0.9) || (map.trees ?? []).some((t) => dist(t.p as P, p) < 0.8);
  for (const i of edges) {
    const e = graph.edges[i];
    const l = new Line(e.points as P[]);
    const stop = l.long - e.stopEnd;
    // Just past the crossing, else before the line.
    for (const s of [stop + 6, stop + 6.7, stop + 5.4, stop + 7.4, stop - 0.4, stop - 1.2, stop - 2, stop - 3, stop - 4.5]) {
      if (s < 2 || s > l.long) continue;
      const h = l.heading(s);
      let o = 0; while (o < 16 && on.has(l.point(s, -o))) o += 0.1;
      const p = l.point(s, -(o + 0.55));
      if (o >= 16 || on.has(p) || inside.has(p) || taken(p)) continue;
      out.push({ k: 'signalpole', p: [cm(p[0]), cm(p[1])], rot: Math.round((h + Math.PI / 2) * 1000) / 1000 });
      break;
    }
  }
  return out;
}
