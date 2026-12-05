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
import { AMBUSH, assignSlots, LINEUP, PATROL, searchSpot, street, STREET_WIDTH, UNITS, Units, type Unit, type UnitReport } from './units';
import { snap } from '../routing/graph';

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

/**
 * Steps the units for `seconds`, every live unit reporting from `where` (by default where
 * it was put), rocking back and forth a few meters as cars on the move would (`still`: not
 * that one), not seeing the player (`seen`: some cop does, by default).
 */
function run(units: Units, w: { level: number | null; cap?: number; mode?: 'free' | 'run' | 'alerted'; where?: (u: Unit) => Point; still?: (u: Unit) => boolean; seen?: boolean; lastSeen?: Point }, seconds: number) {
  const events = [];
  for (let t = 0; t < seconds; t += 0.1) {
    const reports = new Map<number, UnitReport>();
    for (const u of units.list) {
      if (!u.live) continue;
      const p = w.where?.(u) ?? u.spot.p;
      const rock = w.still?.(u) ? 0 : 3 * Math.sin(t * 2);
      reports.set(u.id, { p: [p[0] + rock, p[1]], seen: false });
    }
    events.push(...units.step({ player, mode: w.mode ?? 'free', level: w.level, cap: w.cap ?? 8, reports, seen: w.seen ?? true, lastSeen: w.lastSeen }, 0.1));
  }
  return events;
}

describe('idle units and patrols', () => {
  const parked = (map.parked ?? []).map((c) => c.p);

  it('idle units wait at side street curbs by junctions round the player, out of sight, apart, clear of parked cars', () => {
    const units = new Units(graph, seeded(), parked);
    run(units, { level: null }, 20);
    const idle = units.list.filter((u) => u.role === 'idle');
    expect(idle.length).toBe(UNITS.idleCount[2]);
    for (const u of idle) {
      expect(dist(u.spot.p, player.p)).toBeGreaterThan(CHASE.sight);
      expect(u.live).toBe(false);
      for (const v of idle) if (v !== u) expect(dist(u.spot.p, v.spot.p)).toBeGreaterThanOrEqual(UNITS.apart);
      for (const q of parked) expect(dist(u.spot.p, q)).toBeGreaterThanOrEqual(UNITS.clearOfParked);
    }
  });

  it('patrols drive round, out of sight to start, each with a stop to get to', () => {
    const units = new Units(graph, seeded(), parked);
    run(units, { level: null }, 20);
    const patrols = units.list.filter((u) => u.role === 'patrol');
    expect(patrols.length).toBe(PATROL.count[2]);
    for (const u of patrols) {
      expect(u.live).toBe(true);
      expect(dist(u.spot.p, player.p)).toBeGreaterThan(CHASE.sight);
      expect(u.goal).not.toBeNull();
    }
    // Reaching its stop, it gets another.
    const u = patrols[0];
    const goal = u.goal!;
    run(units, { level: null, where: (x) => (x === u ? goal.p : x.spot.p) }, 0.5);
    expect(u.goal).not.toBe(goal);
  });

  it('are fewer with a lower cap, and away during a run (the parked ones kept for after)', () => {
    const units = new Units(graph, seeded(), parked);
    run(units, { level: null, cap: 4 }, 20);
    expect(units.list.filter((u) => u.role === 'idle').length).toBe(UNITS.idleCount[0]);
    expect(units.list.filter((u) => u.role === 'patrol').length).toBe(PATROL.count[0]);
    run(units, { level: null, mode: 'run' }, 5);
    expect(units.list.filter((u) => u.role === 'patrol')).toEqual([]);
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

  it('never has more real cars than the cap (two over while the old kind leaves)', () => {
    const units = new Units(graph, seeded());
    units.startChase(player);
    run(units, { level: 4, cap: 4 }, 90);
    expect(units.list.filter((u) => u.live).length).toBeLessThanOrEqual(4 + 2);
    expect(units.active.filter((u) => u.kind === 'interceptor' || u.kind === 'suv').length).toBeLessThanOrEqual(4);
  });

  it('keeps the old kind chasing at a new level until the new kind arrives, then sends one away for each', () => {
    const units = new Units(graph, seeded());
    units.startChase(player);
    run(units, { level: 1 }, 30);
    const sedans = units.active.length;
    expect(sedans).toBeGreaterThan(1);
    // The Tuners stay where they came in: no sedan leaves.
    run(units, { level: 2 }, 15);
    expect(units.active.filter((u) => u.kind === 'patrol-sedan').length).toBe(sedans);
    expect(units.active.some((u) => u.kind === 'tuner')).toBe(true);
    // They arrive: a sedan leaves for each.
    run(units, { level: 2, where: (u) => (u.kind === 'tuner' ? player.p : u.spot.p) }, 60);
    expect(units.list.some((u) => u.kind === 'patrol-sedan' && u.role === 'chase')).toBe(false);
    expect(units.active.filter((u) => u.kind === 'tuner').length).toBeGreaterThanOrEqual(3);
  });

  it('drops a cop left far behind, and backup comes nearer a few seconds later', () => {
    const units = new Units(graph, seeded());
    const first = units.startChase(player);
    const far: Point = [player.p[0] + 600, player.p[1]];
    const events = run(units, { level: 1, where: (u) => (u === first ? far : u.spot.p) }, UNITS.lostGrace + UNITS.lostFor + UNITS.backupAfter + UNITS.backupJitter + 1);
    expect(events.some((e) => e.type === 'lost' && e.id === first.id)).toBe(true);
    expect(units.get(first.id)).toBeUndefined();
    const joined = events.filter((e) => e.type === 'joined').map((e) => units.get(e.id)!);
    expect(joined.length).toBeGreaterThan(0);
    for (const u of joined) expect(dist(u.spot.p, player.p)).toBeLessThan(UNITS.lost);
  });

  it('sends ambushers head on from the road ahead at level 3', () => {
    const units = new Units(graph, seeded(3));
    units.startChase(player);
    // Up to the first ambush (later on it may chase off somewhere and drop out).
    let ambush: ReturnType<typeof run>[number] | undefined;
    for (let t = 0; t < AMBUSH.every[2] * 4 && !ambush; t += 1) ambush = run(units, { level: 3 }, 1).find((e) => e.type === 'ambush');
    expect(ambush).toBeDefined();
    const u = units.get(ambush!.id)!;
    expect(u.kind).toBe('light-suv');
    // Ahead of the player, out of sight, facing it.
    const along = (u.spot.p[0] - player.p[0]) * Math.cos(player.heading) + (u.spot.p[1] - player.p[1]) * Math.sin(player.heading);
    expect(along).toBeGreaterThan(0);
    expect(dist(u.spot.p, player.p)).toBeGreaterThan(CHASE.sight);
    expect(Math.cos(Math.atan2(player.p[1] - u.spot.p[1], player.p[0] - u.spot.p[0]) - u.spot.heading)).toBeGreaterThan(0.3);
  });

  it('sets no ambush for a player the cops have lost', () => {
    const units = new Units(graph, seeded(3));
    units.startChase(player);
    expect(run(units, { level: 3, seen: false }, AMBUSH.every[2] * 4).some((e) => e.type === 'ambush')).toBe(false);
  });

  it('brings the first car of a new level soon after the level up', () => {
    const units = new Units(graph, seeded());
    units.startChase(player);
    run(units, { level: 1 }, 1);
    const events = run(units, { level: 2 }, UNITS.backupOnLevel + 0.5);
    expect(events.some((e) => e.type === 'joined' && units.get(e.id)?.kind === 'tuner')).toBe(true);
  });

  it('ends with its units gone and the idle ones and patrols kept', () => {
    const units = new Units(graph, seeded());
    run(units, { level: null }, 10);
    units.startChase(player);
    run(units, { level: 1 }, 20);
    units.endChase();
    expect(units.active).toEqual([]);
    expect(units.list.length).toBeGreaterThan(0);
    expect(units.list.every((u) => u.role === 'idle' || u.role === 'patrol')).toBe(true);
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

describe('patrols and idle units in a chase', () => {
  it('join when they see the player, the farthest chaser dropping out with the lineup full', () => {
    const units = new Units(graph, seeded());
    run(units, { level: null }, 10);
    units.startChase(player);
    run(units, { level: 1 }, 40);
    expect(units.active.length).toBe(LINEUP[0].chasers);
    const patrol = units.list.find((u) => u.role === 'patrol' || u.role === 'idle');
    if (patrol) {
      units.spotted(patrol.id, player.p, new Map());
      expect(units.get(patrol.id)?.role).toBe('chase');
      expect(units.active.length).toBe(LINEUP[0].chasers);
    }
  });

  it("stand down out of sight once the lineup is full, and none are put out meanwhile", () => {
    const units = new Units(graph, seeded());
    run(units, { level: null }, 10);
    units.startChase(player);
    run(units, { level: 1 }, 60);
    expect(units.list.filter((u) => (u.role === 'idle' && !u.live) || u.role === 'patrol')).toEqual([]);
  });
});

describe('where cops come in', () => {
  it('only on proper streets, never the narrow lanes', () => {
    const units = new Units(graph, seeded(11), (map.parked ?? []).map((c) => c.p));
    units.startChase(player);
    run(units, { level: 2 }, 120);
    const placed = units.list.filter((u) => u.role !== 'chase' || u.id !== 1);
    expect(placed.length).toBeGreaterThan(2);
    for (const u of placed) {
      const at = snap(graph, u.spot.p, { heading: u.spot.heading, reach: 12 })!;
      expect(graph.edges[at.edge].w).toBeGreaterThanOrEqual(STREET_WIDTH);
    }
    expect(street({ ...graph.edges[road], w: 3 })).toBe(false);
  });

  it("while the cops search, backup comes round where they lost the player, not by the player", () => {
    const units = new Units(graph, seeded());
    units.startChase(player);
    const lost: Point = [player.p[0] - 250 * Math.cos(player.heading), player.p[1] - 250 * Math.sin(player.heading)];
    const events = run(units, { level: 1, seen: false, lastSeen: lost }, 40);
    const joined = events.filter((e) => e.type === 'joined').map((e) => units.get(e.id)!).filter(Boolean);
    expect(joined.length).toBeGreaterThan(0);
    for (const u of joined) {
      expect(dist(u.spot.p, player.p)).toBeGreaterThanOrEqual(UNITS.sideNear);
      expect(dist(u.spot.p, lost)).toBeLessThanOrEqual(UNITS.searchFar + 15); // the spot is a little back from its junction
    }
  });

  it('drops a chaser stuck somewhere, and owes backup for it', () => {
    const units = new Units(graph, seeded());
    const first = units.startChase(player);
    const stuck: Point = [player.p[0] + 120, player.p[1]];
    const events = run(units, { level: 1, where: (u) => (u === first ? stuck : u.spot.p), still: (u) => u === first }, UNITS.stuckFor + 1);
    expect(events.some((e) => e.type === 'lost' && e.id === first.id)).toBe(true);
  });
});
