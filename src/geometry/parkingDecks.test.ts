/**
 * The parking decks' layout (Kamote Mode, K4) on the real map: the five buildings, their
 * entrances facing streets, stalls and columns where the car can't hit them coming off a
 * ramp, the hiding bays, the cars in the stalls; and the cops' roads inside, joined to the
 * streets so a route reaches every deck of every building.
 */
import { describe, expect, it } from 'vitest';
import bgcRaw from '../../public/data/bgc.json?raw';
import type { MapData } from '../map/types';
import { buildRoadGraph, snap } from '../routing/graph';
import { Router } from '../routing/route';
import { clearEntrances, DECK, deckAt, deckFrame, deckLayout, deckPlace, deckRoads, decksOf, deckUV, inCrossAisle, inRampZone, inStall, levelAt, levelY, PARKING_SITES, parkingDecks, streetFacing, wallFrame } from './parkingDecks';
import { distanceToRing, distanceToSegment, pointInRing } from './polygon';

const map = JSON.parse(bgcRaw) as MapData;
const decks = parkingDecks(map);

describe('parking decks: the layout', () => {
  it('finds all five buildings in the map, with the decks asked for', () => {
    expect(decks.map((d) => d.site.id)).toEqual(PARKING_SITES.map((s) => s.id));
    expect(decks.map((d) => d.top + 1)).toEqual([4, 4, 3, 4, 3]);
    expect(decksOf(map)).toBe(decksOf(map));
  });

  it('frames each outline along its long side', () => {
    for (const d of decks) {
      expect(d.frame.hu).toBeGreaterThanOrEqual(d.frame.hv);
      for (const p of d.ring) {
        const [u, v] = deckUV(d.frame, p);
        expect(Math.abs(u)).toBeLessThanOrEqual(d.frame.hu + 1e-6);
        expect(Math.abs(v)).toBeLessThanOrEqual(d.frame.hv + 1e-6);
      }
      // Room for the ramps and both run-outs, and for the turn beside them.
      expect(d.frame.hu).toBeGreaterThan(DECK.rampRun + DECK.runOut);
      expect(d.frame.hv).toBeGreaterThan(DECK.rampClear);
    }
  });

  it('turns map points into the frame and back', () => {
    const f = deckFrame([
      [0, 0],
      [40, 0],
      [40, 10],
      [0, 10],
    ]);
    expect(f.hu).toBeCloseTo(20);
    expect(f.hv).toBeCloseTo(5);
    const [u, v] = deckUV(f, [33, 7]);
    const p = deckAt(f, u, v);
    expect(p[0]).toBeCloseTo(33);
    expect(p[1]).toBeCloseTo(7);
  });

  it('joins the walls at the corners: the inside corners of neighbouring walls are the same point', () => {
    for (const d of decks) {
      const wf = wallFrame(d.ring);
      wf.edges.forEach((e, i) => {
        const end = wf.point(i, e.len, DECK.wall);
        const next = wf.point((i + 1) % wf.edges.length, 0, DECK.wall);
        expect(Math.hypot(end[0] - next[0], end[1] - next[1])).toBeLessThan(1e-6);
        // `n` points into the building.
        const mid: [number, number] = [(e.a[0] + e.b[0]) / 2 + e.n[0] * 0.5, (e.a[1] + e.b[1]) / 2 + e.n[1] * 0.5];
        if (e.len > 2) expect(pointInRing(mid, d.ring)).toBe(true);
      });
    }
  });

  it('opens each entrance onto a street, on two different walls', () => {
    for (const d of decks) {
      expect(d.doors).toHaveLength(2);
      expect(d.doors[0].edge).not.toBe(d.doors[1].edge);
      for (const door of d.doors) {
        expect(pointInRing([door.p[0] + door.n[0], door.p[1] + door.n[1]], d.ring)).toBe(true);
        const street = streetFacing(door, map.roads);
        expect(street, `${d.site.name}, wall ${door.edge}`).not.toBeNull();
        expect(street!.d).toBeLessThan(40);
        // The wall is wide enough for the opening.
        expect(d.walls[door.edge].len).toBeGreaterThan(DECK.door + 2);
      }
    }
  });

  it('clears the street furniture from the way into each entrance, and nothing else', () => {
    const cleared = clearEntrances(map);
    const gone = map.dressing!.filter((x) => !cleared.dressing!.includes(x));
    expect(gone.length).toBeGreaterThan(0);
    expect(gone.length).toBeLessThan(10);
    for (const d of decks) {
      for (const door of d.doors) {
        const street = streetFacing(door, map.roads)!;
        for (const x of cleared.dressing!) expect(distanceToSegment(x.p, door.p, street.p)).toBeGreaterThan(1.5);
      }
    }
    expect(clearEntrances({ ...map, dressing: [] }).dressing).toEqual([]);
  });

  it('keeps the stalls off the walls, the ramps and their run-outs, the cross aisles and (on the ground floor) the entrances', () => {
    for (const d of decks) {
      expect(d.stalls.length).toBeGreaterThan(100);
      for (const s of d.stalls) {
        for (const dv of [-DECK.stallDepth / 2, DECK.stallDepth / 2]) {
          for (const du of [-DECK.stall / 2, DECK.stall / 2]) {
            const p = deckAt(d.frame, s.u + du, s.v + dv);
            expect(pointInRing(p, d.ring)).toBe(true);
            expect(distanceToRing(p, d.ring)).toBeGreaterThanOrEqual(DECK.wallClear - 1e-6);
          }
        }
        for (const du of [-DECK.stall / 2, DECK.stall / 2]) expect(inRampZone(s.u + du, s.v)).toBe(false);
        expect(inCrossAisle(s.u - DECK.stall / 2 + 0.01, s.u + DECK.stall / 2 - 0.01)).toBe(false);
        if (s.k === 0) for (const door of d.doors) expect(Math.hypot(s.p[0] - door.p[0], s.p[1] - door.p[1])).toBeGreaterThan(DECK.doorClear - DECK.stallDepth);
        expect(s.y).toBeCloseTo(levelY(s.k));
      }
    }
  });

  it('keeps the columns out of the ramps, the run-outs and the cross aisles, off the open top deck, and out of the way in from each entrance', () => {
    for (const d of decks) {
      for (const c of d.columns.filter((x) => x.k === 0)) {
        for (const door of d.doors) {
          const [x, y] = [c.p[0] - door.p[0], c.p[1] - door.p[1]];
          const ahead = x * door.n[0] + y * door.n[1];
          const side = Math.abs(x * door.d[0] + y * door.d[1]);
          expect(ahead > 0 && ahead < DECK.doorClear && side < DECK.door / 2 + 1, `${d.site.name} column in the way in`).toBe(false);
        }
      }
      for (const c of d.columns) {
        const [u, v] = deckUV(d.frame, c.p);
        expect(inRampZone(u, v)).toBe(false);
        expect(inCrossAisle(u - 0.5, u + 0.5)).toBe(false);
        expect(c.k).toBeLessThan(d.top);
      }
      const keys = d.columns.map((c) => `${c.k}:${c.p[0].toFixed(2)},${c.p[1].toFixed(2)}`);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it('runs the ramps up one strip then the other, each starting where the last one arrived', () => {
    for (const d of decks) {
      expect(d.ramps).toHaveLength(d.top);
      d.ramps.forEach((r, k) => {
        expect(r.yA).toBeCloseTo(levelY(k));
        expect(r.yB).toBeCloseTo(levelY(k + 1));
        expect(r.dir).toBe(k % 2 === 0 ? 1 : -1);
        if (k > 0) {
          expect(r.uA).toBeCloseTo(d.ramps[k - 1].uB);
          expect(Math.sign(r.mid)).toBe(-Math.sign(d.ramps[k - 1].mid));
        }
      });
    }
  });

  it('puts two hiding bays in each building, two stalls wide, on the top deck and the one below, a short drive from the ramp', () => {
    for (const d of decks) {
      expect(d.bays.map((b) => b.k)).toEqual([d.top, d.top - 1]);
      for (const b of d.bays) {
        const r = d.ramps[b.k - 1];
        const head = deckAt(d.frame, r.uB, r.mid);
        const far = Math.hypot(b.p[0] - head[0], b.p[1] - head[1]);
        expect(far).toBeGreaterThanOrEqual(DECK.bayMin);
        expect(far).toBeLessThan(DECK.bayFrom + 6);
        expect(b.w).toBeCloseTo(DECK.bayStalls * DECK.stall);
        expect(b.stalls).toHaveLength(DECK.bayStalls);
        for (const s of b.stalls) {
          expect(d.stalls).toContain(s);
          expect(inStall(d.frame, b, s.p)).toBe(true);
        }
        // No stall line down its middle.
        expect(d.lines.some((l) => l.k === b.k && l.v === b.v && Math.abs(l.u - b.u) < b.w / 2 - 0.01)).toBe(false);
      }
    }
  });

  it('parks a car in about a quarter of the stalls, nose in, never in a bay, the same every time', () => {
    for (const d of decks) {
      const share = d.cars.length / d.stalls.length;
      expect(share).toBeGreaterThan(0.15);
      expect(share).toBeLessThan(0.35);
      for (const s of d.bays.flatMap((b) => b.stalls)) expect(d.cars.some((c) => c.p[0] === s.p[0] && c.p[1] === s.p[1] && c.y === s.y)).toBe(false);
    }
    const again = deckLayout(decks[1].site, map.buildings.find((b) => b.id === decks[1].site.id)!);
    expect(again.cars).toEqual(decks[1].cars);
  });

  it('stands the light posts on the top deck, inside, clear of the ramps', () => {
    for (const d of decks) {
      const lamps = d.props.filter((p) => p.kind === 'lamp');
      expect(lamps.length).toBeGreaterThan(5);
      for (const p of lamps) {
        expect(p.y).toBeCloseTo(levelY(d.top));
        expect(pointInRing(p.p, d.ring)).toBe(true);
        const [u, v] = deckUV(d.frame, p.p);
        expect(inRampZone(u, v)).toBe(false);
      }
    }
  });

  it('puts SLOW at every ramp foot and the level sign at every ramp head, and the gate arms by the entrances', () => {
    for (const d of decks) {
      const signs = d.props.filter((p) => p.kind === 'sign');
      expect(signs.filter((s) => s.look === 'slow')).toHaveLength(d.ramps.length);
      expect(signs.filter((s) => s.look !== 'slow').map((s) => s.look)).toEqual(d.ramps.map((r) => `P${r.k + 2}`));
      for (const s of signs) expect(pointInRing(s.p, d.ring)).toBe(true);
      const arms = d.props.filter((p) => p.kind === 'gate');
      expect(arms).toHaveLength(d.doors.length * 2);
      // Standing up, under the deck above.
      for (const a of arms) expect(a.y + DECK.gateArm.length).toBeLessThan(levelY(1) - DECK.slab - 0.3);
    }
  });

  it('lights the aisles every lampEvery m, half a step off the frame middle (in step with the floor tile)', () => {
    for (const d of decks) {
      expect(d.lamps.length).toBeGreaterThan(10);
      for (const l of d.lamps) {
        const [u, v] = deckUV(d.frame, l.p);
        const off = (((u - DECK.lampEvery / 2) % DECK.lampEvery) + DECK.lampEvery) % DECK.lampEvery;
        expect(Math.min(off, DECK.lampEvery - off)).toBeLessThan(1e-6);
        expect(Math.abs(v / DECK.period - Math.round(v / DECK.period))).toBeLessThan(1e-6);
      }
    }
  });

  it('tells which deck and floor a point is on, and whether it is in a stall', () => {
    const d = decks[1];
    const bay = d.bays[0];
    expect(deckPlace(decks, bay.p, levelY(bay.k))).toEqual({ deck: 1, k: bay.k });
    expect(deckPlace(decks, bay.p, levelY(bay.k) + 0.4)).toEqual({ deck: 1, k: bay.k });
    expect(deckPlace(decks, [0, 0], 0)).toBeNull();
    expect(levelAt(d, -1)).toBe(0);
    expect(levelAt(d, 100)).toBe(d.top);
    expect(inStall(d.frame, bay, bay.p)).toBe(true);
    expect(inStall(d.frame, bay, deckAt(d.frame, bay.u + bay.w / 2 + DECK.stall / 2, bay.v))).toBe(false);
  });
});

describe('parking decks: the cops roads inside', () => {
  const inside = decks.flatMap((d) => deckRoads(d, map.roads));
  const graph = buildRoadGraph({ ...map, roads: [...map.roads, ...inside] }, { againstOneWay: 1.3 });
  const router = new Router(graph);
  const from = snap(graph, [0, 0], { reach: 200 })!;

  it('makes service roads both ways, at the floors heights', () => {
    for (const r of inside) {
      expect(r.cls).toBe('service');
      expect(r.oneway).toBeUndefined();
      expect(r.z).toHaveLength(r.points.length);
      for (let i = 1; i < r.points.length; i++) expect(Math.hypot(r.points[i][0] - r.points[i - 1][0], r.points[i][1] - r.points[i - 1][1])).toBeGreaterThan(0.04);
    }
  });

  it('joins every entrance to its street, and the streets graph is untouched', () => {
    for (const d of decks) {
      const roads = deckRoads(d, map.roads).map((r) => r.id.split('/').pop());
      for (let i = 0; i < d.doors.length; i++) expect(roads).toContain(`door${i}`);
    }
    expect(buildRoadGraph(map, { againstOneWay: 1.3 }).edges.length).toBeLessThan(graph.edges.length);
  });

  it('reaches every floor of every building from the middle of the city, in the main network', () => {
    for (const d of decks) {
      for (let k = 0; k <= d.top; k++) {
        const p = k === 0 ? deckAt(d.frame, -(DECK.rampRun + 3), d.ramps[0].mid) : deckAt(d.frame, d.ramps[k - 1].uB + d.ramps[k - 1].dir * 6, 0);
        const at = snap(graph, p, { z: k * DECK.level, reach: 30 });
        expect(at, `${d.site.name} P${k + 1}`).not.toBeNull();
        expect(graph.edges[at!.edge].road).toBeGreaterThanOrEqual(map.roads.length);
        expect(router.route(from, at!), `${d.site.name} P${k + 1}`).not.toBeNull();
      }
    }
  });
});
