/**
 * Kamote Mode's cops as a force: which units there are, what each is doing, and which
 * are real cars in the physics right now. Pure (the road graph, no three.js or React):
 * the game session steps it once a frame; the drive draws a cop car (scene/CopCar.tsx)
 * for each live unit and reports back where it is and whether it sees the player.
 *
 * - **Out on the streets**, lights off: a few **patrols** (`PATROL`) cruise the roads
 *   round the player, keeping right, from one spot to the next; and a few **idle units**
 *   wait parked on side streets by junctions, `UNITS.idleNear` to `UNITS.idleFar` m
 *   round the player, clear of the parked cars. Ones left far behind are put somewhere
 *   new, out of sight (past a cop's sight, `CHASE.sight`). Near the player (`wake` m)
 *   idle units are real cars; patrols always are. A violation one of them sees starts a
 *   chase (the game session's call), with that unit first. During a cargo run they're
 *   all away. After a run with violations, a few wait near the drop-off (`placeNear`).
 * - **The chase's lineup** follows the alert level (`LINEUP`): up to 3 Patrol Sedans at
 *   level 1; up to 5 Tuners at 2; up to 6 Tuners and 2 Light SUVs at 3; up to 8
 *   Interceptors and 2 SUVs at 4, never more than the quality's cap of live cops.
 * - **In a chase**, a patrol or idle unit that sees the player joins it there and then
 *   (`spotted`; the farthest chaser drops out if that's one too many). With the lineup
 *   full, the patrols and idle units out of sight stand down (they're gone, not left
 *   standing about); with room, none are put out but the backup.
 * - **Backup**, one at a time, every `backupEvery` s at the level while there's room:
 *   the nearest patrol or idle unit of the right kind lights up and joins, or a new one
 *   comes in from a junction `sideNear` to `sideFar` m off (never in sight).
 * - **Lost and stuck units**: a chaser more than `lost` m away that doesn't see the player
 *   for `lostFor` s drops out of the chase (it's gone, like the back of a long queue), and
 *   so does one stuck somewhere (`stuckFor`); a new one comes in `backupAfter` s later,
 *   nearer: ahead or to the side if it can, or while the cops have lost the player, round
 *   where they last saw them (never right by the player).
 * - Cops only ever come in or wait on proper streets (`street`), not the narrow lanes
 *   and driveways.
 * - **A new level** doesn't swap the cars at once: the old kind keeps chasing, and one of
 *   them leaves (lights off, driving away) each time a car of the new kind arrives
 *   (within `arrive` m of the player).
 * - **Ambushers** (levels 3 and 4) come down the road ahead of the player, head on, every
 *   so often by chance (`AMBUSH`), only while a cop sees the player; once past the player
 *   (or after `AMBUSH.for` s) they chase like the rest.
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

export type UnitRole = 'idle' | 'patrol' | 'chase' | 'ambush' | 'leave';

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
  /** Where a patrol or a leaving unit drives to. */
  goal: Spot | null;
  /** Seconds a chaser has been left far behind; where it was when it last got anywhere, and for how long since. */
  lostFor: number;
  movedAt: Point | null;
  still: number;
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
  /** Idle units parked round the player, by the quality's cop cap (4, 6, 8 and up), and where (m from the player). */
  idleCount: [2, 3, 3],
  idleNear: 250,
  idleFar: 450,
  /** An idle unit (not live) or a patrol this far from the player is put somewhere new. */
  idleDrop: 600,
  /** At least this far apart (m), and this far from a parked car (m). */
  apart: 80,
  clearOfParked: 8,
  /** An idle unit becomes a real car within `wake` m of the player, and stops being one past `sleep`. */
  wake: 170,
  sleep: 230,
  /** Seconds between backups at each alert level, and before the first; idle units and patrols this far (m) can join. */
  backupEvery: [12, 10, 8, 7],
  backupFirst: 10,
  joinFrom: 250,
  /** A chaser more than `lost` m from the player and not seeing them for `lostFor` s drops out (not in its first `lostGrace` s, coming in); another comes `backupAfter` s later (plus up to `backupJitter`). */
  lost: 220,
  lostFor: 4,
  lostGrace: 10,
  backupAfter: 5,
  backupJitter: 3,
  /** New units come in from a junction this far from the player (m), ahead or to the side if there's one: just out of every cop's sight. */
  sideNear: 150,
  sideFar: 200,
  /** At a level up, the first car of the new kind comes this soon (s). */
  backupOnLevel: 2,
  /** While the cops search for a player they've lost, backup comes in this far (m) from where they were last seen, and never within `sideNear` of the player. */
  searchNear: 60,
  searchFar: 200,
  /** A chaser that hasn't got `stuckMove` m anywhere in `stuckFor` s, further than `stuckNear` m from the player, is stuck: it drops out and backup is owed. */
  stuckMove: 4,
  stuckFor: 8,
  stuckNear: 40,
  /** A new level's car has arrived (one of the old kind may leave) within this far of the player (m). */
  arrive: 70,
  /** The chase's first cop, when the player starts one from the modes menu: this far behind (m). */
  firstBack: 40,
  /** Leaving units: gone once this far (m) and unseen, or after `leaveFor` s (twice that whatever). */
  leaveGone: 150,
  leaveFor: 15,
  /** Seconds between slot handouts, and between looks for idle spots. */
  slotsEvery: 1,
  placeEvery: 1,
};

/** Patrols: how many by the quality's cop cap, where they start (m from the player, out of sight), how far their next stop is, when one's reached (m), and their cruising speed (m/s, about 40 km/h). */
export const PATROL = { count: [1, 2, 2], near: 200, far: 400, next: [150, 400], reached: 20, speed: 11 };

/** Ambushes: seconds between tries at each level (none at 1 and 2), the chance a try comes, how far ahead along the road (m, the first out of sight), and how long one lasts at most (s). */
export const AMBUSH = { every: [0, 0, 30, 20], chance: 0.6, ahead: [190, 240, 300], for: 25 };

/** The slots each alert level uses, in the order they're filled. */
export const SLOTS: SlotName[][] = [['behind', 'left'], ['behind', 'left', 'right'], ['behind', 'left', 'right', 'ahead'], ['behind', 'left', 'right', 'ahead']];

export type UnitEvent = { type: 'ambush'; id: number } | { type: 'joined'; id: number } | { type: 'lost'; id: number };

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

/**
 * A road a cop car can come in on or wait along: a proper street (not a service road or
 * driveway, at least `STREET_WIDTH` m wide: the narrow lanes between houses got them stuck).
 */
export const STREET_WIDTH = 8;
export function street(e: RoadGraph['edges'][number]): boolean {
  return e.main && e.cls !== 'service' && e.w >= STREET_WIDTH;
}

/** Junction nodes a unit can wait or come in at: on the ground, where three or more roads meet, two of them proper streets. */
function junctions(g: RoadGraph): number[] {
  const out: number[] = [];
  for (let n = 0; n < g.nodes.length; n++) {
    if (g.nodeZ[n] > 0.5) continue;
    const near = new Set<number>();
    const streets = new Set<number>();
    for (const e of g.out[n]) {
      near.add(g.edges[e].to);
      if (street(g.edges[e])) streets.add(g.edges[e].to);
    }
    for (const e of g.inc[n]) {
      near.add(g.edges[e].from);
      if (street(g.edges[e])) streets.add(g.edges[e].from);
    }
    if (near.size >= 3 && streets.size >= 2) out.push(n);
  }
  return out;
}

/**
 * A spot on a road arriving at junction `n`, a few meters before it, facing it: at the
 * right-hand curb of a side street (`park`: not the avenues), or in the right-hand lane.
 * Null if no road there will do.
 */
function spotAt(g: RoadGraph, n: number, park: boolean, random: () => number): Spot | null {
  const options = g.inc[n].filter((ei) => {
    const e = g.edges[ei];
    return street(e) && !e.roundabout && (!park || e.cls !== 'major') && e.length - e.trimEnd - e.trimStart > 18 && Math.max(...e.z) < 0.5;
  });
  if (!options.length) return null;
  const ei = options[Math.floor(random() * options.length)];
  const e = g.edges[ei];
  const s = Math.max(e.trimStart + 2, e.length - e.trimEnd - 7);
  const pose = anchorPose(g, { edge: ei, s });
  const off = park ? Math.max(0, e.w / 2 - 1.1) : e.oneway ? 0 : Math.min(e.w / 4, 2);
  return { p: [pose.p[0] + Math.sin(pose.heading) * off, pose.p[1] - Math.cos(pose.heading) * off], heading: pose.heading, z: pose.z };
}

/** Parked cars by 20 m cell, to keep cops from being put on one. */
class ParkedGrid {
  private readonly cells = new Map<string, Point[]>();
  constructor(points: Point[]) {
    for (const p of points) {
      const k = ParkedGrid.key(p[0], p[1]);
      const list = this.cells.get(k);
      if (list) list.push(p);
      else this.cells.set(k, [p]);
    }
  }
  private static key(x: number, y: number) {
    return `${Math.floor(x / 20)},${Math.floor(y / 20)}`;
  }
  /** A parked car within `r` m (up to 20) of `p`. */
  near(p: Point, r: number): boolean {
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++) for (const q of this.cells.get(ParkedGrid.key(p[0] + dx * 20, p[1] + dy * 20)) ?? []) if (Math.hypot(q[0] - p[0], q[1] - p[1]) < r) return true;
    return false;
  }
}

export class Units {
  readonly list: Unit[] = [];
  /** Bumped when the live units or their roles change (the drive re-renders its cops then). */
  version = 0;
  private readonly graph: RoadGraph;
  private readonly random: () => number;
  private readonly nodes: number[];
  private readonly parked: ParkedGrid;
  private nextId = 1;
  private backupIn = 0;
  /** Backups owed for units that dropped out (seconds until each comes). */
  private owed: number[] = [];
  /** Units of a new level's kind that have arrived and sent one of the old kind away. */
  private readonly swapped = new Set<number>();
  private ambushIn = 0;
  private slotsIn = 0;
  private placeIn = 0;
  /** The chase's lineup size now (the level's, within the cap), and its level, set each step. */
  private most = 0;
  private level = 1;

  /** `parked`: where the parked cars stand (map), kept clear. */
  constructor(graph: RoadGraph, random: () => number = Math.random, parked: Point[] = []) {
    this.graph = graph;
    this.random = random;
    this.nodes = junctions(graph);
    this.parked = new ParkedGrid(parked);
  }

  /** Units in a chase (chasing or ambushing). */
  get active(): Unit[] {
    return this.list.filter((u) => u.role === 'chase' || u.role === 'ambush');
  }

  get(id: number): Unit | undefined {
    return this.list.find((u) => u.id === id);
  }

  private add(kind: CopId, role: UnitRole, spot: Spot, rough = false): Unit {
    const u: Unit = { id: this.nextId++, kind, role, spot, rough, live: role !== 'idle', slot: 'behind', loose: false, roleTime: 0, goal: null, lostFor: 0, movedAt: null, still: 0 };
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

  /** A junction spot `near` to `far` m from `center`, at least `UNITS.apart` from other units (and `clearOf.m` from `clearOf.p`); leaning toward `toward` (rad) if given. */
  private findSpot(center: Point, near: number, far: number, park: boolean, toward?: number, clearOf?: { p: Point; m: number }): Spot | null {
    const g = this.graph;
    const band = this.nodes.filter((n) => {
      const d = Math.hypot(g.nodes[n][0] - center[0], g.nodes[n][1] - center[1]);
      return d >= near && d <= far && (!clearOf || Math.hypot(g.nodes[n][0] - clearOf.p[0], g.nodes[n][1] - clearOf.p[1]) >= clearOf.m);
    });
    for (let tries = 0; tries < 24 && band.length; tries++) {
      const n = band[Math.floor(this.random() * band.length)];
      const at = g.nodes[n];
      if (toward !== undefined && tries < 12 && Math.cos(Math.atan2(at[1] - center[1], at[0] - center[0]) - toward) < -0.2) continue;
      const spot = spotAt(g, n, park, this.random);
      if (!spot) continue;
      if (this.list.some((u) => Math.hypot(u.spot.p[0] - spot.p[0], u.spot.p[1] - spot.p[1]) < UNITS.apart)) continue;
      if (this.parked.near(spot.p, UNITS.clearOfParked)) continue;
      return spot;
    }
    return null;
  }

  /** A chase starts. With a unit (an idle one that saw a violation), it goes first; else a new Patrol Sedan comes up behind the player. Returns the first unit. */
  startChase(player: PlayerSpot, from?: number): Unit {
    this.backupIn = UNITS.backupFirst;
    this.level = 1;
    this.owed = [];
    this.swapped.clear();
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

  /** The chase is over: its units go (the result covers the screen; idle ones and patrols stay). */
  endChase() {
    for (const u of [...this.list]) if (u.role !== 'idle' && u.role !== 'patrol') this.remove(u);
    this.owed = [];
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

  /** In a chase: a patrol or idle unit sees the player and joins; with the lineup already full, the farthest chaser drops out for it. */
  spotted(id: number, player: Point, reports: Map<number, UnitReport>) {
    const u = this.get(id);
    if (!u || (u.role !== 'idle' && u.role !== 'patrol')) return;
    this.setRole(u, 'chase');
    const at = (x: Unit) => reports.get(x.id)?.p ?? x.spot.p;
    const others = this.list.filter((x) => x.role === 'chase' && x !== u);
    if (others.length + 1 > this.most && others.length) {
      others.sort((a, b) => dist(at(b), player) - dist(at(a), player));
      this.remove(others[0]);
    }
  }

  /** Idle units and patrols that see the player, nearest first (a violation in their sight starts a chase). */
  watching(reports: Map<number, UnitReport>, player: Point): Unit[] {
    return this.list
      .filter((u) => (u.role === 'idle' || u.role === 'patrol') && u.live && reports.get(u.id)?.seen)
      .sort((a, b) => dist(reports.get(a.id)!.p, player) - dist(reports.get(b.id)!.p, player));
  }

  /**
   * One frame. `chase` is the chase's alert level (null: none on); `cap`, the most real cop
   * cars at once (the quality's); `reports`, what the drive said of each live unit.
   */
  step(w: { player: PlayerSpot; mode: CopMode; level: number | null; cap: number; reports: Map<number, UnitReport>; seen?: boolean; lastSeen?: Point | null }, dt: number): UnitEvent[] {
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

    // Patrols: off during a run; a new stop on reaching one.
    for (const u of [...this.list]) {
      if (u.role !== 'patrol') continue;
      const p = at(u);
      if (w.mode === 'run' || (reports.has(u.id) && dist(p, player.p) > UNITS.idleDrop)) this.remove(u);
      else if (!u.goal || dist(p, u.goal.p) < PATROL.reached || u.roleTime > 90) {
        u.goal = this.findSpot(player.p, PATROL.next[0], PATROL.next[1], false) ?? u.goal;
        u.roleTime = 0;
      }
    }
    // Idle units and patrols: put somewhere new when far behind; topped up to their counts (not during a run).
    this.placeIn -= dt;
    if (w.mode !== 'run' && this.placeIn <= 0) {
      this.placeIn = UNITS.placeEvery;
      for (const u of [...this.list]) if (u.role === 'idle' && !u.live && dist(u.spot.p, player.p) > UNITS.idleDrop) this.remove(u);
      const tier = w.cap >= 8 ? 2 : w.cap >= 6 ? 1 : 0;
      if (w.level === null && this.list.filter((u) => u.role === 'idle').length < UNITS.idleCount[tier]) {
        const spot = this.findSpot(player.p, UNITS.idleNear, UNITS.idleFar, true, player.heading);
        if (spot) this.add('patrol-sedan', 'idle', spot);
      }
      if (w.level === null && this.list.filter((u) => u.role === 'patrol').length < PATROL.count[tier]) {
        const spot = this.findSpot(player.p, PATROL.near, PATROL.far, false);
        if (spot) this.add('patrol-sedan', 'patrol', spot);
      }
    }

    if (w.level !== null) this.manageChase(w.level, w.cap, player, reports, at, dt, events, w.seen ?? true, w.lastSeen ?? null);

    // Live: every unit in the chase or leaving, and the patrols; idle ones near the player while there's room.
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

  private manageChase(level: number, cap: number, player: PlayerSpot, reports: Map<number, UnitReport>, at: (u: Unit) => Point, dt: number, events: UnitEvent[], seen: boolean, lastSeen: Point | null) {
    const lineup = LINEUP[Math.min(LINEUP.length, Math.max(1, level)) - 1];
    // A level up: the new kind's first car comes soon.
    if (level > this.level) this.backupIn = Math.min(this.backupIn, UNITS.backupOnLevel);
    this.level = level;
    const most = Math.min(lineup.chasers + lineup.ambushers, cap);
    this.most = most;
    // The lineup full: patrols and idle units out of sight stand down.
    if (this.active.length >= most) {
      for (const u of [...this.list]) {
        const r = reports.get(u.id);
        if (u.role === 'idle' ? !u.live : u.role === 'patrol' && (!r || (!r.seen && dist(r.p, player.p) > UNITS.sleep))) this.remove(u);
      }
    }
    const busy = () => this.list.filter((u) => u.role !== 'idle').length;
    const right = (u: Unit) => u.kind === lineup.chaser || u.kind === lineup.ambusher;

    // Chasers left far behind, or stuck, drop out; backup is owed for each.
    for (const u of [...this.list]) {
      if (u.role !== 'chase' || !reports.has(u.id)) continue;
      const p = at(u);
      u.lostFor = u.roleTime > UNITS.lostGrace && !reports.get(u.id)?.seen && dist(p, player.p) > UNITS.lost ? u.lostFor + dt : 0;
      if (!u.movedAt || dist(p, u.movedAt) > UNITS.stuckMove) [u.movedAt, u.still] = [[p[0], p[1]], 0];
      else u.still = dist(p, player.p) > UNITS.stuckNear ? u.still + dt : 0;
      if (u.lostFor > UNITS.lostFor || u.still > UNITS.stuckFor) {
        this.remove(u);
        this.owed.push(UNITS.backupAfter + this.random() * UNITS.backupJitter);
        events.push({ type: 'lost', id: u.id });
      }
    }

    // A new level's car that has arrived sends one of the old kind away.
    const active = this.active;
    const old = active.filter((u) => !right(u)).sort((a, b) => dist(at(b), player.p) - dist(at(a), player.p));
    for (const u of active) {
      if (!old.length) break;
      if (!right(u) || this.swapped.has(u.id) || !reports.has(u.id) || dist(at(u), player.p) > UNITS.arrive) continue;
      this.swapped.add(u.id);
      this.leave(old.shift()!, player);
    }

    // Backup: on its timer, and the owed ones sooner. Of the new kind only; while the old
    // kind is still about, a little past the cap (they're on their way out).
    this.backupIn -= dt;
    this.owed = this.owed.map((t) => t - dt);
    const due = this.owed.findIndex((t) => t <= 0);
    if (this.backupIn <= 0 || due >= 0) {
      if (due >= 0) this.owed.splice(due, 1);
      else this.backupIn = UNITS.backupEvery[Math.min(UNITS.backupEvery.length, level) - 1];
      const fresh = this.active.filter((u) => u.role === 'chase' && right(u)).length;
      const room = fresh < lineup.chasers && this.active.filter(right).length < most && busy() < cap + (old.length ? 2 : 0);
      if (room) {
        const joined = this.reinforce(lineup.chaser, player, at, seen ? null : lastSeen);
        if (joined) events.push({ type: 'joined', id: joined.id });
      }
    }

    // Ambushers, by chance, down the road ahead.
    if (lineup.ambusher && lineup.ambushers > 0) {
      this.ambushIn -= dt;
      if (this.ambushIn <= 0) {
        const every = AMBUSH.every[level - 1] || 30;
        this.ambushIn = every * (0.7 + 0.6 * this.random());
        const ambushers = this.list.filter((u) => u.role === 'ambush').length;
        // Only while a cop sees the player: nobody sets up an ambush for a player they've lost.
        if (seen && ambushers < lineup.ambushers && this.active.length < most && busy() < cap && this.random() < AMBUSH.chance) {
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

  /** The nearest idle unit or patrol of `kind` within reach joins; else a new one comes in from a junction out of sight. */
  private reinforce(kind: CopId, player: PlayerSpot, at: (u: Unit) => Point, lastSeen: Point | null): Unit | null {
    const idle = this.list.filter((u) => (u.role === 'idle' || u.role === 'patrol') && u.kind === kind && dist(at(u), player.p) < UNITS.joinFrom).sort((a, b) => dist(at(a), player.p) - dist(at(b), player.p));
    if (idle.length) {
      this.setRole(idle[0], 'chase');
      return idle[0];
    }
    // Seen: ahead of the player or to the side. Lost: round where they were last seen (to
    // join the search), never right by the player, who'd be found by a car out of nowhere.
    const spot = lastSeen
      ? this.findSpot(lastSeen, UNITS.searchNear, UNITS.searchFar, false, undefined, { p: player.p, m: UNITS.sideNear })
      : this.findSpot(player.p, UNITS.sideNear, UNITS.sideFar, false, player.heading);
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
      if (!street(e) || Math.max(...e.z) > 0.5) continue;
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
