/**
 * The cops as a force on the real map, headless: idle units around the player, a chase's
 * reinforcements, the lineup changing with the alert level, ambushers ahead and slots.
 */
import { describe, expect, it } from 'vitest';
import bgcRaw from '../../public/data/bgc.json?raw';
import type { MapData, Point } from '../map/types';
import { anchorPose, buildRoadGraph } from '../routing/graph';
import { CHASE, type PlayerSpot } from './chase';
import { slotPoint } from './pursuit';
import { AMBUSH, assignSlots, LINEUP, searchSpot, UNITS, Units, type UnitReport } from './units';

const map = JSON.parse(bgcRaw) as MapData;
const graph = buildRoadGraph(map);

/** A repeatable random: the same numbers every run. */
function seeded(seed = 7): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

// The player: on a long main road, mid-way.
const road = graph.edges.findIndex((e) => e.main && e.forward && !e.oneway && e.length > 150 && Math.max(...e.z) < 0.5);
const pose = anchorPose(graph, { edge: road, s: graph.edges[road].length / 2 });
const player: PlayerSpot = { p: pose.p, heading: pose.heading, speed: 15, z: 0 };
const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Steps the units for `seconds`, every live unit reporting from where it was put (not seeing the player). */
function run(units: Units, w: { level: number | null; cap?: number; mode?: 'free' | 'run' | 'alerted' }, seconds: number) {
  const events = [];
  for (let t = 0; t < seconds; t += 0.1) {
    const reports = new Map<number, UnitReport>();
    for (const u of units.list) if (u.live) reports.set(u.id, { p: u.spot.p, seen: false });
    events.push(...units.step({ player, mode: w.mode ?? 'free', level: w.level, cap: w.cap ?? 8, reports }, 0.1));
  }
  return events;
}

describe('idle units', () => {
  it('wait at junction curbs around the player, out of sight, apart from each other', () => {
    const units = new Units(graph, seeded());
    run(units, { level: null }, 20);
    const idle = units.list.filter((u) => u.role === 'idle');
    expect(idle.length).toBe(UNITS.idleCount[2]);
    for (const u of idle) {
      expect(dist(u.spot.p, player.p)).toBeGreaterThan(CHASE.sight);
      expect(u.live).toBe(false);
      for (const v of idle) if (v !== u) expect(dist(u.spot.p, v.spot.p)).toBeGreaterThanOrEqual(UNITS.apart);
    }
  });

  it('are fewer with a lower cap, and away during a run', () => {
    const units = new Units(graph, seeded());
    run(units, { level: null, cap: 4 }, 20);
    expect(units.list.length).toBe(UNITS.idleCount[0]);
    const before = units.list.length;
    run(units, { level: null, mode: 'run' }, 5);
    expect(units.list.length).toBe(before);
    expect(units.list.every((u) => !u.live)).toBe(true);
  });

  it('wait near a drop-off when the cops are alerted', () => {
    const units = new Units(graph, seeded());
    const dropoff = graph.nodes[graph.edges[road].to];
    units.placeNear(dropoff, 3);
    expect(units.list.filter((u) => dist(u.spot.p, dropoff) < 230).length).toBe(3);
  });
});

describe('a chase', () => {
  it('starts with a Patrol Sedan behind the player, and brings reinforcements up to the level 1 lineup', () => {
    const units = new Units(graph, seeded());
    const first = units.startChase(player);
    expect(first.kind).toBe('patrol-sedan');
    expect(dist(first.spot.p, player.p)).toBeLessThan(UNITS.firstBack + 10);
    run(units, { level: 1 }, 60);
    const active = units.active;
    expect(active.length).toBe(LINEUP[0].chasers);
    expect(active.every((u) => u.kind === 'patrol-sedan' && u.live)).toBe(true);
    // Each newcomer came in out of sight.
    for (const u of active) if (u !== first) expect(dist(u.spot.p, player.p)).toBeGreaterThan(CHASE.sight);
  });

  it('never has more real cars than the cap', () => {
    const units = new Units(graph, seeded());
    units.startChase(player);
    run(units, { level: 4, cap: 4 }, 90);
    expect(units.list.filter((u) => u.live).length).toBeLessThanOrEqual(4 + 1);
    expect(units.active.length).toBeLessThanOrEqual(4);
  });

  it('swaps the lineup at a new level: Tuners in, Patrol Sedans falling back', () => {
    const units = new Units(graph, seeded());
    units.startChase(player);
    run(units, { level: 1 }, 30);
    run(units, { level: 2 }, 60);
    expect(units.active.filter((u) => u.kind === 'tuner').length).toBeGreaterThanOrEqual(3);
    expect(units.list.some((u) => u.kind === 'patrol-sedan' && u.role === 'chase')).toBe(false);
  });

  it('sends ambushers head on from the road ahead at level 3', () => {
    const units = new Units(graph, seeded(3));
    units.startChase(player);
    const events = run(units, { level: 3 }, AMBUSH.every[2] * 4);
    const ambush = events.find((e) => e.type === 'ambush');
    expect(ambush).toBeDefined();
    const u = units.get(ambush!.id)!;
    expect(u.kind).toBe('light-suv');
    // Ahead of the player, out of sight, facing it.
    const along = (u.spot.p[0] - player.p[0]) * Math.cos(player.heading) + (u.spot.p[1] - player.p[1]) * Math.sin(player.heading);
    expect(along).toBeGreaterThan(0);
    expect(dist(u.spot.p, player.p)).toBeGreaterThan(CHASE.sight);
    expect(Math.cos(Math.atan2(player.p[1] - u.spot.p[1], player.p[0] - u.spot.p[0]) - u.spot.heading)).toBeGreaterThan(0.3);
  });

  it('ends with its units gone and the idle ones kept', () => {
    const units = new Units(graph, seeded());
    run(units, { level: null }, 10);
    const idle = units.list.length;
    units.startChase(player);
    run(units, { level: 1 }, 20);
    units.endChase();
    expect(units.list.length).toBe(idle);
    expect(units.list.every((u) => u.role === 'idle')).toBe(true);
  });
});

describe('slots', () => {
  it('gives each slot of the level to the nearest cop, the rest behind', () => {
    const p = (slot: 'behind' | 'left' | 'right' | 'ahead') => slotPoint(slot, player);
    const cops = [
      { id: 1, p: p('left') },
      { id: 2, p: p('behind') },
      { id: 3, p: p('right') },
      { id: 4, p: p('ahead') },
      { id: 5, p: [player.p[0] - 60, player.p[1]] as Point },
    ];
    const at3 = assignSlots(cops, player, 3);
    expect([1, 2, 3, 4, 5].map((id) => at3.get(id))).toEqual(['left', 'behind', 'right', 'ahead', 'behind']);
    const at1 = assignSlots(cops, player, 1);
    expect([...at1.values()].filter((s) => s !== 'behind')).toEqual(['left']);
  });
});

describe('searching', () => {
  it('finds a road spot round where the player was last seen', () => {
    const r = seeded();
    for (let i = 0; i < 10; i++) {
      const s = searchSpot(graph, player.p, 30, 140, r)!;
      expect(dist(s.p, player.p)).toBeLessThan(200);
    }
  });
});
