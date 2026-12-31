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
import { spawnAhead } from './pursuit';
import { AMBUSH, BACKUP, LINEUP, isChaser, LURK, mostCops, PATROL, RELAY, REPLACE_DISABLED, searchSpot, street, STREET_WIDTH, UNITS, Units, WAVE, type Unit, type UnitReport } from './units';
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
const longRoads = graph.edges.map((e, i) => (e.main && e.forward && !e.oneway && e.length > 150 && Math.max(...e.z) < 0.5 ? i : -1)).filter((i) => i >= 0);
const midway = (edge: number): PlayerSpot => { const at = anchorPose(graph, { edge, s: graph.edges[edge].length / 2 }); return { p: at.p, heading: at.heading, speed: 15, z: 0 }; };
const road = longRoads[0];
const player = midway(road);
// What happens depends a lot on the streets around: a few tests only see what they check for on some of them. This one was found by trying them all.
const corners = midway(longRoads[11]);
// And on a proper street that goes on straight ahead for a while (where rammers come from).
const straightFor = (m: number): PlayerSpot => {
  let skip = 17; // found by trying them: a roadblock and rammers both get to come here
  for (const [i, e] of graph.edges.entries()) {
    if (!street(e) || e.length < 60 || Math.max(...e.z) > 0.5) continue;
    const at = anchorPose(graph, { edge: i, s: 20 });
    const on = spawnAhead(graph, { ...at, z: 0 }, m);
    if (on && Math.cos(Math.atan2(on.p[1] - at.p[1], on.p[0] - at.p[0]) - at.heading) > 0.995 && Math.cos(on.heading - at.heading) < -0.95 && skip-- <= 0) return { p: at.p, heading: at.heading, speed: 15, z: 0 };
  }
  throw new Error('no straight street on the map');
};
const straight = straightFor(AMBUSH.far[0]);
const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
/** Chasers reporting from close behind the player (they've caught up); the rest where they were put. */
const closeTo = (me: PlayerSpot) => (u: Unit): Point => (u.role === 'chase' ? [me.p[0] - 20 * Math.cos(me.heading), me.p[1] - 20 * Math.sin(me.heading)] : u.spot.p);
const close = closeTo(player);
const alongOf = (p: Point, me = player) => (p[0] - me.p[0]) * Math.cos(me.heading) + (p[1] - me.p[1]) * Math.sin(me.heading);
const sight = new SightLines(map.buildings);

/**
 * Steps the units for `seconds`, every live unit reporting from `where` (by default where
 * it was put), rocking back and forth a few meters as cars on the move would (`still`: not
 * that one), not seeing the player (`seen`: some cop does, by default). `onScreen`: in the
 * camera's view (by default it may be).
 */
function run(units: Units, w: { level: number | null; mode?: 'free' | 'run' | 'alerted'; where?: (u: Unit) => Point; still?: (u: Unit) => boolean; onScreen?: (u: Unit) => boolean; seen?: boolean; lastSeen?: Point; me?: PlayerSpot }, seconds: number) {
  const events = [];
  for (let t = 0; t < seconds; t += 0.1) {
    const reports = new Map<number, UnitReport>();
    for (const u of units.list) {
      if (!u.live) continue;
      const p = w.where?.(u) ?? u.spot.p;
      const rock = w.still?.(u) ? 0 : 3 * Math.sin(t * 2);
      reports.set(u.id, { p: [p[0] + rock, p[1]], seen: false, onScreen: w.onScreen?.(u) });
    }
    events.push(...units.step({ player: w.me ?? player, mode: w.mode ?? 'free', level: w.level, reports, seen: w.seen ?? true, lastSeen: w.lastSeen }, 0.1));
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
      run(units, { level: null, me: corners }, 1);
      for (const u of units.list) {
        if (u.role !== 'idle' || dist(u.spot.p, corners.p) > UNITS.wakeHidden || sight.clear(corners.p, u.spot.p)) continue;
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
      const chasers = units.lineup.filter((u) => u.place === 'chaser');
      expect(chasers.every((u) => isChaser(l, u.kind))).toBe(true);
      expect(chasers.length).toBe(l.chasers);
      // Its other car among them, as many as it has.
      if (l.also) expect(chasers.filter((u) => u.kind === l.also!.kind).length).toBe(l.also.count);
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
    const patrol = (u: Unit) => u.kind === 'patrol-sedan' || u.kind === 'patrol-hatch';
    // The Highway Sedans stay where they came in: no patrol car leaves.
    run(units, { level: 3, where: (u) => (u.kind === 'highway-sedan' ? u.spot.p : close(u)) }, 15);
    expect(units.active.filter(patrol).length).toBe(sedans);
    expect(units.active.some((u) => u.kind === 'highway-sedan')).toBe(true);
    // They arrive: a patrol car leaves for each.
    run(units, { level: 3, where: (u) => (u.kind === 'highway-sedan' ? player.p : close(u)) }, 90);
    expect(units.list.some((u) => patrol(u) && u.role === 'chase')).toBe(false);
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
    for (const u of joined) expect(dist(u.spot.p, player.p)).toBeLessThan(UNITS.lost[0]);
  });

  it("sends rammers down the player's own road at level 3, in front of them and facing them: hidden, or else far off", () => {
    const units = new Units(graph, seeded(3), [], sight);
    units.startChase(straight);
    // Up to the first ambush (later on it may chase off somewhere and drop out).
    let ambush: ReturnType<typeof run>[number] | undefined;
    for (let t = 0; t < 90 && !ambush; t += 1) ambush = run(units, { level: 3, me: straight, where: closeTo(straight) }, 1).find((e) => e.type === 'ambush');
    expect(ambush).toBeDefined();
    const u = units.get(ambush!.id)!;
    expect(u.kind).toBe('light-suv');
    expect(u.place).toBe('rammer');
    // Dead ahead, not round a bend or out of a side street.
    const ahead = alongOf(u.spot.p, straight);
    const d = dist(u.spot.p, straight.p);
    expect(ahead).toBeGreaterThan(AMBUSH.ahead[0] * 0.8);
    expect(Math.sqrt(d * d - ahead * ahead)).toBeLessThanOrEqual(ahead * AMBUSH.straight);
    expect(Math.cos(u.spot.heading - straight.heading)).toBeLessThan(-0.8);
    if (sight.clear(straight.p, u.spot.p)) expect(d).toBeGreaterThan(AMBUSH.far[0] * 0.8);
  });

  it('sends two rammers together at levels 3 and 4, one behind the other, and one truck in the manhunt', () => {
    const long = straightFor(AMBUSH.far[4]);
    for (const [level, kind, most] of [[3, 'light-suv', 2], [4, 'heavy-suv', 2], [5, 'armored-truck', 1]] as const) {
      const units = new Units(graph, seeded(3), [], sight);
      units.startChase(long);
      let pack: Unit[] = [];
      for (let t = 0; t < 400 && pack.length < most; t += 1) {
        run(units, { level, me: long }, 1);
        const now = units.list.filter((u) => u.role === 'ambush');
        if (now.length > pack.length) pack = now;
        expect(now.length).toBeLessThanOrEqual(most);
      }
      expect(pack.map((u) => u.kind), `level ${level}`).toEqual(Array(most).fill(kind));
      if (most < 2) continue;
      const apart = dist(pack[1].spot.p, long.p) - dist(pack[0].spot.p, long.p);
      expect(apart).toBeGreaterThanOrEqual(AMBUSH.behind[0]);
      expect(apart).toBeLessThanOrEqual(AMBUSH.behind[1]);
    }
  });

  it('never leaves nobody searching: backup comes from further out when the player hides by where they were last seen', () => {
    for (let seed = 1; seed <= 6; seed++) {
      const units = new Units(graph, seeded(seed), [], sight);
      units.startChase(player);
      run(units, { level: 5, seen: false, lastSeen: player.p }, 40);
      expect(units.chasers.length, `seed ${seed}`).toBeGreaterThan(0);
    }
  });

  it('sets no ambush for a player the cops have lost', () => {
    const units = new Units(graph, seeded(3));
    units.startChase(player);
    expect(run(units, { level: 3, seen: false }, 90).some((e) => e.type === 'ambush')).toBe(false);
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

describe('the manhunt (level 5)', () => {
  it('is Heavy SUVs with two pickups among them, up to 16 with one truck, coming at the player on their own road', () => {
    const units = new Units(graph, seeded(5), [], sight);
    units.startChase(straight);
    const where = closeTo(straight);
    const kinds = new Map<number, string>();
    let [trucks, pickups] = [0, 0];
    let most = 0;
    for (let t = 0; t < 150; t++) {
      run(units, { level: 5, where, me: straight }, 1);
      for (const u of units.lineup) {
        if (!kinds.has(u.id) && u.kind === 'armored-truck') {
          const along = alongOf(u.spot.p, straight);
          expect(along).toBeGreaterThan(80);
          expect(Math.cos(u.spot.heading - straight.heading)).toBeLessThan(-0.8);
        }
        kinds.set(u.id, u.kind);
      }
      trucks = Math.max(trucks, units.lineup.filter((u) => u.kind === 'armored-truck').length);
      pickups = Math.max(pickups, units.lineup.filter((u) => u.kind === 'ram-pickup').length);
      expect(units.lineup.every((u) => u.kind !== 'ram-pickup' || u.role === 'chase')).toBe(true);
      most = Math.max(most, units.lineup.length);
    }
    expect(trucks).toBe(1);
    expect(pickups).toBe(2);
    expect(most).toBeLessThanOrEqual(mostCops(5));
    expect(mostCops(5)).toBe(16);
    expect(most).toBeGreaterThan(10);
    expect(units.lineup.filter((u) => u.kind === 'heavy-suv').length).toBeGreaterThan(6);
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

describe('a wave for the disabled ones', () => {
  it('comes from level 3 on, two or three together, sooner at higher levels, and nobody before it', () => {
    for (const level of [3, 4, 5]) {
      const units = new Units(graph, seeded(level), [], sight);
      units.startChase(player);
      run(units, { level, where: close }, 120);
      const wait = WAVE.after[level - 3];
      const chasers = () => units.lineup.filter((u) => u.place === 'chaser');
      expect(chasers().length).toBe(LINEUP[level - 1].chasers);
      for (const u of chasers().slice(0, 2)) units.disable(u.id);
      const gone = (u: Unit): Point => (u.role === 'disabled' ? [player.p[0], player.p[1] + 700] : close(u));
      run(units, { level, where: gone }, wait - 1);
      expect(chasers().length).toBe(LINEUP[level - 1].chasers - 2);
      run(units, { level, where: gone }, 2.5);
      expect(chasers().length).toBe(LINEUP[level - 1].chasers);
    }
  });

  it('comes in already driving, from level 3 on', () => {
    for (const level of [1, 4]) {
      const units = new Units(graph, seeded(11), [], sight);
      const first = units.startChase(player);
      const came: Unit[] = [];
      for (let t = 0; t < 60; t += 1) {
        run(units, { level, where: close }, 1);
        for (const u of units.chasers) if (u !== first && !came.includes(u) && u.place === 'chaser') came.push(u);
      }
      expect(came.length).toBeGreaterThan(1);
      const rolling = came.filter((u) => u.startSpeed > 0).length;
      if (level === 1) expect(rolling).toBe(0);
      else expect(rolling).toBeGreaterThan(came.length / 2);
    }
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

  it('with everyone behind a player on the move, the next ones come in from in front, out of their sight, from alert 2 on', () => {
    // Down a straight street with side streets off it.
    const me = { ...straight, speed: 20 };
    const share = (level: number) => {
      let [front, all] = [0, 0];
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        const units = new Units(graph, seeded(seed), [], sight);
        units.startChase(me);
        const came = run(units, { level, where: closeTo(me), me }, 60).filter((e) => e.type === 'joined');
        for (const e of came) {
          const u = units.get(e.id);
          if (!u) continue;
          all++;
          if (alongOf(u.spot.p, me) > 0) front++;
          expect(sight.clear(me.p, u.spot.p) && dist(u.spot.p, me.p) < UNITS.popIn && alongOf(u.spot.p, me) > 0).toBe(false);
        }
      }
      return front / Math.max(1, all);
    };
    expect(BACKUP.front.want[0]).toBe(0);
    expect(share(3)).toBeGreaterThan(0.6);
  });

  it('hangs the cops following behind back, each further than the one in front', () => {
    const units = new Units(graph, seeded(3), [], sight);
    units.startChase(corners);
    run(units, { level: 2, where: closeTo(corners), me: corners }, 120);
    const behind = units.chasers.filter((u) => u.part.slot === 'behind' && !u.part.in).map((u) => u.part.queue).sort((a, b) => a - b);
    expect(behind.length).toBeGreaterThan(1);
    expect(behind).toEqual(behind.map((_, i) => i));
    expect(units.chasers.filter((u) => u.part.slot !== 'behind').every((u) => u.part.queue === 0)).toBe(true);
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
  it('sets up a roadblock ahead at level 3, out of sight, its cars out of the chase once it has waited long enough', () => {
    const units = new Units(graph, seeded(5));
    units.startChase(player);
    let event: ReturnType<typeof run>[number] | undefined;
    for (let t = 0; t < 160 && !event; t += 1) event = run(units, { level: 3 }, 1).find((e) => e.type === 'roadblock');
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
    // Done waiting: they stay where they are, not counted, but for one with hardly anyone else after the player.
    const left = cars.filter((u) => units.list.includes(u));
    expect(left.every((u) => (u.role === 'block' && u.done) || u.role === 'chase')).toBe(true);
    expect(left.filter((u) => u.role === 'chase').length).toBeLessThanOrEqual(1);
    expect(units.active.some((u) => u.done)).toBe(false);
    // The chase over: its pieces go.
    units.endChase();
    expect(units.roadblocks).toEqual([]);
  });

  it('sets up roadblocks and sends rammers with every chaser already there', () => {
    const units = new Units(graph, seeded(5), [], sight);
    units.startChase(straight);
    run(units, { level: 2, where: closeTo(straight), me: straight }, 90);
    let [block, ambush] = [0, 0];
    // The first two come early on: wrecked, to see more sent with the chasers all there.
    const wreck = () => units.lineup.filter((u) => u.place === 'rammer').forEach((u) => units.disable(u.id));
    for (let t = 0; t < 240; t += 1) {
      const full = units.lineup.filter((u) => u.place === 'chaser').length >= LINEUP[2].chasers;
      if (full) wreck();
      const events = run(units, { level: 3, where: (u) => (u.role === 'disabled' ? [straight.p[0], straight.p[1] + 700] : closeTo(straight)(u)), me: straight }, 1);
      if (full && events.some((e) => e.type === 'roadblock')) block++;
      if (full && events.some((e) => e.type === 'ambush')) ambush++;
      expect(new Set(units.list.filter((u) => u.role === 'block').map((u) => units.roadblocks.find((r) => r.units.includes(u.id))?.id)).size).toBeLessThanOrEqual(1);
      expect(units.list.filter((u) => u.role === 'lurk').length).toBeLessThanOrEqual(2);
    }
    expect(block).toBeGreaterThan(0);
    expect(ambush).toBeGreaterThan(0);
  });

  /** A chase at level 3 up to its first rammer, `near` cops close to the player the whole time (the rest far off), then the rammer past them. */
  const ramPast = (near: number) => {
    const units = new Units(graph, seeded(3), [], sight);
    units.startChase(straight);
    const far: Point = [straight.p[0], straight.p[1] + UNITS.fewNear + 40];
    let rammer: Unit | undefined;
    const where = (u: Unit): Point => (units.chasers.filter((x) => x !== rammer).indexOf(u) >= near ? far : closeTo(straight)(u));
    for (let t = 0; t < 400 && !rammer; t += 1) {
      const e = run(units, { level: 3, where, me: straight }, 1).find((x) => x.type === 'ambush');
      if (e) rammer = units.get(e.id);
    }
    expect(rammer).toBeDefined();
    expect(rammer!.startSpeed).toBeGreaterThan(0);
    expect(units.list.filter((u) => u.role === 'ambush').length).toBe(1);
    const past: Point = [straight.p[0] - 30 * Math.cos(straight.heading), straight.p[1] - 30 * Math.sin(straight.heading)];
    run(units, { level: 3, where: (u) => (u === rammer ? past : where(u)), me: straight }, 1);
    return rammer!;
  };

  it('sends a rammer that missed away, unless hardly anyone is after the player', () => {
    expect(ramPast(9).role).toBe('leave');
    expect(ramPast(UNITS.few).role).toBe('chase');
  });

  it("leaves a roadblock's cars where they stand once past, one joining only with hardly anyone after the player", () => {
    const joins = (near: number) => {
      const units = new Units(graph, seeded(5), [], sight);
      units.startChase(player);
      const far: Point = [player.p[0], player.p[1] + UNITS.fewNear + 40];
      const where = (u: Unit): Point => (u.role === 'chase' && units.chasers.indexOf(u) >= near ? far : close(u));
      const was = new Map<number, Unit['role']>();
      const joined = new Map<number, number>();
      let done = 0;
      for (let t = 0; t < 400; t += 1) {
        run(units, { level: 4, where }, 1);
        for (const u of units.list) {
          if (was.get(u.id) === 'block' && u.role === 'chase' && !u.charge) {
            const b = units.roadblocks.find((r) => r.units.includes(u.id))!;
            joined.set(b.id, (joined.get(b.id) ?? 0) + 1);
          }
          expect(was.get(u.id) === 'block' && u.role === 'leave').toBe(false);
          if (u.done) done++;
          was.set(u.id, u.role);
        }
        expect(units.lineup.filter((u) => u.place === 'other').length).toBeLessThanOrEqual(LINEUP[3].others);
      }
      expect(done).toBeGreaterThan(0);
      return [...joined.values()];
    };
    expect(joins(9)).toEqual([]);
    const few = joins(0);
    expect(few.length).toBeGreaterThan(0);
    expect(Math.max(...few)).toBe(1);
  });

  it('puts a cop on a side street ahead from level 3, its lights coming on just before it charges out', () => {
    const units = new Units(graph, seeded(4), [], sight);
    units.startChase(player);
    let lurker: Unit | undefined;
    for (let t = 0; t < 200 && !lurker; t += 1) {
      run(units, { level: 3, where: close }, 1);
      lurker = units.list.find((u) => u.role === 'lurk');
    }
    expect(lurker).toBeDefined();
    // Across the player's road, ahead.
    expect(alongOf(lurker!.spot.p)).toBeGreaterThan(0);
    expect(Math.abs(Math.cos(lurker!.spot.heading - player.heading))).toBeLessThan(0.6);
    // The player coming up to it: its lights first, then it charges.
    const from = (m: number) => {
      const near = { ...player, p: [lurker!.spot.p[0] - m * Math.cos(player.heading), lurker!.spot.p[1] - m * Math.sin(player.heading)] as Point };
      units.step({ player: near, mode: 'free', level: 3, reports: new Map([[lurker!.id, { p: lurker!.spot.p, seen: true }]]), seen: true }, 0.1);
    };
    from(LURK.near + player.speed * (LURK.eta + LURK.warn * 0.5));
    expect(lurker!.role).toBe('lurk');
    expect(lurker!.warn).toBe(true);
    from(10);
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

  it('sets up a small roadblock at level 2, two of its own cars, and none at level 1', () => {
    const at = (level: number) => {
      const units = new Units(graph, seeded(5));
      units.startChase(player);
      let found: Unit[] | null = null;
      for (let t = 0; t < 160 && !found; t += 1) if (run(units, { level }, 1).some((e) => e.type === 'roadblock')) found = units.list.filter((u) => u.role === 'block');
      return found;
    };
    expect(at(1)).toBeNull();
    expect(at(2)!.map((u) => u.kind)).toEqual(['patrol-sedan', 'patrol-sedan']);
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
    expect(run(units, { level: 2 }, REPLACE_DISABLED.after[0] - 6.5).filter((e) => e.type === 'joined')).toEqual([]);
    const joined = run(units, { level: 2 }, REPLACE_DISABLED.after[1] - REPLACE_DISABLED.after[0] + 9).filter((e) => e.type === 'joined');
    expect(joined.length).toBeGreaterThan(0);
  });

  it('counts one disabled on its way out of the chase too', () => {
    const units = new Units(graph, seeded(2));
    const first = units.startChase(player);
    run(units, { level: 2 }, 1);
    first.role = 'leave';
    expect(units.disable(first.id)).toBe(true);
    expect(first.role).toBe('disabled');
  });

  it('has some of the ones driving off come back in when they see the player again', () => {
    let [back, off] = [0, 0];
    for (let seed = 1; seed < 9; seed++) {
      const units = new Units(graph, seeded(seed), [], sight);
      units.startChase(player);
      const left = new Set<number>();
      for (let t = 0; t < 500; t++) {
        // Those driving off still see the player, from close by.
        const reports = new Map<number, UnitReport>(units.list.filter((u) => u.live).map((u) => [u.id, { p: [close(u)[0] + 3 * Math.sin(t), close(u)[1]] as Point, seen: u.role === 'leave' }]));
        for (const u of units.list) if (u.role === 'leave') reports.set(u.id, { p: [player.p[0] - 50 + 3 * Math.sin(t), player.p[1]], seen: true });
        units.step({ player, mode: 'free', level: 4, reports, seen: true }, 0.25);
        for (const u of units.list) {
          if (u.role === 'leave' && !left.has(u.id)) {
            left.add(u.id);
            off++;
          } else if (u.role === 'chase' && left.delete(u.id)) back++;
        }
      }
    }
    expect(back).toBeGreaterThan(0);
    expect(back).toBeLessThan(off);
  });

  it('sends the Armored Truck to ram only: past the player it drives off, and never joins the chase', () => {
    const units = new Units(graph, seeded(3), [], sight);
    units.startChase(straight);
    let gone = 0;
    const was = new Map<number, Unit['role']>();
    for (let t = 0; t < 400; t += 1) {
      run(units, { level: 5, where: (u) => (u.kind === 'armored-truck' && u.roleTime > 2 ? [straight.p[0] - 30 * Math.cos(straight.heading), straight.p[1] - 30 * Math.sin(straight.heading)] : closeTo(straight)(u)), me: straight }, 1);
      for (const u of units.list) {
        if (u.kind !== 'armored-truck') continue;
        expect(u.role).not.toBe('chase');
        if (was.get(u.id) === 'ambush' && u.role === 'leave') gone++;
        was.set(u.id, u.role);
      }
    }
    expect(gone).toBeGreaterThan(0);
  });
});

describe('a player at full speed on a straight', () => {
  // Somewhere the road goes on past what's drawn.
  const long = straightFor(UNITS.popIn + 10);
  const me: PlayerSpot = { ...long, speed: 45 };
  /** A chase at `level`, everyone reporting `back` m behind. */
  const lined = (level: number, back: number, seconds: number, speed = 45) => {
    const units = new Units(graph, seeded(5), [], sight);
    units.startChase({ ...me, speed });
    const came: Unit[] = [];
    const where = (u: Unit): Point => {
      if (!came.includes(u)) came.push(u);
      const ahead = alongOf(u.spot.p, me) > 60 && u.roleTime < 8;
      return ahead ? u.spot.p : [me.p[0] - (back + (u.id % 9) * 4) * Math.cos(me.heading), me.p[1] - (back + (u.id % 9) * 4) * Math.sin(me.heading)];
    };
    run(units, { level, me: { ...me, speed }, where }, seconds);
    return { units, came };
  };

  it('gets cops further down the road, already driving the same way and slower, never in plain view', () => {
    const { came } = lined(5, 30, 40);
    const front = came.filter((u) => u.role !== 'ambush' && u.role !== 'block' && u.startSpeed > 0 && alongOf(u.spot.p, me) > 150 && Math.cos(u.spot.heading - me.heading) > 0.8);
    expect(front.length).toBeGreaterThan(1);
    for (const u of front) {
      expect(u.startSpeed).toBeLessThan(me.speed * 0.95);
      expect(dist(u.spot.p, me.p)).toBeGreaterThan(me.speed * RELAY.eta * 0.75);
      expect(dist(u.spot.p, me.p) > UNITS.popIn || !sight.clear(me.p, u.spot.p)).toBe(true);
    }
  });

  it('cuts the line behind, and only at speed from the level that does', () => {
    const swapped = (level: number, speed: number) => {
      const { came } = lined(level, 30, 40, speed);
      // Going the player's way: backup out of a side street that far ahead comes at every level.
      return came.filter((u) => u.startSpeed > 0 && alongOf(u.spot.p, me) > 150 && Math.cos(u.spot.heading - me.heading) > 0.8).length;
    };
    expect(swapped(2, 45)).toBe(0);
    expect(swapped(5, 45)).toBeGreaterThan(swapped(5, 12));
  });
});

describe('too many cars about', () => {
  it('lets the ones driving off behind the buildings go sooner', () => {
    const left = (more: number) => {
      const units = new Units(graph, seeded(3), [], sight);
      units.startChase(player);
      // Off to the side, nearer than they'd usually go from, off the screen all along.
      const at = (u: Unit): Point => [player.p[0] - (UNITS.goneNear + 20) * Math.cos(player.heading), player.p[1] - (UNITS.goneNear + 20) * Math.sin(player.heading) + (u.id % 5)];
      const add = (units as unknown as { add: (kind: string, role: string, spot: Unit['spot']) => Unit }).add.bind(units);
      for (let i = 0; i < more; i++) add('patrol-sedan', 'leave', { p: player.p, heading: 0, z: 0 });
      run(units, { level: 1, where: at, onScreen: () => false }, UNITS.goneAfter + 1);
      return units.list.filter((u) => u.role === 'leave').length;
    };
    expect(left(4)).toBe(4);
    expect(left(UNITS.crowd + 4)).toBeLessThanOrEqual(UNITS.crowd);
  });
});
