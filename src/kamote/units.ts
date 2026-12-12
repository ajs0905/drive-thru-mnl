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
 *   new, out of the player's sight (round a corner, or past `UNITS.popIn`). Near the player (`wake` m)
 *   idle units are real cars; patrols always are. A violation one of them sees starts a
 *   chase (the game session's call), with that unit first. During a cargo run they're
 *   all away. After a run with violations, a few wait near the drop-off (`placeNear`).
 * - **The chase's lineup** follows the alert level (`LINEUP`): up to 3 Patrol Sedans at
 *   level 1; up to 5 Tuners at 2; up to 6 Tuners at 3; up to 8 Interceptors at 4, never
 *   more than the quality's cap of live cops. The **extras** come on top of it and count
 *   toward no limit, the quality's cap included (the cops are the mode): up to 2 ambushers
 *   (Light SUVs at level 3, SUVs at 4), 1 roadblock at a time (2 or 3 cars) and 1 side
 *   street cop, each by its own count only; once past the player each joins the chase if
 *   the lineup has room, else falls back (lights off, driving away).
 * - **In a chase**, a patrol or idle unit that sees the player joins it there and then
 *   (`spotted`; the farthest chaser drops out if that's one too many). With the lineup
 *   full, the patrols and idle units out of sight stand down (they're gone, not left
 *   standing about); with room, none are put out but the backup.
 * - **Backup**, one at a time, every `backupEvery` s at the level while there's room:
 *   the nearest patrol or idle unit of the right kind lights up and joins, or a new one
 *   comes in close where the player can't see it (`BACKUP`): on the road behind, on the
 *   road ahead facing them (more often at higher levels), or on a side street; failing
 *   those, from a junction `sideNear` to `sideFar` m off.
 * - **Lost, stuck and trailing units**: a chaser more than `lost` m away that doesn't see
 *   the player for `lostFor` s drops out of the chase (it's gone, like the back of a long
 *   queue), and so does one stuck somewhere (`stuckFor`) or trailing far behind without
 *   getting any closer (`trailFor`); a new one comes in `backupAfter` s later,
 *   nearer: ahead or to the side if it can, or while the cops have lost the player, round
 *   where they last saw them (never right by the player).
 * - Cops only ever come in or wait on proper streets (`street`), not the narrow lanes
 *   and driveways.
 * - **A new level** doesn't swap the cars at once: the old kind keeps chasing, and one of
 *   them leaves (lights off, driving away) each time a car of the new kind arrives
 *   (within `arrive` m of the player).
 * - **Ambushers** (the SUVs, levels 3 and 4) come in close ahead of the player but out of
 *   their sight, on the road ahead in their lane facing them (on their own carriageway,
 *   never the far side of a divided road), or failing that on a side street into a junction ahead,
 *   or far enough down a straight road to be hard to make out, one or two at a time,
 *   already rolling at the player, every so often by chance (`AMBUSH`), only while a cop
 *   sees the player. They charge the player head on (kamote/pursuit.ts, an intercept).
 * - **Side street cops** (`LURK`, from level 2): one waits on a street coming into a
 *   junction ahead, out of sight, and charges out at the player as they get near.
 * - **Door squeezes** (`SQUEEZE`, from level 2): with both doors taken, now and then both
 *   swipe in at once.
 * - **Slots**: every couple of seconds each chasing unit gets a spot round the player
 *   (kamote/pursuit.ts `SlotName`): the nearest cop to each spot takes it, in order (one
 *   already on it keeps it unless another is `SLOT_KEEP` m nearer);
 *   every level boxes the player in, from behind and ahead first: level 1 behind, ahead and
 *   a loose door; level 2 both doors too, and every so often (`SLOTS_AHEAD`) a second spot
 *   ahead; level 3 that second spot always; level 4 a third ahead. The order varies a
 *   little each time. The rest follow behind. A cop ahead in the player's way blocks them
 *   (a rolling roadblock at speed, a dead stop when slow); what each does by level (PITs, rams, swipes, pins, intercepts,
 *   cut-offs) is kamote/tactics.ts and kamote/pursuit.ts.
 * - **Roadblocks** (levels 3 and 4, kamote/roadblocks.ts): every so often, down the road
 *   ahead and out of sight (round a corner, or too far off to make out), while a cop sees
 *   the player: cop cars parked across the road (role `block`, lights on), extras. Once
 *   the player is past (or after a while) they join the chase if there's room. Their
 *   pieces go once the player is far off.
 * - **Disabled units** (`disable`, a cop out of HP or flipped over: the drive decides,
 *   kamote/takedowns.ts): out of the chase where they lie (role `disabled`), gone once far
 *   behind. The next backup waits a while (`REPLACE_DISABLED`), and only by chance is one
 *   owed for it.
 * - New cop cars never come in on a parked car or another cop (`clearAt`).
 */
import type { CopId } from '../car/cops';
import type { Point } from '../map/types';
import { anchorPose, type RoadGraph } from '../routing/graph';
import { CHASE, type PlayerSpot } from './chase';
import { slotPoint, spawnAhead, spawnBehind, type SlotName, type Spot } from './pursuit';
import { roadblockLayout, roadblockSite, ROADBLOCKS, type ChaseRoadblock } from './roadblocks';
import type { SightLines } from './sightLines';

export type UnitRole = 'idle' | 'patrol' | 'chase' | 'ambush' | 'block' | 'lurk' | 'leave' | 'disabled';

/** The roles that come on top of the chase's lineup (counting toward no limit but their own): ambushers, roadblock cars, and cops waiting on a side street to charge out. */
export function extraRole(role: UnitRole): boolean {
  return role === 'ambush' || role === 'block' || role === 'lurk';
}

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
  /** Seconds left of a door squeeze (both doors swipe at once), and of charging the player (out of a side street). */
  squeeze: number;
  charge: number;
  /** Its speed (m/s) the moment it comes in (ambushers come in already rolling). */
  startSpeed: number;
  /** Trailing far behind the player: for how long (s), and the nearest it's got in that time (m). */
  trail: number;
  trailBest: number;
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
  /**
   * New cars (idle units, patrols, backup, ambushers, roadblocks, side-street cops) only
   * come in where the player can't see them appear: round a corner (a building in the way)
   * or past `popIn` m, further than cars are drawn on High. Behind the player isn't safe
   * either (looking back, reversing, the camera swinging round).
   */
  popIn: 480,
  /** After backup found nowhere out of sight to come in, it tries again this soon (s). */
  backupRetry: 1.5,
  /** Idle units parked round the player, by the quality's cop cap (4, 6, 8 and up), and where (m from the player). */
  idleCount: [2, 3, 3],
  idleNear: 250,
  idleFar: 450,
  /** An idle unit (not live) or a patrol this far from the player is put somewhere new. */
  idleDrop: 600,
  /** At least this far apart (m), and this far from a parked car (m). */
  apart: 80,
  clearOfParked: 8,
  /** A cop car coming in keeps this far (m) from the others. */
  clearOfCops: 8,
  /** An idle unit becomes a real car within `wake` m of the player, and stops being one past `sleep`. */
  wake: 170,
  sleep: 230,
  /** Seconds between backups at each alert level, and before the first; idle units and patrols this far (m) can join. */
  backupEvery: [12, 10, 8, 7],
  backupFirst: 10,
  joinFrom: 250,
  /** A chaser more than `lost` m from the player and not seeing them for `lostFor` s drops out (not in its first `lostGrace` s, coming in); another comes `backupAfter` s later (plus up to `backupJitter`). */
  lost: 180,
  lostFor: 3,
  lostGrace: 10,
  backupAfter: 2,
  backupJitter: 2,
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
  stuckFor: 5,
  /** A chaser more than `trailFrom` m behind the player that hasn't got `trailGain` m closer in `trailFor` s is swapped for a new one, placed nearer. */
  trailFrom: 60,
  trailGain: 5,
  trailFor: 6,
  stuckNear: 40,
  /** A new level's car has arrived (one of the old kind may leave) within this far of the player (m). */
  arrive: 70,
  /** The chase's first cop, when the player starts one from the modes menu: this far behind (m). */
  firstBack: 40,
  /** Leaving units: gone once this far (m) and unseen, or after `leaveFor` s (twice that whatever). */
  leaveGone: 150,
  leaveFor: 15,
  /** A disabled unit lies where it is at most this long (s). */
  disabledFor: 60,
  /** Seconds between slot handouts, and between looks for idle spots. */
  slotsEvery: 2,
  placeEvery: 1,
};

/** A disabled unit: the next backup waits `after` s (somewhere between), and by `chance` one is owed for it then. */
export const REPLACE_DISABLED = { chance: 0.6, after: [8, 14] as [number, number] };

/** Patrols: how many by the quality's cop cap, where they start (m from the player, out of sight), how far their next stop is, when one's reached (m), and their cruising speed (m/s, about 40 km/h). */
export const PATROL = { count: [1, 2, 2], near: 200, far: 400, next: [150, 400], reached: 20, speed: 11 };

/** Ambushes: seconds between tries at each level (none at 1 and 2), the chance a try comes, how far ahead along the road (m, the first out of sight), and how long one lasts at most (s). */
export const AMBUSH = { every: [0, 0, 22, 16], chance: 0.75, ahead: [70, 95, 120, 150, 190, 240], side: [60, 170], for: 25, pair: 14, speed: 16 };

/**
 * A cop waiting on a side street to charge out (`lurk`, from level `from`): every so often
 * (s, by level) by chance, at most one, on a street coming across the player's road into a
 * junction `at` m ahead, out of sight. Out it comes once the player is `eta` s plus `near`
 * m off, charging (`charge` s of an intercept); given up after `for` s or `giveUp` m off.
 */
export const LURK = { from: 2, every: [0, 26, 20, 16], chance: 0.6, at: [70, 170] as [number, number], eta: 2, near: 20, charge: 3, for: 30, giveUp: 260 };

/** A door squeeze (from level `from`): every so often (s) by chance, with both doors taken, both swipe in for `for` s. */
export const SQUEEZE = { from: 2, every: 9, chance: 0.5, for: 1.5 };


/**
 * Backup coming in while the cops see the player (`BACKUP`): somewhere the player can't see,
 * not far: on the road behind (`behind` m), on the road ahead facing them (`ahead` m), or on
 * a side street (`side` m round). How often each comes ahead, by alert level; the rest
 * split between behind and the side.
 */
export const BACKUP = { behind: [90, 120, 150], ahead: [90, 120, 160], side: [70, 150], aheadShare: [0.25, 0.35, 0.45, 0.5] };

/** The slots each alert level uses, in the order they're filled. */
export const SLOTS: SlotName[][] = [
  ['behind', 'ahead', 'left'],
  ['behind', 'ahead', 'left', 'right'],
  ['behind', 'ahead', 'left', 'right', 'ahead-left'],
  ['behind', 'ahead', 'left', 'right', 'ahead-left', 'ahead-right'],
];

/** A cop keeps the slot it has unless another is this much nearer to it (m): no swapping back and forth. */
export const SLOT_KEEP = 25;

/** Level 2's second spot ahead: used `on` s out of every `every` s. Each handout, `swap` is the chance two of the spots after `behind` trade places in the order (which fills first varies). */
export const SLOTS_AHEAD = { every: 16, on: 6, swap: 0.3 };

export type UnitEvent = { type: 'ambush'; id: number } | { type: 'joined'; id: number } | { type: 'lost'; id: number } | { type: 'roadblock'; id: number } | { type: 'disabled'; id: number };

/** What the drive is doing, for the units: free roam, a cargo run (no cops), or alerted after one. */
export type CopMode = 'free' | 'run' | 'alerted';

/**
 * Hands out slots: for each slot of the level in order, the nearest cop to its spot that
 * has none yet; the rest go behind.
 */
export function assignSlots(cops: { id: number; p: Point; slot?: SlotName }[], player: PlayerSpot, level: number, names: SlotName[] = SLOTS[Math.min(SLOTS.length, Math.max(1, level)) - 1]): Map<number, SlotName> {
  const out = new Map<number, SlotName>();
  for (const slot of names) {
    const at = slotPoint(slot, player, level === 1);
    let best = -1;
    let bestD = Infinity;
    for (const c of cops) {
      if (out.has(c.id)) continue;
      // A cop already on this slot keeps it unless another is `SLOT_KEEP` m nearer.
      const d = Math.hypot(c.p[0] - at[0], c.p[1] - at[1]) - (c.slot === slot ? SLOT_KEEP : 0);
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
  /** The chase's roadblocks, and a counter bumped when they change (the drive redraws their pieces). */
  readonly roadblocks: ChaseRoadblock[] = [];
  roadblockVersion = 0;
  private nextBlock = 1;
  private blockIn = 0;
  /** Seconds the chase has gone on (for level 2's spot ahead). */
  private chaseClock = 0;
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
  private lurkIn = 0;
  private squeezeIn = 0;
  private slotsIn = 0;
  private placeIn = 0;
  /** The chase's lineup size now (the level's, within the cap), and its level, set each step. */
  private most = 0;
  private level = 1;

  /** `parked`: where the parked cars stand (map), kept clear. */
  /** Lines of sight past the buildings, to put cops where the player can't see them come in (without: far enough away, `CHASE.sight`). */
  private readonly sight: SightLines | null;

  /** `parked`: where the parked cars stand (map), kept clear. */
  constructor(graph: RoadGraph, random: () => number = Math.random, parked: Point[] = [], sight: SightLines | null = null) {
    this.graph = graph;
    this.random = random;
    this.nodes = junctions(graph);
    this.parked = new ParkedGrid(parked);
    this.sight = sight;
  }

  /** Where each unit is now (its report, or where it was put), as of the last step. */
  private where: (u: Unit) => Point = (u) => u.spot.p;

  /** Room for a car to come in at `p`: no parked car or other cop car there. */
  private clearAt(p: Point): boolean {
    return !this.parked.near(p, UNITS.clearOfParked) && !this.list.some((u) => dist(this.where(u), p) < UNITS.clearOfCops || dist(u.spot.p, p) < UNITS.clearOfCops);
  }

  /** Where the player can't see a car come in (`UNITS.popIn`): round a corner (a building in the way), or past what's drawn. With no lines of sight (tests), far enough off to be hard to make out. */
  private unseen(player: Point, p: Point): boolean {
    return dist(player, p) > (this.sight ? UNITS.popIn : CHASE.sight) || this.hidden(player, p);
  }

  /** Out of the player's sight: a building in the way; or with no lines of sight, far enough. */
  private hidden(player: Point, p: Point): boolean {
    return this.sight ? !this.sight.clear(player, p) : dist(player, p) > CHASE.sight;
  }

  /** Units in a chase (chasing, ambushing, at a roadblock, or waiting on a side street to charge out). */
  get active(): Unit[] {
    return this.list.filter((u) => u.role === 'chase' || extraRole(u.role));
  }

  /** The units chasing (the lineup; the extras don't count). */
  get chasers(): Unit[] {
    return this.list.filter((u) => u.role === 'chase');
  }

  /** An extra (an ambusher, a roadblock car, a cop out of a side street) joins the chase if the lineup has room; else it falls back. */
  private join(u: Unit, player: PlayerSpot) {
    if (this.chasers.length < this.most) this.setRole(u, 'chase');
    else this.leave(u, player);
  }

  /** A unit in the chase is disabled (flipped over, or slammed into something): out of it where it lies, backup owed. True if it was in the chase. */
  disable(id: number): boolean {
    const u = this.get(id);
    if (!u || (u.role !== 'chase' && !extraRole(u.role))) return false;
    this.setRole(u, 'disabled');
    // Not straight away: a while before the next backup comes, and only by chance one owed for it.
    const R = REPLACE_DISABLED;
    const wait = R.after[0] + this.random() * (R.after[1] - R.after[0]);
    this.backupIn = Math.max(this.backupIn, wait);
    if (this.random() < R.chance) this.owed.push(wait);
    return true;
  }

  get(id: number): Unit | undefined {
    return this.list.find((u) => u.id === id);
  }

  private add(kind: CopId, role: UnitRole, spot: Spot, rough = false): Unit {
    const u: Unit = { id: this.nextId++, kind, role, spot, rough, live: role !== 'idle', slot: 'behind', loose: false, roleTime: 0, goal: null, lostFor: 0, movedAt: null, still: 0, squeeze: 0, charge: 0, startSpeed: 0, trail: 0, trailBest: Infinity };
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
  private findSpot(center: Point, near: number, far: number, park: boolean, toward?: number, clearOf?: { p: Point; m: number }, ok?: (s: Spot) => boolean): Spot | null {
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
      if (ok && !ok(spot)) continue;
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
    this.blockIn = ROADBLOCKS.first;
    this.lurkIn = LURK.every[1];
    this.squeezeIn = SQUEEZE.every;
    this.chaseClock = 0;
    const u = from !== undefined ? this.get(from) : undefined;
    if (u) {
      this.setRole(u, 'chase');
      return u;
    }
    const spot = [0, 15, 30, -10].map((m) => spawnBehind(this.graph, player, UNITS.firstBack + m)).find((x) => x && !this.parked.near(x.p, UNITS.clearOfParked)) ?? null;
    const back: Spot = { p: [player.p[0] - Math.cos(player.heading) * UNITS.firstBack, player.p[1] - Math.sin(player.heading) * UNITS.firstBack], heading: player.heading, z: player.z };
    return this.add(LINEUP[0].chaser, 'chase', spot ?? back, !spot);
  }

  /** The chase is over: its units go (the result covers the screen; idle ones and patrols stay). */
  endChase() {
    for (const u of [...this.list]) if (u.role !== 'idle' && u.role !== 'patrol') this.remove(u);
    this.owed = [];
    if (this.roadblocks.length) {
      this.roadblocks.length = 0;
      this.roadblockVersion++;
    }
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
    this.where = at;
    for (const u of this.list) u.roleTime += dt;

    // Leaving and disabled units: gone once far and unseen, or after a while.
    for (const u of [...this.list]) {
      if (u.role !== 'leave' && u.role !== 'disabled') continue;
      const r = reports.get(u.id);
      const far = dist(at(u), player.p) > UNITS.leaveGone;
      // A disabled car lies where it is: gone only once far off (or after a long while).
      if (u.role === 'disabled' ? (far && !r?.seen) || u.roleTime > UNITS.disabledFor : (r && !r.seen && (far || u.roleTime > UNITS.leaveFor)) || u.roleTime > 2 * UNITS.leaveFor) this.remove(u);
    }
    // Ambushers past the player (or after a while) chase like the rest if there's room; else they fall back.
    for (const u of [...this.list]) {
      if (u.role !== 'ambush') continue;
      const p = at(u);
      const along = (p[0] - player.p[0]) * Math.cos(player.heading) + (p[1] - player.p[1]) * Math.sin(player.heading);
      if (along < -10 || u.roleTime > AMBUSH.for) this.join(u, player);
    }
    // Roadblock cars: once the player is past them (or after a while), they chase if there's room.
    for (const u of [...this.list]) {
      if (u.role !== 'block') continue;
      const p = at(u);
      const along = (p[0] - player.p[0]) * Math.cos(player.heading) + (p[1] - player.p[1]) * Math.sin(player.heading);
      if (along < -ROADBLOCKS.passed || u.roleTime > ROADBLOCKS.for) this.join(u, player);
    }
    // Cops waiting on a side street: out they come as the player gets near, charging at them; given up on after a while.
    for (const u of [...this.list]) {
      if (u.role !== 'lurk') continue;
      const d = dist(at(u), player.p);
      if (d < Math.max(0, player.speed) * LURK.eta + LURK.near) {
        u.charge = LURK.charge;
        this.setRole(u, 'chase');
      } else if (u.roleTime > LURK.for || d > LURK.giveUp) this.leave(u, player);
    }
    for (const u of this.list) {
      u.squeeze = Math.max(0, u.squeeze - dt);
      u.charge = Math.max(0, u.charge - dt);
    }
    // Roadblocks: their pieces go once the player is far off and their cars are gone (or after a while).
    for (const b of [...this.roadblocks]) {
      b.time += dt;
      const manned = b.units.some((id) => this.get(id)?.role === 'block');
      if ((!manned && dist(b.p, player.p) > ROADBLOCKS.gone) || b.time > ROADBLOCKS.keep) {
        this.roadblocks.splice(this.roadblocks.indexOf(b), 1);
        this.roadblockVersion++;
      }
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
        const spot = this.findSpot(player.p, UNITS.idleNear, UNITS.idleFar, true, player.heading, undefined, (x) => this.unseen(player.p, x.p));
        if (spot) this.add('patrol-sedan', 'idle', spot);
      }
      if (w.level === null && this.list.filter((u) => u.role === 'patrol').length < PATROL.count[tier]) {
        const spot = this.findSpot(player.p, PATROL.near, PATROL.far, false, undefined, undefined, (x) => this.unseen(player.p, x.p));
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
    // Up to level 3 or 4: the next roadblock try comes soon (the wait at the level below may have been long).
    if (level > this.level && level >= ROADBLOCKS.from) this.blockIn = Math.min(this.blockIn, ROADBLOCKS.first);
    this.level = level;
    // The lineup: chasers only (ambushers, roadblock cars and side street cops come on top, by their own counts only).
    const most = Math.min(lineup.chasers, cap);
    this.most = most;
    // The lineup full: patrols and idle units out of sight stand down.
    if (this.chasers.length >= most) {
      for (const u of [...this.list]) {
        const r = reports.get(u.id);
        if (u.role === 'idle' ? !u.live : u.role === 'patrol' && (!r || (!r.seen && dist(r.p, player.p) > UNITS.sleep))) this.remove(u);
      }
    }
    const busy = () => this.list.filter((u) => u.role !== 'idle' && !extraRole(u.role)).length;
    this.chaseClock += dt;
    const right = (u: Unit) => u.kind === lineup.chaser || u.kind === lineup.ambusher;

    // Chasers left far behind, or stuck, drop out; backup is owed for each.
    for (const u of [...this.list]) {
      if (u.role !== 'chase' || !reports.has(u.id)) continue;
      const p = at(u);
      u.lostFor = u.roleTime > UNITS.lostGrace && !reports.get(u.id)?.seen && dist(p, player.p) > UNITS.lost ? u.lostFor + dt : 0;
      if (!u.movedAt || dist(p, u.movedAt) > UNITS.stuckMove) [u.movedAt, u.still] = [[p[0], p[1]], 0];
      else u.still = dist(p, player.p) > UNITS.stuckNear ? u.still + dt : 0;
      // Trailing far behind and not getting any closer: swapped for a new one placed nearer.
      const along = (p[0] - player.p[0]) * Math.cos(player.heading) + (p[1] - player.p[1]) * Math.sin(player.heading);
      const d = dist(p, player.p);
      if (along < -UNITS.trailFrom && u.roleTime > UNITS.lostGrace) {
        u.trail += dt;
        if (d < u.trailBest - UNITS.trailGain) [u.trail, u.trailBest] = [0, d];
        else u.trailBest = Math.min(u.trailBest, d);
      } else [u.trail, u.trailBest] = [0, Infinity];
      if (u.lostFor > UNITS.lostFor || u.still > UNITS.stuckFor || u.trail > UNITS.trailFor) {
        this.remove(u);
        this.owed.push(UNITS.backupAfter + this.random() * UNITS.backupJitter);
        events.push({ type: 'lost', id: u.id });
      }
    }

    // A new level's car that has arrived sends one of the old kind away.
    const active = this.active;
    const old = active.filter((u) => !right(u) && u.role === 'chase').sort((a, b) => dist(at(b), player.p) - dist(at(a), player.p));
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
      const fresh = this.chasers.filter(right).length;
      const room = fresh < lineup.chasers && fresh < most && busy() < cap + (old.length ? 2 : 0);
      if (room) {
        const joined = this.reinforce(lineup.chaser, player, at, seen ? null : lastSeen);
        if (joined) events.push({ type: 'joined', id: joined.id });
        // Nowhere out of sight just now: try again soon.
        else if (due < 0) this.backupIn = Math.min(this.backupIn, UNITS.backupRetry);
      }
    }

    // Ambushers (the SUVs), by chance: close ahead but out of sight, on the road ahead facing the player or out of a side street; two when there's room.
    if (lineup.ambusher && lineup.ambushers > 0) {
      this.ambushIn -= dt;
      if (this.ambushIn <= 0) {
        const every = AMBUSH.every[level - 1] || 30;
        this.ambushIn = every * (0.7 + 0.6 * this.random());
        const ambushers = this.list.filter((u) => u.role === 'ambush').length;
        // Only while a cop sees the player: nobody sets up an ambush for a player they've lost.
        // They come on top of the lineup (no limit but their own count), already rolling at the player.
        if (seen && ambushers < lineup.ambushers && this.random() < AMBUSH.chance) {
          const spot = this.ambushSpot(player);
          if (spot) {
            const u = this.add(lineup.ambusher, 'ambush', spot);
            u.startSpeed = AMBUSH.speed;
            events.push({ type: 'ambush', id: u.id });
            // A second one just behind it on the same road.
            const second = ambushers + 1 < lineup.ambushers ? spawnBehind(this.graph, spot, AMBUSH.pair) : null;
            if (second && this.unseen(player.p, second.p) && !this.parked.near(second.p, UNITS.clearOfParked) && !this.list.some((x) => x !== u && dist(this.where(x), second.p) < 6)) this.add(lineup.ambusher, 'ambush', second).startSpeed = AMBUSH.speed;
          }
        }
      }
    }

    // Roadblocks (from level 3), by chance, down the road ahead and out of sight. The wait
    // only counts down while none is up, so the next comes a while after the last one ends.
    if (level >= ROADBLOCKS.from && !this.list.some((u) => u.role === 'block')) {
      this.blockIn -= dt;
      if (this.blockIn <= 0) {
        const every = ROADBLOCKS.every[Math.min(ROADBLOCKS.every.length, level) - 1] || 40;
        this.blockIn = every * (0.7 + 0.6 * this.random());
        const chance = ROADBLOCKS.chance[Math.min(ROADBLOCKS.chance.length, level) - 1] ?? 0;
        if (this.random() < chance) {
          // Tried again soon when there's no spot for one (not seen, or nowhere out of sight ahead).
          if (!seen) this.blockIn = ROADBLOCKS.retry;
          else if (!this.placeRoadblock(level, lineup.chaser, player, events)) this.blockIn = ROADBLOCKS.retry;
        }
      }
    }

    // A cop waiting on a side street ahead, to charge out at the player (from level `LURK.from`), on top of the lineup.
    if (level >= LURK.from) {
      this.lurkIn -= dt;
      if (this.lurkIn <= 0) {
        const every = LURK.every[Math.min(LURK.every.length, level) - 1] || 25;
        this.lurkIn = every * (0.7 + 0.6 * this.random());
        if (seen && !this.list.some((u) => u.role === 'lurk') && this.random() < LURK.chance) {
          const spot = this.lurkSpot(player);
          if (spot) this.add(lineup.chaser, 'lurk', spot);
        }
      }
    }

    // A door squeeze now and then (from level 2): both doors swipe in at once.
    this.squeezeIn -= dt;
    if (level >= SQUEEZE.from && this.squeezeIn <= 0) {
      this.squeezeIn = SQUEEZE.every * (0.7 + 0.6 * this.random());
      const doors = this.chasers.filter((u) => u.slot === 'left' || u.slot === 'right');
      if (doors.some((u) => u.slot === 'left') && doors.some((u) => u.slot === 'right') && this.random() < SQUEEZE.chance) for (const u of doors) u.squeeze = SQUEEZE.for;
    }

    // Slots, every so often, among the chasers on the road; each keeps its own unless another is much better placed.
    this.slotsIn -= dt;
    if (this.slotsIn <= 0) {
      this.slotsIn = UNITS.slotsEvery;
      const chasers = this.list.filter((u) => u.role === 'chase' && reports.has(u.id));
      const names = [...SLOTS[Math.min(SLOTS.length, Math.max(1, level)) - 1]];
      if (level === 2 && this.chaseClock % SLOTS_AHEAD.every < SLOTS_AHEAD.on) names.push('ahead-left');
      // Which fills first varies a little.
      if (names.length > 2 && this.random() < SLOTS_AHEAD.swap) {
        const a = 1 + Math.floor(this.random() * (names.length - 1));
        const b = 1 + Math.floor(this.random() * (names.length - 1));
        [names[a], names[b]] = [names[b], names[a]];
      }
      const slots = assignSlots(
        chasers.map((u) => ({ id: u.id, p: at(u), slot: u.slot })),
        player,
        level,
        names,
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
    // Seen: close, where the player can't see it come in (behind, ahead, or a side street).
    // Lost: round where they were last seen (to join the search), never right by the
    // player, who'd be found by a car out of nowhere.
    const hidden = (x: Spot) => this.unseen(player.p, x.p);
    const spot = lastSeen
      ? this.findSpot(lastSeen, UNITS.searchNear, UNITS.searchFar, false, undefined, { p: player.p, m: UNITS.sideNear }, hidden)
      : (this.backupSpot(player) ?? this.findSpot(player.p, UNITS.sideNear, UNITS.sideFar, false, player.heading, undefined, hidden));
    return spot ? this.add(kind, 'chase', spot) : null;
  }

  /** Where backup comes in while the cops see the player (see `BACKUP`): the way picked by chance first, then the others. */
  private backupSpot(player: PlayerSpot): Spot | null {
    const B = BACKUP;
    const share = B.aheadShare[Math.min(B.aheadShare.length, Math.max(1, this.level)) - 1];
    const r = this.random();
    const order: ('ahead' | 'behind' | 'side')[] = r < share ? ['ahead', 'side', 'behind'] : r < share + (1 - share) / 2 ? ['behind', 'side', 'ahead'] : ['side', 'behind', 'ahead'];
    const free = (s: Spot) => this.clearAt(s.p);
    for (const way of order) {
      if (way === 'behind') {
        // Behind the player, out of sight too (they may be looking back, or reversing).
        for (const m of B.behind) {
          const s = spawnBehind(this.graph, player, m);
          if (s && free(s) && this.unseen(player.p, s.p)) return s;
        }
      } else if (way === 'ahead') {
        for (const m of B.ahead) {
          const s = spawnAhead(this.graph, player, m);
          if (s && free(s) && this.unseen(player.p, s.p)) return s;
        }
      } else {
        const s = this.findSpot(player.p, B.side[0], B.side[1], false, undefined, undefined, (x) => this.unseen(player.p, x.p));
        if (s) return s;
      }
    }
    return null;
  }

  /** Where an ambusher comes in: close ahead, out of sight: on the road ahead in the player's lane facing them, or failing that a side street ahead (into the junction). */
  private ambushSpot(player: PlayerSpot): Spot | null {
    const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
    const along = (p: Point) => (p[0] - player.p[0]) * fx + (p[1] - player.p[1]) * fy;
    // On the player's own carriageway, in their lane, facing them (never the far side of a divided road).
    const road = () => {
      for (const m of AMBUSH.ahead) {
        const s = spawnAhead(this.graph, player, m);
        if (s && along(s.p) > Math.min(m * 0.4, 30) && this.unseen(player.p, s.p) && this.clearAt(s.p)) return s;
      }
      return null;
    };
    // A side street: a junction ahead, the cop on a street coming into it, hidden from the player.
    const side = () => this.findSpot(player.p, AMBUSH.side[0], AMBUSH.side[1], false, player.heading, undefined, (x) => along(x.p) > AMBUSH.side[0] * 0.5 && this.unseen(player.p, x.p));
    // The road ahead first; a side street only when there's no spot on it.
    return road() ?? side();
  }

  /** A roadblock down the road ahead, at the first distance with a spot out of sight and clear of parked cars and other cops (on top of the lineup: one at a time, no other limit). False when there's none. */
  private placeRoadblock(level: number, chaser: CopId, player: PlayerSpot, events: UnitEvent[]): boolean {
    for (const m of ROADBLOCKS.ahead) {
      const site = roadblockSite(this.graph, player, m);
      if (!site || !this.unseen(player.p, site.p)) continue;
      const { cars, pieces } = roadblockLayout(site, this.random, level, chaser);
      if (!cars.every((c) => this.clearAt(c.spot.p))) continue;
      const units = cars.map((c) => this.add(c.kind, 'block', c.spot).id);
      const b: ChaseRoadblock = { id: this.nextBlock++, p: site.p, heading: site.heading, z: site.z, w: site.w, pieces, units, time: 0 };
      this.roadblocks.push(b);
      this.roadblockVersion++;
      events.push({ type: 'roadblock', id: b.id });
      return true;
    }
    return false;
  }

  /** Where a cop waits to charge out: on a side street coming into a junction ahead of the player, out of their sight. */
  private lurkSpot(player: PlayerSpot): Spot | null {
    const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
    const along = (p: Point) => (p[0] - player.p[0]) * fx + (p[1] - player.p[1]) * fy;
    return this.findSpot(player.p, LURK.at[0], LURK.at[1], false, player.heading, undefined, (x) => along(x.p) > LURK.at[0] * 0.6 && Math.abs(Math.cos(x.heading - player.heading)) < 0.6 && this.unseen(player.p, x.p));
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

/**
 * A spot on the roads `near` to `far` m from `center` (a cop searching round where the
 * player was last seen), or null. With `heading` (the way the player was going), mostly
 * the way they went: down the street ahead or the side streets off it.
 */
export function searchSpot(graph: RoadGraph, center: Point, near: number, far: number, random: () => number, heading?: number): Spot | null {
  const grid = graph.grid;
  for (let tries = 0; tries < 12; tries++) {
    const a = heading !== undefined && tries < 8 && random() < 0.75 ? heading + (random() - 0.5) * 2.4 : random() * Math.PI * 2;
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
