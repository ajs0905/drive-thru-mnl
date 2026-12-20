/**
 * The cops as a force on the real map, headless: idle units around the player, a chase's
 * reinforcements, the lineup changing with the alert level, ambushers ahead and slots.
 */
import { describe, expect, it } from 'vitest';
import bgcRaw from '../../public/data/bgc.json?raw';
import type { MapData, Point } from '../map/types';
import { anchorPose, buildRoadGraph } from '../routing/graph';
import { CHASE, type PlayerSpot } from './chase';
import { QUEUE, queueBack } from './ai/moves';
import { slotPoint } from './pursuit';
import { AMBUSH, assignSlots, LINEUP, LURK, mostCops, PATROL, REPLACE_DISABLED, SLOT_KEEP, searchSpot, SLOTS_AHEAD, street, STREET_WIDTH, UNITS, Units, type Unit, type UnitReport } from './units';
import { ROADBLOCKS } from './roadblocks';
import { SightLines } from './sightLines';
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
/** Chasers reporting from close behind the player (they've caught up); the rest where they were put. */
const close = (u: Unit): Point => (u.role === 'chase' ? [player.p[0] - 20 * Math.cos(player.heading), player.p[1] - 20 * Math.sin(player.heading)] : u.spot.p);
const alongOf = (p: Point) => (p[0] - player.p[0]) * Math.cos(player.heading) + (p[1] - player.p[1]) * Math.sin(player.heading);
const sight = new SightLines(map.buildings);

/**
 * Steps the units for `seconds`, every live unit reporting from `where` (by default where
 * it was put), rocking back and forth a few meters as cars on the move would (`still`: not
 * that one), not seeing the player (`seen`: some cop does, by default). `onScreen`: in the
 * camera's view (by default it may be).
 */
function run(units: Units, w: { level: number | null; mode?: 'free' | 'run' | 'alerted'; where?: (u: Unit) => Point; still?: (u: Unit) => boolean; onScreen?: (u: Unit) => boolean; seen?: boolean; lastSeen?: Point }, seconds: number) {
  const events = [];
  for (let t = 0; t < seconds; t += 0.1) {
    const reports = new Map<number, UnitReport>();
    for (const u of units.list) {
      if (!u.live) continue;
      const p = w.where?.(u) ?? u.spot.p;
      const rock = w.still?.(u) ? 0 : 3 * Math.sin(t * 2);
      reports.set(u.id, { p: [p[0] + rock, p[1]], seen: false, onScreen: w.onScreen?.(u) });
    }
    events.push(...units.step({ player, mode: w.mode ?? 'free', level: w.level, reports, seen: w.seen ?? true, lastSeen: w.lastSeen }, 0.1));
  }
  return events;
}

describe('idle units and patrols', () => {
  const parked = (map.parked ?? []).map((c) => c.p);

  it('idle units wait at side street curbs by junctions round the player, out of sight, apart, clear of parked cars', () => {
    const units = new Units(graph, seeded(), parked);
    run(units, { level: null }, 20);
    const idle = units.list.filter((u) => u.role === 'idle');
    expect(idle.length).toBe(UNITS.idleCount);
    for (const u of idle) {
      expect(dist(u.spot.p, player.p)).toBeGreaterThan(CHASE.sight);
      expect(u.live).toBe(dist(u.spot.p, player.p) < UNITS.wakeHidden);
      for (const v of idle) if (v !== u) expect(dist(u.spot.p, v.spot.p)).toBeGreaterThanOrEqual(UNITS.apart);
      for (const q of parked) expect(dist(u.spot.p, q)).toBeGreaterThanOrEqual(UNITS.clearOfParked);
    }
  });

  it('patrols drive round, out of sight to start, each with a stop to get to', () => {
    const units = new Units(graph, seeded(), parked);
    run(units, { level: null }, 20);
    const patrols = units.list.filter((u) => u.role === 'patrol');
    expect(patrols.length).toBe(PATROL.count);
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

  it('are away during a run (the parked ones kept for after)', () => {
    const units = new Units(graph, seeded(), parked);
    run(units, { level: null }, 20);
    run(units, { level: null, mode: 'run' }, 5);
    expect(units.list.filter((u) => u.role === 'patrol')).toEqual([]);
    expect(units.list.every((u) => !u.live)).toBe(true);
  });

  it('a parked one is a real car before the player comes round the corner to it', () => {
    const units = new Units(graph, seeded(), parked, sight);
    let checked = 0;
    for (let i = 0; i < 40; i++) {
      run(units, { level: null }, 1);
      for (const u of units.list) {
        if (u.role !== 'idle' || dist(u.spot.p, player.p) > UNITS.wakeHidden || sight.clear(player.p, u.spot.p)) continue;
        expect(u.live).toBe(true);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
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
    const units = new Units(graph, seeded(), [], sight);
    const first = units.startChase(player);
    expect(first.kind).toBe('patrol-sedan');
    expect(dist(first.spot.p, player.p)).toBeLessThan(UNITS.firstBack + 10);
    run(units, { level: 1 }, 60);
    const active = units.active;
    expect(active.length).toBe(LINEUP[0].chasers);
    expect(active.every((u) => u.kind === 'patrol-sedan' && u.live && u.place === 'chaser')).toBe(true);
    // Each newcomer came in out of sight: behind the player (off the screen) or round a corner.
    for (const u of active) if (u !== first) expect(alongOf(u.spot.p) < 0 || !sight.clear(player.p, u.spot.p)).toBe(true);
  });

  it('never brings a new car in where the player could see it appear: round a corner or past what is drawn', () => {
    for (const level of [1, 2, 3, 4]) {
      const units = new Units(graph, seeded(level + 7), [], sight);
      const first = units.startChase(player);
      const known = new Set(units.list.map((u) => u.id));
      for (let t = 0; t < 90; t += 5) {
        run(units, { level }, 5);
        for (const u of units.list) {
          if (known.has(u.id)) continue;
          known.add(u.id);
          if (u === first) continue;
          expect(!sight.clear(player.p, u.spot.p) || dist(player.p, u.spot.p) > UNITS.popIn, `${u.role} at level ${level}`).toBe(true);
        }
      }
      expect(known.size).toBeGreaterThan(2);
    }
  });

  it('has the level\'s force and no more: its chasers, its rammers and the others, each by their own count', () => {
    for (const level of [1, 2, 3, 4]) {
      const units = new Units(graph, seeded(level), [], sight);
      units.startChase(player);
      const l = LINEUP[level - 1];
      let most = 0;
      for (let t = 0; t < 240; t += 1) {
        run(units, { level, where: close }, 1);
        const count = (place: Unit['place']) => units.lineup.filter((u) => u.place === place).length;
        expect(count('chaser')).toBeLessThanOrEqual(l.chasers);
        expect(count('rammer')).toBeLessThanOrEqual(l.rammers);
        expect(count('other')).toBeLessThanOrEqual(l.others);
        expect(units.lineup.length).toBeLessThanOrEqual(mostCops(level));
        // A roadblock still waiting is on top: one, three cars at most.
        expect(units.active.length).toBeLessThanOrEqual(mostCops(level) + 3);
        most = Math.max(most, units.lineup.length);
      }
      // It gets there, and not just to the chasers.
      expect(units.lineup.filter((u) => u.place === 'chaser' && u.kind === l.chaser).length).toBe(l.chasers);
      if (l.rammer) expect(most).toBeGreaterThan(l.chasers);
    }
    expect([1, 2, 3, 4].map(mostCops)).toEqual([5, 8, 11, 14]);
  });

  it('keeps the old kind chasing at a new level until the new kind arrives, then sends one away for each', () => {
    const units = new Units(graph, seeded());
    units.startChase(player);
    run(units, { level: 2, where: close }, 60);
    const sedans = units.active.length;
    expect(sedans).toBeGreaterThan(1);
    // The Highway Sedans stay where they came in: no Patrol Sedan leaves.
    run(units, { level: 3, where: (u) => (u.kind === 'highway-sedan' ? u.spot.p : close(u)) }, 15);
    expect(units.active.filter((u) => u.kind === 'patrol-sedan').length).toBe(sedans);
    expect(units.active.some((u) => u.kind === 'highway-sedan')).toBe(true);
    // They arrive: a Patrol Sedan leaves for each.
    run(units, { level: 3, where: (u) => (u.kind === 'highway-sedan' ? player.p : close(u)) }, 90);
    expect(units.list.some((u) => u.kind === 'patrol-sedan' && u.role === 'chase')).toBe(false);
    expect(units.active.filter((u) => u.kind === 'highway-sedan').length).toBeGreaterThanOrEqual(5);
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

  it('sends rammers from close ahead at level 3, out of sight', () => {
    const units = new Units(graph, seeded(3), [], sight);
    units.startChase(player);
    // Up to the first ambush (later on it may chase off somewhere and drop out).
    let ambush: ReturnType<typeof run>[number] | undefined;
    for (let t = 0; t < AMBUSH.every[2] * 4 && !ambush; t += 1) ambush = run(units, { level: 3 }, 1).find((e) => e.type === 'ambush');
    expect(ambush).toBeDefined();
    const u = units.get(ambush!.id)!;
    expect(u.kind).toBe('light-suv');
    expect(u.place).toBe('rammer');
    // Ahead of the player, not far, a building in the way.
    expect(alongOf(u.spot.p)).toBeGreaterThan(0);
    expect(dist(u.spot.p, player.p)).toBeLessThan(AMBUSH.ahead[AMBUSH.ahead.length - 1] + 20);
    expect(sight.clear(player.p, u.spot.p)).toBe(false);
  });

  it('sets no ambush for a player the cops have lost', () => {
    const units = new Units(graph, seeded(3));
    units.startChase(player);
    expect(run(units, { level: 3, seen: false }, AMBUSH.every[2] * 4).some((e) => e.type === 'ambush')).toBe(false);
  });

  it('brings the first car of a new level soon after the level up', () => {
    const units = new Units(graph, seeded());
    units.startChase(player);
    run(units, { level: 2 }, 1);
    const events = run(units, { level: 3 }, UNITS.backupOnLevel + 0.5);
    expect(events.some((e) => e.type === 'joined' && units.get(e.id)?.kind === 'highway-sedan')).toBe(true);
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
    // The far one gets the second spot ahead (level 3 has one), whoever's nearest.
    expect([1, 2, 3, 4, 5].map((id) => at3.get(id))).toEqual(['left', 'behind', 'right', 'ahead', 'ahead-left']);
    const at1 = assignSlots(cops, player, 1);
    expect([...at1.values()].filter((s) => s !== 'behind').sort()).toEqual(['ahead', 'left']);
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
  it('join when they see the player, on top of a full lineup while there is a place, nobody dropping out for them', () => {
    const units = new Units(graph, seeded(), [], sight);
    run(units, { level: null }, 10);
    units.startChase(player);
    run(units, { level: 1, where: close }, 60);
    expect(units.chasers.length).toBe(LINEUP[0].chasers);
    const chasers = [...units.chasers];
    // More of them see the player than there are places.
    while (units.list.filter((u) => u.role === 'idle' || u.role === 'patrol').length < LINEUP[0].others + 1) units.placeNear(player.p, 1);
    const about = units.list.filter((u) => u.role === 'idle' || u.role === 'patrol');
    const was = about.map((u) => u.role);
    for (const u of about) units.spotted(u.id);
    about.forEach((u, i) => {
      expect(units.list).toContain(u);
      expect(u.role).toBe(i < LINEUP[0].others ? 'chase' : was[i]);
    });
    for (const u of chasers) expect(u.role).toBe('chase');
    expect(units.lineup.length).toBe(mostCops(1));
  });

  it('move up to a place of their own kind when one opens', () => {
    const units = new Units(graph, seeded(), [], sight);
    run(units, { level: null }, 10);
    units.startChase(player);
    run(units, { level: 1, where: close }, 60);
    const patrol = units.list.find((u) => u.role === 'patrol' || u.role === 'idle')!;
    units.spotted(patrol.id);
    expect(patrol.place).toBe('other');
    units.disable(units.chasers.find((u) => u.place === 'chaser')!.id);
    run(units, { level: 1, where: close }, 0.2);
    expect(patrol.place).toBe('chaser');
  });
});

describe('cops in plain view', () => {
  /** A clear spot down the player's road, `m` m ahead, in plain view. */
  const inView = (m: number): Point => {
    const p: Point = [player.p[0] + m * Math.cos(player.heading), player.p[1] + m * Math.sin(player.heading)];
    expect(sight.clear(player.p, p)).toBe(true);
    return p;
  };
  const spot = inView(60);

  it('never vanish, whatever the chase does: parked, roaming, leaving or wrecked', () => {
    for (const level of [1, 2, 3, 4]) {
      const units = new Units(graph, seeded(level + 20), [], sight);
      run(units, { level: null }, 20);
      units.startChase(player);
      // Everyone stands in plain view down the road, on the screen, for minutes.
      const known = new Map<number, Unit>();
      for (let t = 0; t < 150; t += 1) {
        run(units, { level, where: () => spot, onScreen: () => true }, 1);
        for (const u of units.list) if (u.live) known.set(u.id, u);
        for (const u of known.values()) {
          expect(units.list, `${u.role} at level ${level}`).toContain(u);
          expect(u.live, `${u.role} at level ${level}`).toBe(true);
        }
        if (t === 60) units.disable(units.chasers[0].id);
      }
      expect(known.size).toBeGreaterThan(LINEUP[level - 1].chasers);
    }
  });

  it('go once off the screen or behind a building for a while, and well off', () => {
    const units = new Units(graph, seeded(4), [], sight);
    const first = units.startChase(player);
    run(units, { level: 1, where: () => spot }, 5);
    units.disable(first.id);
    // In view: it lies there. Off the screen but close: still there. Far and on the screen: there too.
    const far = inView(UNITS.goneFrom + 20);
    run(units, { level: 1, where: () => spot, onScreen: () => true }, 30);
    expect(units.list).toContain(first);
    run(units, { level: 1, where: () => spot, onScreen: () => false }, 30);
    expect(units.list).toContain(first);
    run(units, { level: 1, where: () => spot, onScreen: () => true }, 1);
    run(units, { level: 1, where: () => far, onScreen: () => true }, 30);
    expect(units.list).toContain(first);
    // Far and off the screen: gone, but not at once.
    run(units, { level: 1, where: () => far, onScreen: () => false }, UNITS.goneAfter - 1);
    expect(units.list).toContain(first);
    run(units, { level: 1, where: () => far, onScreen: () => false }, 2);
    expect(units.list).not.toContain(first);
  });

  it('a chaser dropping out in view turns its lights off and drives away', () => {
    const units = new Units(graph, seeded(5), [], sight);
    const first = units.startChase(player);
    const stuck = inView(UNITS.stuckNear + 10);
    const events = run(units, { level: 1, where: (u) => (u === first ? stuck : close(u)), still: (u) => u === first, onScreen: () => true }, UNITS.stuckFor + 1);
    expect(events.some((e) => e.type === 'lost' && e.id === first.id)).toBe(true);
    expect(first.role).toBe('leave');
    expect(first.goal).not.toBeNull();
    expect(units.lineup).not.toContain(first);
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

  it('hangs the cops following behind back, each further than the one in front', () => {
    const units = new Units(graph, seeded(3), [], sight);
    units.startChase(player);
    run(units, { level: 4, where: close }, 120);
    const behind = units.chasers.filter((u) => u.slot === 'behind').map((u) => u.queue).sort((a, b) => a - b);
    expect(behind.length).toBeGreaterThan(2);
    expect(behind).toEqual(behind.map((_, i) => i));
    expect(units.chasers.filter((u) => u.slot !== 'behind').every((u) => u.queue === 0)).toBe(true);
    expect(queueBack(0)).toBe(0);
    expect(queueBack(2)).toBeGreaterThan(queueBack(1));
    expect(queueBack(50)).toBe(QUEUE.most);
  });

  it('drops a chaser stuck somewhere, and owes backup for it', () => {
    const units = new Units(graph, seeded());
    const first = units.startChase(player);
    const stuck: Point = [player.p[0] + 120, player.p[1]];
    const events = run(units, { level: 1, where: (u) => (u === first ? stuck : u.spot.p), still: (u) => u === first }, UNITS.stuckFor + 1);
    expect(events.some((e) => e.type === 'lost' && e.id === first.id)).toBe(true);
  });
});

describe('roadblocks and disabled units', () => {
  it('sets up a roadblock ahead at level 3, out of sight, its cars chasing once it has waited long enough', () => {
    const units = new Units(graph, seeded(5));
    units.startChase(player);
    let event: ReturnType<typeof run>[number] | undefined;
    for (let t = 0; t < ROADBLOCKS.first + ROADBLOCKS.every[2] * 4 && !event; t += 1) event = run(units, { level: 3 }, 1).find((e) => e.type === 'roadblock');
    expect(event).toBeDefined();
    expect(units.roadblocks.length).toBe(1);
    const b = units.roadblocks[0];
    expect(dist(b.p, player.p)).toBeGreaterThan(CHASE.sight);
    expect(b.pieces.length).toBeGreaterThan(0);
    const cars = units.list.filter((u) => u.role === 'block');
    expect(cars.map((u) => u.id).sort()).toEqual([...b.units].sort());
    expect(cars.every((u) => (u.kind === LINEUP[2].chaser || u.kind === 'light-suv') && u.live)).toBe(true);
    // In the chase's count, and only one at a time.
    expect(units.active.filter((u) => u.role === 'block').length).toBe(cars.length);
    run(units, { level: 3 }, ROADBLOCKS.for + 1);
    expect(units.list.filter((u) => u.role === 'block')).toEqual([]);
    expect(cars.filter((u) => units.list.includes(u)).every((u) => u.role === 'chase' || u.role === 'leave')).toBe(true);
    // The chase over: its pieces go.
    units.endChase();
    expect(units.roadblocks).toEqual([]);
  });

  it('sets up roadblocks and sends rammers with every chaser already there', () => {
    const units = new Units(graph, seeded(5), [], sight);
    units.startChase(player);
    run(units, { level: 2, where: close }, 90);
    let [block, ambush] = [0, 0];
    // The first two come early on: wrecked, to see more sent with the chasers all there.
    const wreck = () => units.lineup.filter((u) => u.place === 'rammer').forEach((u) => units.disable(u.id));
    for (let t = 0; t < 240; t += 1) {
      const full = units.lineup.filter((u) => u.place === 'chaser').length >= LINEUP[2].chasers;
      if (full) wreck();
      const events = run(units, { level: 3, where: close }, 1);
      if (full && events.some((e) => e.type === 'roadblock')) block++;
      if (full && events.some((e) => e.type === 'ambush')) ambush++;
      expect(new Set(units.list.filter((u) => u.role === 'block').map((u) => units.roadblocks.find((r) => r.units.includes(u.id))?.id)).size).toBeLessThanOrEqual(1);
      expect(units.list.filter((u) => u.role === 'lurk').length).toBeLessThanOrEqual(1);
    }
    expect(block).toBeGreaterThan(0);
    expect(ambush).toBeGreaterThan(0);
  });

  it('keeps a rammer in the chase once past the player, however full it is', () => {
    const units = new Units(graph, seeded(3), [], sight);
    units.startChase(player);
    let rammer: Unit | undefined;
    for (let t = 0; t < AMBUSH.every[2] * 6 && !rammer; t += 1) {
      const e = run(units, { level: 3, where: close }, 1).find((x) => x.type === 'ambush');
      if (e) rammer = units.get(e.id);
    }
    expect(rammer).toBeDefined();
    expect(rammer!.startSpeed).toBeGreaterThan(0);
    run(units, { level: 3, where: (u) => (u === rammer ? [player.p[0] - 30 * Math.cos(player.heading), player.p[1] - 30 * Math.sin(player.heading)] : close(u)) }, 90);
    expect(rammer!.role).toBe('chase');
    expect(rammer!.place).toBe('rammer');
    expect(units.lineup.filter((u) => u.place === 'chaser').length).toBe(LINEUP[2].chasers);
  });

  it('has a roadblock\'s cars join as others once past, while there is a place, else drive off', () => {
    const units = new Units(graph, seeded(5), [], sight);
    units.startChase(player);
    let [joined, left] = [0, 0];
    const was = new Map<number, Unit['role']>();
    for (let t = 0; t < 400; t += 1) {
      run(units, { level: 4, where: close }, 1);
      for (const u of units.list) {
        if (was.get(u.id) === 'block' && u.role === 'chase') joined++;
        if (was.get(u.id) === 'block' && u.role === 'leave') left++;
        was.set(u.id, u.role);
      }
      expect(units.lineup.filter((u) => u.place === 'other').length).toBeLessThanOrEqual(LINEUP[3].others);
    }
    expect(joined).toBeGreaterThan(0);
    expect(left).toBeGreaterThan(0);
  });

  it('puts a cop on a side street ahead from level 2, out it charges as the player gets near', () => {
    const units = new Units(graph, seeded(4), [], sight);
    units.startChase(player);
    let lurker: Unit | undefined;
    for (let t = 0; t < LURK.every[1] * 6 && !lurker; t += 1) {
      run(units, { level: 2, where: close }, 1);
      lurker = units.list.find((u) => u.role === 'lurk');
    }
    expect(lurker).toBeDefined();
    // Across the player's road, ahead.
    expect(alongOf(lurker!.spot.p)).toBeGreaterThan(0);
    expect(Math.abs(Math.cos(lurker!.spot.heading - player.heading))).toBeLessThan(0.6);
    // The player close: it charges.
    const near = { ...player, p: [lurker!.spot.p[0] - 10 * Math.cos(player.heading), lurker!.spot.p[1] - 10 * Math.sin(player.heading)] as Point };
    units.step({ player: near, mode: 'free', level: 2, reports: new Map([[lurker!.id, { p: lurker!.spot.p, seen: true }]]), seen: true }, 0.1);
    expect(lurker!.role).toBe('chase');
    expect(lurker!.charge).toBeGreaterThan(0);
  });

  it('swaps a chaser trailing far behind and getting no closer for one placed nearer', () => {
    const units = new Units(graph, seeded(2));
    const first = units.startChase(player);
    const back: Point = [player.p[0] - 120 * Math.cos(player.heading), player.p[1] - 120 * Math.sin(player.heading)];
    const events = run(units, { level: 1, where: (u) => (u === first ? back : close(u)), still: (u) => u === first }, UNITS.lostGrace + UNITS.trailFor + 1);
    expect(events.some((e) => e.type === 'lost' && e.id === first.id)).toBe(true);
  });

  it('waits for the next roadblock only once the last one is gone, and much sooner at level 4', () => {
    const units = new Units(graph, seeded(5));
    units.startChase(player);
    /** Seconds until a roadblock is set up at `level` (Infinity if none in `most` s). */
    const until = (level: number, most: number) => {
      for (let t = 0; t < most; t += 1) if (run(units, { level }, 1).some((e) => e.type === 'roadblock')) return t + 1;
      return Infinity;
    };
    const gone = (level: number) => {
      for (let t = 0; t < ROADBLOCKS.for + 5 && units.list.some((u) => u.role === 'block'); t += 1) run(units, { level }, 1);
      expect(units.list.some((u) => u.role === 'block')).toBe(false);
    };
    // Level 3: the first a few seconds in.
    expect(until(3, ROADBLOCKS.first + ROADBLOCKS.every[2] * 4)).toBeLessThan(Infinity);
    // While it's up, no second one; then, gone, the wait starts (a long one at level 3).
    gone(3);
    // Up to level 4: the next comes within `first` s (plus a few tries for a spot), not after level 3's wait.
    expect(until(4, ROADBLOCKS.every[2])).toBeLessThanOrEqual(ROADBLOCKS.first + ROADBLOCKS.retry * 3 + 1);
    // At level 4, the next one within `every` (and a few tries) of the last one going.
    gone(4);
    expect(until(4, ROADBLOCKS.every[2] * 2)).toBeLessThanOrEqual(ROADBLOCKS.every[3] * 1.3 + ROADBLOCKS.retry * 3 + 1);
  });

  it('tries for a roadblock again soon after one that came while the player was out of sight', () => {
    const units = new Units(graph, seeded(5));
    units.startChase(player);
    expect(run(units, { level: 4, seen: false }, ROADBLOCKS.every[3] * 3).some((e) => e.type === 'roadblock')).toBe(false);
    let t = 0;
    while (t < ROADBLOCKS.every[3] && !run(units, { level: 4 }, 1).some((e) => e.type === 'roadblock')) t += 1;
    expect(t + 1).toBeLessThanOrEqual(ROADBLOCKS.retry + 1);
  });

  it('sets up no roadblock below level 3', () => {
    const units = new Units(graph, seeded(5));
    units.startChase(player);
    expect(run(units, { level: 2 }, ROADBLOCKS.first + ROADBLOCKS.every[2] * 3).some((e) => e.type === 'roadblock')).toBe(false);
    expect(units.roadblocks).toEqual([]);
  });

  it('takes a disabled unit out of the chase where it lies, and holds the next backup a while', () => {
    const units = new Units(graph, seeded(2));
    const first = units.startChase(player);
    run(units, { level: 2 }, 1);
    expect(units.disable(first.id)).toBe(true);
    expect(first.role).toBe('disabled');
    expect(units.active.includes(first)).toBe(false);
    // Not twice, and not an idle unit.
    expect(units.disable(first.id)).toBe(false);
    // Still there near the player; gone once far off.
    run(units, { level: 2 }, 2);
    expect(units.list.includes(first)).toBe(true);
    run(units, { level: 2, where: (u) => (u === first ? [player.p[0] + CHASE.sight + 50, player.p[1]] : u.spot.p) }, UNITS.goneAfter + 1);
    expect(units.list.includes(first)).toBe(false);
    // Backup waits a while, then comes.
    expect(run(units, { level: 2 }, REPLACE_DISABLED.after[0] - 4).filter((e) => e.type === 'joined')).toEqual([]);
    const joined = run(units, { level: 2 }, REPLACE_DISABLED.after[1] - REPLACE_DISABLED.after[0] + 6).filter((e) => e.type === 'joined');
    expect(joined.length).toBeGreaterThan(0);
  });

  it('lets a cop keep its slot unless another is much nearer', () => {
    const p = slotPoint('ahead', player);
    const cops = [
      { id: 1, p: [p[0] - 10, p[1]] as Point, slot: 'ahead' as const },
      { id: 2, p: [p[0] - 2, p[1]] as Point },
    ];
    expect(assignSlots(cops, player, 1, ['ahead']).get(1)).toBe('ahead');
    cops[0].p = [p[0] - SLOT_KEEP - 10, p[1]];
    expect(assignSlots(cops, player, 1, ['ahead']).get(2)).toBe('ahead');
  });

  it('boxes the player in from ahead at every level', () => {
    const p = (slot: 'behind' | 'left' | 'right' | 'ahead') => slotPoint(slot, player);
    const cops = (['behind', 'left', 'right', 'ahead'] as const).map((s, i) => ({ id: i + 1, p: p(s) }));
    // Every level puts someone ahead.
    for (const level of [1, 2, 3, 4]) expect(assignSlots(cops, player, level).get(4)).toBe('ahead');
    expect(SLOTS_AHEAD.on).toBeLessThan(SLOTS_AHEAD.every);
  });
});
