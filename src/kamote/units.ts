/**
 * Kamote Mode's cops as a force: which units there are, what each is doing, and which
 * are real cars in the physics right now. Pure (the road graph, no three.js or React):
 * the game session steps it once a frame; the drive draws a cop car (scene/CopCar.tsx)
 * for each live unit and reports back where it is and whether it sees the player.
 *
 * - **Idle units** wait parked at the curb by junctions, `UNITS.idleNear` to
 *   `UNITS.idleFar` m around the player, lights off, `idleCount` of them (by the quality's
 *   cop cap); ones left far behind are put somewhere new, out of sight (past a cop's
 *   sight, `CHASE.sight`). Near the player (`wake` m) they're real cars, and can see a
 *   violation: that starts a chase (the game session's call), with that unit first.
 *   During a cargo run they're all away. After a run with violations, a few wait near
 *   the drop-off (`placeNear`).
 * - **The chase's lineup** follows the alert level (`LINEUP`): up to 3 Patrol Sedans at
 *   level 1; up to 5 Tuners at 2; up to 6 Tuners and 2 Light SUVs at 3; up to 8
 *   Interceptors and 2 SUVs at 4, never more than the quality's cap of live cops.
 * - **Reinforcements**, one every `reinforceEvery` s while there's room: the nearest idle
 *   unit of the right kind lights up and joins, or a new one comes in from a junction
 *   `sideNear` to `sideFar` m away (never in sight, never right behind as a pack).
 * - **Falling back**: after a level up, units of the old kind leave one by one as the new
 *   ones arrive (a swap per reinforcement), driving away; they're gone once out of
 *   sight far enough, or after `leaveFor` s.
 * - **Ambushers** (levels 3 and 4) come down the road ahead of the player, head on, every
 *   so often by chance (`AMBUSH`); once past the player (or after `AMBUSH.for` s) they
 *   chase like the rest.
 * - **Slots**: about once a second each chasing unit gets a spot round the player
 *   (kamote/pursuit.ts `SlotName`): the nearest cop to each spot takes it, in order;
 *   level 1 uses behind and one loose door, level 2 adds the other door, 3 and 4 the spot
 *   ahead too. The rest follow behind.
 */
import type { CopId } from '../car/cops';
import type { Point } from '../map/types';
import { anchorPose, type RoadGraph } from '../routing/graph';
import { CHASE, type PlayerSpot } from './chase';
import { slotPoint, spawnBehind, type SlotName, type Spot } from './pursuit';

export type UnitRole = 'idle' | 'chase' | 'ambush' | 'leave';

export interface Unit {
  id: number;
  kind: CopId;
  role: UnitRole;
  /** Where it was put: parked there (idle), or where it came in from. */
  spot: Spot;
  /** No road was found there: the drive looks for open road nearby. */
  rough: boolean;
  /** A real car in the physics now (near the player, or in the chase). */
  live: boolean;
  /** Its place round the player in a chase, and whether it's the loose level 1 door. */
  slot: SlotName;
  loose: boolean;
  /** Seconds in this role. */
  roleTime: number;
  /** Where a leaving unit drives to. */
  goal: Spot | null;
}

/** What the drive reports for a live unit: where it is and whether it sees the player. */
export interface UnitReport {
  p: Point;
  seen: boolean;
}

/** Each alert level's units: the chasers' car and how many, and the ambushers'. */
export const LINEUP: { chaser: CopId; chasers: number; ambusher: CopId | null; ambushers: number }[] = [
  { chaser: 'patrol-sedan', chasers: 3, ambusher: null, ambushers: 0 },
  { chaser: 'tuner', chasers: 5, ambusher: null, ambushers: 0 },
  { chaser: 'tuner', chasers: 6, ambusher: 'light-suv', ambushers: 2 },
  { chaser: 'interceptor', chasers: 8, ambusher: 'suv', ambushers: 2 },
];

export const UNITS = {
  /** Idle units around the player, by the quality's cop cap (4, 6, 8 and up), and where (m from the player). */
  idleCount: [6, 7, 8],
  idleNear: 250,
  idleFar: 450,
  /** An idle unit (not live) this far from the player is put somewhere new. */
  idleDrop: 600,
  /** At least this far apart (m). */
  apart: 80,
  /** An idle unit becomes a real car within `wake` m of the player, and stops being one past `sleep`. */
  wake: 170,
  sleep: 230,
  /** Seconds between reinforcements, and before the first one; idle units this far (m) can join. */
  reinforceEvery: 6,
  reinforceFirst: 8,
  joinFrom: 700,
  /** New units come in from a junction this far from the player (m): out of every cop's sight. */
  sideNear: 170,
  sideFar: 300,
  /** The chase's first cop, when the player starts one from the modes menu: this far behind (m). */
  firstBack: 40,
  /** Leaving units: gone once this far (m) and unseen, or after `leaveFor` s (twice that whatever). */
  leaveGone: 150,
  leaveFor: 15,
  /** Seconds between slot handouts, and between looks for idle spots. */
  slotsEvery: 1,
  placeEvery: 1,
};

/** Ambushes: seconds between tries at each level (none at 1 and 2), the chance a try comes, how far ahead along the road (m, the first out of sight), and how long one lasts at most (s). */
export const AMBUSH = { every: [0, 0, 30, 20], chance: 0.6, ahead: [190, 240, 300], for: 25 };

/** The slots each alert level uses, in the order they're filled. */
export const SLOTS: SlotName[][] = [['behind', 'left'], ['behind', 'left', 'right'], ['behind', 'left', 'right', 'ahead'], ['behind', 'left', 'right', 'ahead']];

export type UnitEvent = { type: 'ambush'; id: number } | { type: 'joined'; id: number };

/** What the drive is doing, for the units: free roam, a cargo run (no cops), or alerted after one. */
export type CopMode = 'free' | 'run' | 'alerted';

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Hands out slots: for each slot of the level in order, the nearest cop to its spot that
 * has none yet; the rest go behind.
 */
export function assignSlots(cops: { id: number; p: Point }[], player: PlayerSpot, level: number): Map<number, SlotName> {
  const out = new Map<number, SlotName>();
  const names = SLOTS[Math.min(SLOTS.length, Math.max(1, level)) - 1];
  for (const slot of names) {
    const at = slotPoint(slot, player, level === 1);
    let best = -1;
    let bestD = Infinity;
    for (const c of cops) {
      if (out.has(c.id)) continue;
      const d = Math.hypot(c.p[0] - at[0], c.p[1] - at[1]);
      if (d < bestD) [best, bestD] = [c.id, d];
    }
    if (best < 0) break;
    out.set(best, slot);
  }
  for (const c of cops) if (!out.has(c.id)) out.set(c.id, 'behind');
  return out;
}

/** Junction nodes a unit can wait or come in at: on the ground, where three or more roads meet. */
function junctions(g: RoadGraph): number[] {
  const out: number[] = [];
  for (let n = 0; n < g.nodes.length; n++) {
    if (g.nodeZ[n] > 0.5) continue;
    const near = new Set<number>();
    for (const e of g.out[n]) near.add(g.edges[e].to);
    for (const e of g.inc[n]) near.add(g.edges[e].from);
    if (near.size >= 3 && g.inc[n].some((e) => g.edges[e].main)) out.push(n);
  }
  return out;
}

/**
 * A spot on a road arriving at junction `n`, a few meters before it, facing it: at the
 * right-hand curb (`park`) or in the right-hand lane. Null if no road there will do.
 */
function spotAt(g: RoadGraph, n: number, park: boolean, random: () => number): Spot | null {
  const options = g.inc[n].filter((ei) => {
    const e = g.edges[ei];
    return e.main && !e.roundabout && e.length - e.trimEnd - e.trimStart > 18 && Math.max(...e.z) < 0.5;
  });
  if (!options.length) return null;
  const ei = options[Math.floor(random() * options.length)];
  const e = g.edges[ei];
  const s = Math.max(e.trimStart + 2, e.length - e.trimEnd - 7);
  const pose = anchorPose(g, { edge: ei, s });
  const off = park ? Math.max(0, e.w / 2 - 1.1) : e.oneway ? 0 : Math.min(e.w / 4, 2);
  return { p: [pose.p[0] + Math.sin(pose.heading) * off, pose.p[1] - Math.cos(pose.heading) * off], heading: pose.heading, z: pose.z };
}

export class Units {
  readonly list: Unit[] = [];
  /** Bumped when the live units or their roles change (the drive re-renders its cops then). */
  version = 0;
  private readonly graph: RoadGraph;
  private readonly random: () => number;
  private readonly nodes: number[];
  private nextId = 1;
  private reinforceIn = 0;
  private ambushIn = 0;
  private slotsIn = 0;
  private placeIn = 0;

  constructor(graph: RoadGraph, random: () => number = Math.random) {
    this.graph = graph;
    this.random = random;
    this.nodes = junctions(graph);
  }

  /** Units in a chase (chasing or ambushing). */
  get active(): Unit[] {
    return this.list.filter((u) => u.role === 'chase' || u.role === 'ambush');
  }

  get(id: number): Unit | undefined {
    return this.list.find((u) => u.id === id);
  }

  private add(kind: CopId, role: UnitRole, spot: Spot, rough = false): Unit {
    const u: Unit = { id: this.nextId++, kind, role, spot, rough, live: role !== 'idle', slot: 'behind', loose: false, roleTime: 0, goal: null };
    this.list.push(u);
    this.version++;
    return u;
  }

  private remove(u: Unit) {
    this.list.splice(this.list.indexOf(u), 1);
    this.version++;
  }

  private setRole(u: Unit, role: UnitRole) {
    if (u.role === role) return;
    u.role = role;
    u.roleTime = 0;
    if (role !== 'idle') u.live = true;
    this.version++;
  }

  /** A junction spot `near` to `far` m from `center`, at least `UNITS.apart` from other units; leaning toward `toward` (rad) if given. */
  private findSpot(center: Point, near: number, far: number, park: boolean, toward?: number): Spot | null {
    const g = this.graph;
    const band = this.nodes.filter((n) => {
      const d = Math.hypot(g.nodes[n][0] - center[0], g.nodes[n][1] - center[1]);
      return d >= near && d <= far;
    });
    for (let tries = 0; tries < 24 && band.length; tries++) {
      const n = band[Math.floor(this.random() * band.length)];
      const at = g.nodes[n];
      if (toward !== undefined && tries < 12 && Math.cos(Math.atan2(at[1] - center[1], at[0] - center[0]) - toward) < -0.2) continue;
      const spot = spotAt(g, n, park, this.random);
      if (!spot) continue;
      if (this.list.some((u) => Math.hypot(u.spot.p[0] - spot.p[0], u.spot.p[1] - spot.p[1]) < UNITS.apart)) continue;
      return spot;
    }
    return null;
  }

  /** A chase starts. With a unit (an idle one that saw a violation), it goes first; else a new Patrol Sedan comes up behind the player. Returns the first unit. */
  startChase(player: PlayerSpot, from?: number): Unit {
    this.reinforceIn = UNITS.reinforceFirst;
    this.ambushIn = 0;
    this.slotsIn = 0;
    const u = from !== undefined ? this.get(from) : undefined;
    if (u) {
      this.setRole(u, 'chase');
      return u;
    }
    const spot = spawnBehind(this.graph, player, UNITS.firstBack);
    const back: Spot = { p: [player.p[0] - Math.cos(player.heading) * UNITS.firstBack, player.p[1] - Math.sin(player.heading) * UNITS.firstBack], heading: player.heading, z: player.z };
    return this.add(LINEUP[0].chaser, 'chase', spot ?? back, !spot);
  }

  /** The chase is over: its units go (the result covers the screen; idle ones stay). */
  endChase() {
    for (const u of [...this.list]) if (u.role !== 'idle') this.remove(u);
  }

  /** The cops are alerted near `center` (a run's drop-off): `count` idle units wait near it, the farthest idle ones making way. */
  placeNear(center: Point, count: number) {
    for (let i = 0; i < count; i++) {
      const spot = this.findSpot(center, 40, 220, true);
      if (!spot) break;
      const idle = this.list.filter((u) => u.role === 'idle' && !u.live);
      if (idle.length >= UNITS.idleCount[2]) {
        idle.sort((a, b) => Math.hypot(b.spot.p[0] - center[0], b.spot.p[1] - center[1]) - Math.hypot(a.spot.p[0] - center[0], a.spot.p[1] - center[1]));
        this.remove(idle[0]);
      }
      this.add('patrol-sedan', 'idle', spot);
    }
  }

  /** Live idle units that see the player, nearest first (a violation in their sight starts a chase). */
  watching(reports: Map<number, UnitReport>, player: Point): Unit[] {
    return this.list
      .filter((u) => u.role === 'idle' && u.live && reports.get(u.id)?.seen)
      .sort((a, b) => dist(reports.get(a.id)!.p, player) - dist(reports.get(b.id)!.p, player));
  }

  /**
   * One frame. `chase` is the chase's alert level (null: none on); `cap`, the most real cop
   * cars at once (the quality's); `reports`, what the drive said of each live unit.
   */
  step(w: { player: PlayerSpot; mode: CopMode; level: number | null; cap: number; reports: Map<number, UnitReport> }, dt: number): UnitEvent[] {
    const events: UnitEvent[] = [];
    const { player, reports } = w;
    const at = (u: Unit) => reports.get(u.id)?.p ?? u.spot.p;
    for (const u of this.list) u.roleTime += dt;

    // Leaving units: gone once far and unseen, or after a while.
    for (const u of [...this.list]) {
      if (u.role !== 'leave') continue;
      const r = reports.get(u.id);
      const far = dist(at(u), player.p) > UNITS.leaveGone;
      if ((r && !r.seen && (far || u.roleTime > UNITS.leaveFor)) || u.roleTime > 2 * UNITS.leaveFor) this.remove(u);
    }
    // Ambushers past the player (or after a while) chase like the rest.
    for (const u of this.list) {
      if (u.role !== 'ambush') continue;
      const p = at(u);
      const along = (p[0] - player.p[0]) * Math.cos(player.heading) + (p[1] - player.p[1]) * Math.sin(player.heading);
      if (along < -10 || u.roleTime > AMBUSH.for) this.setRole(u, 'chase');
    }

    // Idle units: put somewhere new when far behind; topped up to their count (not during a run).
    this.placeIn -= dt;
    if (w.mode !== 'run' && this.placeIn <= 0) {
      this.placeIn = UNITS.placeEvery;
      for (const u of [...this.list]) if (u.role === 'idle' && !u.live && dist(u.spot.p, player.p) > UNITS.idleDrop) this.remove(u);
      const want = UNITS.idleCount[w.cap >= 8 ? 2 : w.cap >= 6 ? 1 : 0];
      if (this.list.filter((u) => u.role === 'idle').length < want) {
        const spot = this.findSpot(player.p, UNITS.idleNear, UNITS.idleFar, true, player.heading);
        if (spot) this.add('patrol-sedan', 'idle', spot);
      }
    }

    if (w.level !== null) this.manageChase(w.level, w.cap, player, reports, at, dt, events);

    // Live: every unit in the chase or leaving; idle ones near the player while there's room.
    let live = this.list.filter((u) => u.role !== 'idle').length;
    const idle = this.list.filter((u) => u.role === 'idle').sort((a, b) => dist(a.spot.p, player.p) - dist(b.spot.p, player.p));
    for (const u of idle) {
      const d = dist(at(u), player.p);
      const want = w.mode !== 'run' && d < (u.live ? UNITS.sleep : UNITS.wake) && live < w.cap;
      if (want) live++;
      if (want !== u.live) {
        u.live = want;
        this.version++;
      }
    }
    return events;
  }

  private manageChase(level: number, cap: number, player: PlayerSpot, reports: Map<number, UnitReport>, at: (u: Unit) => Point, dt: number, events: UnitEvent[]) {
    const lineup = LINEUP[Math.min(LINEUP.length, Math.max(1, level)) - 1];
    const most = Math.min(lineup.chasers + lineup.ambushers, cap);
    const busy = () => this.list.filter((u) => u.role !== 'idle').length;
    const right = (u: Unit) => u.kind === lineup.chaser || u.kind === lineup.ambusher;

    // Reinforcements: one at a time; at a new level, each newcomer sends one of the old kind away.
    this.reinforceIn -= dt;
    if (this.reinforceIn <= 0) {
      this.reinforceIn = UNITS.reinforceEvery;
      const active = this.active;
      const old = active.filter((u) => !right(u)).sort((a, b) => dist(at(b), player.p) - dist(at(a), player.p));
      // Chasers up to the lineup's count (the ambushers come on their own).
      const chasers = active.filter((u) => u.role === 'chase').length;
      const room = chasers < lineup.chasers && active.length < most && busy() < cap;
      if (room || (old.length && busy() < cap + 1)) {
        const joined = this.reinforce(lineup.chaser, player, at);
        if (joined) {
          events.push({ type: 'joined', id: joined.id });
          if (old.length) this.leave(old[0], player);
        }
      }
    }

    // Ambushers, by chance, down the road ahead.
    if (lineup.ambusher && lineup.ambushers > 0) {
      this.ambushIn -= dt;
      if (this.ambushIn <= 0) {
        const every = AMBUSH.every[level - 1] || 30;
        this.ambushIn = every * (0.7 + 0.6 * this.random());
        const ambushers = this.list.filter((u) => u.role === 'ambush').length;
        if (ambushers < lineup.ambushers && this.active.length < most && busy() < cap && this.random() < AMBUSH.chance) {
          // Down the road ahead (it bends: further if that's still in sight).
          const ahead = { p: player.p, heading: wrap(player.heading + Math.PI), z: player.z };
          const spot = AMBUSH.ahead.map((m) => spawnBehind(this.graph, ahead, m)).find((x) => x && dist(x.p, player.p) > CHASE.sight);
          if (spot) {
            const u = this.add(lineup.ambusher, 'ambush', spot);
            events.push({ type: 'ambush', id: u.id });
          }
        }
      }
    }

    // Slots, about once a second, among the chasers on the road.
    this.slotsIn -= dt;
    if (this.slotsIn <= 0) {
      this.slotsIn = UNITS.slotsEvery;
      const chasers = this.list.filter((u) => u.role === 'chase' && reports.has(u.id));
      const slots = assignSlots(
        chasers.map((u) => ({ id: u.id, p: at(u) })),
        player,
        level,
      );
      for (const u of chasers) {
        u.slot = slots.get(u.id) ?? 'behind';
        u.loose = level === 1;
      }
    }
  }

  /** The nearest idle unit of `kind` within reach joins; else a new one comes in from a junction out of sight. */
  private reinforce(kind: CopId, player: PlayerSpot, at: (u: Unit) => Point): Unit | null {
    const idle = this.list.filter((u) => u.role === 'idle' && u.kind === kind && dist(at(u), player.p) < UNITS.joinFrom).sort((a, b) => dist(at(a), player.p) - dist(at(b), player.p));
    if (idle.length) {
      this.setRole(idle[0], 'chase');
      return idle[0];
    }
    const spot = this.findSpot(player.p, UNITS.sideNear, UNITS.sideFar, false);
    return spot ? this.add(kind, 'chase', spot) : null;
  }

  /** A unit falls back: lights off, away from the player. */
  private leave(u: Unit, player: PlayerSpot) {
    const p = this.list.includes(u) ? u.spot.p : player.p;
    const away = Math.atan2(p[1] - player.p[1], p[0] - player.p[0]);
    u.goal = this.findSpot(player.p, 300, 450, false, away) ?? u.spot;
    this.setRole(u, 'leave');
  }
}

function dist(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

/** A spot on the roads `near` to `far` m from `center` (a cop searching round where the player was last seen), or null. */
export function searchSpot(graph: RoadGraph, center: Point, near: number, far: number, random: () => number): Spot | null {
  const grid = graph.grid;
  for (let tries = 0; tries < 12; tries++) {
    const a = random() * Math.PI * 2;
    const r = near + random() * (far - near);
    const p: Point = [center[0] + Math.cos(a) * r, center[1] + Math.sin(a) * r];
    let best: { edge: number; d: number } | null = null;
    for (const { item } of grid.query([p[0] - 40, p[1] - 40], [p[0] + 40, p[1] + 40])) {
      const e = graph.edges[item.edge];
      if (!e.main || Math.max(...e.z) > 0.5) continue;
      const q = e.points[item.i];
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (!best || d < best.d) best = { edge: item.edge, d };
    }
    if (!best) continue;
    const e = graph.edges[best.edge];
    const pose = anchorPose(graph, { edge: best.edge, s: e.length / 2 });
    return { p: pose.p, heading: pose.heading, z: pose.z };
  }
  return null;
}
