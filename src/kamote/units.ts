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
 *   new, out of the player's sight (round a corner, or past `UNITS.popIn`). Near the
 *   player (`wake` m, or `wakeHidden` behind a building) idle units are real cars; patrols
 *   always are. A violation one of them sees starts a chase (the game session's call), with
 *   that unit first. During a cargo run they're all away. After a run with violations, a few
 *   wait near the drop-off (`placeNear`).
 * - **The chase's lineup** follows the alert level (`LINEUP`), the same on every graphics
 *   setting (the cops are the mode, not scenery). Each cop in it has a **place**
 *   (`UnitPlace`): the **chasers**, the level's own car; the **rammers** (from level 3, the
 *   SUVs), who come at the player head on and then stay in the chase; and **others** who
 *   join along the way: roaming cops that see the player, cops out of a side street, and a
 *   roadblock's cars once the player is past. Each place has its own count, so a rammer or
 *   a roadblock never waits for a chaser's place. One of the others moves up when a place
 *   of its kind opens. A roadblock still waiting is on top of all of it, and so are wrecks
 *   and cops on their way out.
 * - **In a chase**, a patrol or idle unit that sees the player joins it there and then while
 *   there's a place (`spotted`); with none, it goes on with what it was doing.
 * - **Nobody vanishes in plain view**: whatever the reason a cop goes (dropped out, replaced,
 *   wrecked, left far behind), its car is only taken away once the player hasn't been able
 *   to see it for `goneAfter` s (off the screen, behind a building, or too far to be drawn)
 *   and it's over `goneFrom` m off. Until then it turns its lights off and drives away.
 * - **Backup**, one at a time, every `backupEvery` s at the level while a chaser's place is
 *   open: the nearest patrol or idle unit of the right kind lights up and joins, or a new one
 *   comes in close where the player can't see it (`BACKUP`): on the road behind, on the
 *   road ahead facing them (more often at higher levels), or on a side street; failing
 *   those, from a junction `sideNear` to `sideFar` m off.
 * - **Lost, stuck and trailing units**: a chaser more than `lost` m away that doesn't see
 *   the player for `lostFor` s drops out of the chase, and so does one stuck somewhere
 *   (`stuckFor`) or trailing far behind without getting any closer (`trailFor`); a new one
 *   comes in `backupAfter` s later, nearer: ahead or to the side if it can, or while the
 *   cops have lost the player, round where they last saw them (never right by the player).
 * - Cops only ever come in or wait on proper streets (`street`), not the narrow lanes
 *   and driveways.
 * - **A new level** doesn't swap the cars at once: the old kind keeps chasing, and one of
 *   them leaves each time a car of the new kind arrives in the same place (within `arrive`
 *   m of the player).
 * - **Rammers** (the SUVs, levels 3 and 4) come in close ahead of the player but out of
 *   their sight (role `ambush`), on the road ahead in their lane facing them (on their own
 *   carriageway, never the far side of a divided road), or failing that on a side street
 *   into a junction ahead, or far enough down a straight road to be hard to make out, one or
 *   two at a time, already rolling at the player, every so often by chance (`AMBUSH`), only
 *   while a cop sees the player. They charge the player head on (kamote/ai/moves.ts, an
 *   intercept), and once past, turn round and chase.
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
 *   little each time. The rest follow behind, each further back than the last (`queue`). A cop ahead in the player's way blocks them
 *   (a rolling roadblock at speed, a dead stop when slow); what each does by level (PITs, rams, swipes, pins, intercepts,
 *   cut-offs) is kamote/tactics.ts and kamote/ai/moves.ts.
 * - **Roadblocks** (levels 3 and 4, kamote/roadblocks.ts): every so often, down the road
 *   ahead and out of sight (round a corner, or too far off to make out), while a cop sees
 *   the player: cop cars parked across the road (role `block`, lights on). Once the
 *   player is past (or after a while) they join the chase as others while there's a place,
 *   else drive off. Their pieces go once the player is far off.
 * - **Disabled units** (`disable`, a cop out of HP or flipped over: the drive decides,
 *   kamote/takedowns.ts): out of the chase where they lie (role `disabled`), gone once out
 *   of sight far behind (or the oldest, past `wrecks` of them, once out of sight). The next backup waits a while (`REPLACE_DISABLED`), and only by chance is one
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

/** In the chase but not driving after the player yet: a rammer coming in, a roadblock's car, a cop waiting on a side street to charge out. */
export function settingUp(role: UnitRole): boolean {
  return role === 'ambush' || role === 'block' || role === 'lurk';
}

/** A cop's place in the chase's lineup: the level's own car, a rammer, or one that joined along the way. */
export type UnitPlace = 'chaser' | 'rammer' | 'other';

export interface Unit {
  id: number;
  kind: CopId;
  role: UnitRole;
  /** Its place in the chase's lineup (while it's in one). */
  place: UnitPlace;
  /** Where it was put: parked there (idle), or where it came in from. */
  spot: Spot;
  /** No road was found there: the drive looks for open road nearby. */
  rough: boolean;
  /** A real car in the physics now (near the player, or in the chase). */
  live: boolean;
  /** Its place round the player in a chase, and whether it's the loose level 1 door. */
  slot: SlotName;
  loose: boolean;
  /** Following behind with others in front of it: how many (it hangs back for them). */
  queue: number;
  /** Seconds the player hasn't been able to see it. */
  hiddenFor: number;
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

/** What the drive reports for a live unit: where it is, whether it sees the player, and whether it's in the camera's view (buildings aside; left out: it may be). */
export interface UnitReport {
  p: Point;
  seen: boolean;
  onScreen?: boolean;
}

/** An alert level's force: the chasers' car and how many, the rammers' and how many, and how many others may join along the way. */
export interface Lineup {
  chaser: CopId;
  chasers: number;
  rammer: CopId | null;
  rammers: number;
  others: number;
}

/** The force at each alert level, the same on every graphics setting. */
export const LINEUP: Lineup[] = [
  { chaser: 'patrol-sedan', chasers: 3, rammer: null, rammers: 0, others: 2 },
  { chaser: 'patrol-sedan', chasers: 5, rammer: null, rammers: 0, others: 3 },
  { chaser: 'highway-sedan', chasers: 6, rammer: 'light-suv', rammers: 2, others: 3 },
  { chaser: 'highway-sedan', chasers: 8, rammer: 'heavy-suv', rammers: 2, others: 4 },
];

export function lineupAt(level: number): Lineup {
  return LINEUP[Math.min(LINEUP.length, Math.max(1, level)) - 1];
}

/** The most cops after the player at once at an alert level (a roadblock still waiting is on top). */
export function mostCops(level: number): number {
  const l = lineupAt(level);
  return l.chasers + l.rammers + l.others;
}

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
  /** Idle units parked round the player, and where (m from the player). */
  idleCount: 3,
  idleNear: 250,
  idleFar: 450,
  /** An idle unit (not live) or a patrol this far from the player is put somewhere new. */
  idleDrop: 600,
  /** At least this far apart (m), and this far from a parked car (m). */
  apart: 80,
  clearOfParked: 8,
  /** A cop car coming in keeps this far (m) from the others. */
  clearOfCops: 8,
  /** An idle unit becomes a real car within `wake` m of the player, or `wakeHidden` behind a building (so it's standing there already when the player comes round the corner), and stops being one past `sleep`, out of sight. */
  wake: 170,
  wakeHidden: 320,
  sleep: 380,
  /** A cop's car is only taken away once the player hasn't been able to see it for `goneAfter` s and it's over `goneFrom` m off; who can see whom is looked at every `viewEvery` s. */
  goneAfter: 3,
  goneFrom: 150,
  viewEvery: 0.25,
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
  /** The chase's first cop, when the player starts one from KamoteCam: this far behind (m). */
  firstBack: 40,
  /** A leaving unit gets a new place to drive off to every this many seconds. */
  leaveFor: 25,
  /** Wrecks lying about at once: past this many, the oldest out of sight goes, however near. */
  wrecks: 6,
  /** Past the lineup by this many while the old level's kind is still about. */
  swapping: 2,
  /** Seconds between slot handouts, and between looks for idle spots. */
  slotsEvery: 2,
  placeEvery: 1,
};

/** A disabled unit: the next backup waits `after` s (somewhere between), and by `chance` one is owed for it then. */
export const REPLACE_DISABLED = { chance: 0.6, after: [8, 14] as [number, number] };

/** Patrols: how many, where they start (m from the player, out of sight), how far their next stop is, when one's reached (m), and their cruising speed (m/s, about 40 km/h). */
export const PATROL = { count: 2, near: 200, far: 400, next: [150, 400], reached: 20, speed: 11 };

/** Rammers coming in: seconds between tries at each level (none at 1 and 2), the chance a try comes, seconds to the next after one that found no spot, how far ahead along the road (m, the first out of sight), and how long one lasts at most (s). */
export const AMBUSH = { every: [0, 0, 22, 16], chance: 0.75, retry: 2, ahead: [70, 95, 120, 150, 190, 240], side: [60, 170], for: 25, pair: 14, speed: 16 };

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
  /** The chase's level, set each step. */
  private level = 1;
  private viewIn = 0;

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

  /** Units in a chase (chasing, coming in to ram, at a roadblock, or waiting on a side street to charge out). */
  get active(): Unit[] {
    return this.list.filter((u) => u.role === 'chase' || settingUp(u.role));
  }

  /** The units driving after the player. */
  get chasers(): Unit[] {
    return this.list.filter((u) => u.role === 'chase');
  }

  /** The units counted in the lineup: everyone in the chase but a roadblock still waiting. */
  get lineup(): Unit[] {
    return this.list.filter((u) => u.role === 'chase' || u.role === 'ambush' || u.role === 'lurk');
  }

  /** How many of the lineup have this place (of car `kind`, if given). */
  private inPlace(place: UnitPlace, kind?: CopId): number {
    return this.lineup.filter((u) => u.place === place && (!kind || u.kind === kind)).length;
  }

  /** The place open for a car of `kind` at the chase's level: its own kind's first, else among the others; null when there's none. */
  private openPlace(kind: CopId): UnitPlace | null {
    const l = lineupAt(this.level);
    if (kind === l.chaser && this.inPlace('chaser', kind) < l.chasers) return 'chaser';
    if (kind === l.rammer && this.inPlace('rammer', kind) < l.rammers) return 'rammer';
    return this.inPlace('other') < l.others ? 'other' : null;
  }

  /** Takes up a place in the chase. */
  private enter(u: Unit, place: UnitPlace) {
    u.place = place;
    this.setRole(u, 'chase');
  }

  /** The player hasn't been able to see it for a while, and it's well off: its car can go. */
  private canGo(u: Unit, player: Point): boolean {
    return u.hiddenFor >= UNITS.goneAfter && dist(this.where(u), player) > UNITS.goneFrom;
  }

  /** Out of the chase: gone if the player can't see it, else lights off and driving away. */
  private drop(u: Unit, player: PlayerSpot) {
    if (this.canGo(u, player.p)) this.remove(u);
    else this.leave(u, player);
  }

  /** How long each unit has been out of the player's view: off the screen, behind a building, too far to be drawn, or no car there. */
  private watch(player: Point, reports: Map<number, UnitReport>, dt: number) {
    for (const u of this.list) {
      const r = reports.get(u.id);
      const inView = u.live && r !== undefined && r.onScreen !== false && dist(player, r.p) < UNITS.popIn && !this.hidden(player, r.p);
      u.hiddenFor = inView ? 0 : u.hiddenFor + dt;
    }
  }

  /** A unit in the chase is disabled (flipped over, or slammed into something): out of it where it lies, backup owed. True if it was in the chase. */
  disable(id: number): boolean {
    const u = this.get(id);
    if (!u || (u.role !== 'chase' && !settingUp(u.role))) return false;
    const chaser = u.place === 'chaser' && u.role === 'chase';
    this.setRole(u, 'disabled');
    // Not straight away: a while before the next backup comes, and only by chance one owed for it.
    const R = REPLACE_DISABLED;
    const wait = R.after[0] + this.random() * (R.after[1] - R.after[0]);
    this.backupIn = Math.max(this.backupIn, wait);
    if (this.random() < R.chance && chaser) this.owed.push(wait);
    return true;
  }

  get(id: number): Unit | undefined {
    return this.list.find((u) => u.id === id);
  }

  private add(kind: CopId, role: UnitRole, spot: Spot, rough = false): Unit {
    const u: Unit = { id: this.nextId++, kind, role, place: 'chaser', spot, rough, live: role !== 'idle', slot: 'behind', loose: false, queue: 0, hiddenFor: 0, roleTime: 0, goal: null, lostFor: 0, movedAt: null, still: 0, squeeze: 0, charge: 0, startSpeed: 0, trail: 0, trailBest: Infinity };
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

  /** A junction spot `near` to `far` m from `center`, at least `UNITS.apart` from where the other units are now (and `clearOf.m` from `clearOf.p`); leaning toward `toward` (rad) if given. */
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
      if (this.list.some((u) => dist(this.where(u), spot.p) < UNITS.apart)) continue;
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
      this.enter(u, 'chaser');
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
      if (idle.length >= UNITS.idleCount) {
        idle.sort((a, b) => Math.hypot(b.spot.p[0] - center[0], b.spot.p[1] - center[1]) - Math.hypot(a.spot.p[0] - center[0], a.spot.p[1] - center[1]));
        this.remove(idle[0]);
      }
      this.add('patrol-sedan', 'idle', spot);
    }
  }

  /** In a chase: a patrol or idle unit sees the player and joins while there's a place; with none, it goes on as it was. */
  spotted(id: number) {
    const u = this.get(id);
    if (!u || (u.role !== 'idle' && u.role !== 'patrol')) return;
    const place = this.openPlace(u.kind);
    if (place) this.enter(u, place);
  }

  /** Idle units and patrols that see the player, nearest first (a violation in their sight starts a chase). */
  watching(reports: Map<number, UnitReport>, player: Point): Unit[] {
    return this.list
      .filter((u) => (u.role === 'idle' || u.role === 'patrol') && u.live && reports.get(u.id)?.seen)
      .sort((a, b) => dist(reports.get(a.id)!.p, player) - dist(reports.get(b.id)!.p, player));
  }

  /**
   * One frame. `level` is the chase's alert level (null: none on); `reports`, what the
   * drive said of each live unit.
   */
  step(w: { player: PlayerSpot; mode: CopMode; level: number | null; reports: Map<number, UnitReport>; seen?: boolean; lastSeen?: Point | null }, dt: number): UnitEvent[] {
    const events: UnitEvent[] = [];
    const { player, reports } = w;
    const at = (u: Unit) => reports.get(u.id)?.p ?? u.spot.p;
    this.where = at;
    for (const u of this.list) u.roleTime += dt;

    this.viewIn -= dt;
    if (this.viewIn <= 0) {
      this.watch(player.p, reports, UNITS.viewEvery);
      this.viewIn += UNITS.viewEvery;
    }

    // Leaving and disabled units: gone once the player can't see them, far off. Too many wrecks: the oldest out of sight, however near.
    for (const u of [...this.list]) {
      if (u.role !== 'leave' && u.role !== 'disabled') continue;
      if (this.canGo(u, player.p)) this.remove(u);
      else if (u.role === 'leave' && u.roleTime > UNITS.leaveFor) this.away(u, player);
    }
    const wrecks = this.list.filter((u) => u.role === 'disabled');
    if (wrecks.length > UNITS.wrecks) {
      const oldest = wrecks.sort((a, b) => b.roleTime - a.roleTime).find((u) => u.hiddenFor >= UNITS.goneAfter);
      if (oldest) this.remove(oldest);
    }
    // Rammers past the player (or after a while) turn round and chase like the rest.
    for (const u of [...this.list]) {
      if (u.role !== 'ambush') continue;
      const p = at(u);
      const along = (p[0] - player.p[0]) * Math.cos(player.heading) + (p[1] - player.p[1]) * Math.sin(player.heading);
      if (along < -10 || u.roleTime > AMBUSH.for) this.setRole(u, 'chase');
    }
    // Roadblock cars: once the player is past them (or after a while), they chase while there's a place among the others; else they drive off.
    for (const u of [...this.list]) {
      if (u.role !== 'block') continue;
      const p = at(u);
      const along = (p[0] - player.p[0]) * Math.cos(player.heading) + (p[1] - player.p[1]) * Math.sin(player.heading);
      if (along >= -ROADBLOCKS.passed && u.roleTime <= ROADBLOCKS.for) continue;
      if (this.inPlace('other') < lineupAt(this.level).others) this.enter(u, 'other');
      else this.leave(u, player);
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
      if (w.mode === 'run' || (dist(p, player.p) > UNITS.idleDrop && this.canGo(u, player.p))) this.remove(u);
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
      if (w.level === null && this.list.filter((u) => u.role === 'idle').length < UNITS.idleCount) {
        const spot = this.findSpot(player.p, UNITS.idleNear, UNITS.idleFar, true, player.heading, undefined, (x) => this.unseen(player.p, x.p));
        if (spot) this.add('patrol-sedan', 'idle', spot);
      }
      if (w.level === null && this.list.filter((u) => u.role === 'patrol').length < PATROL.count) {
        const spot = this.findSpot(player.p, PATROL.near, PATROL.far, false, undefined, undefined, (x) => this.unseen(player.p, x.p));
        if (spot) this.add('patrol-sedan', 'patrol', spot);
      }
    }

    if (w.level !== null) this.manageChase(w.level, player, reports, at, dt, events, w.seen ?? true, w.lastSeen ?? null);

    // Live: every unit in the chase or leaving, and the patrols; idle ones near the player, until they're far off and out of sight.
    for (const u of this.list) {
      if (u.role !== 'idle') continue;
      const d = dist(at(u), player.p);
      const want = w.mode !== 'run' && (u.live ? d < UNITS.sleep || !this.canGo(u, player.p) : d < UNITS.wake || (d < UNITS.wakeHidden && this.hidden(player.p, u.spot.p)));
      if (want !== u.live) {
        u.live = want;
        this.version++;
      }
    }
    return events;
  }

  private manageChase(level: number, player: PlayerSpot, reports: Map<number, UnitReport>, at: (u: Unit) => Point, dt: number, events: UnitEvent[], seen: boolean, lastSeen: Point | null) {
    const lineup = lineupAt(level);
    // A level up: the new kind's first car comes soon.
    if (level > this.level) this.backupIn = Math.min(this.backupIn, UNITS.backupOnLevel);
    // Up to level 3 or 4: the next roadblock try comes soon (the wait at the level below may have been long).
    if (level > this.level && level >= ROADBLOCKS.from) this.blockIn = Math.min(this.blockIn, ROADBLOCKS.first);
    this.level = level;
    this.chaseClock += dt;
    // One of the others moves up when a place of its own kind opens.
    for (const u of this.lineup) {
      if (u.place !== 'other') continue;
      const place = this.openPlace(u.kind);
      if (place && place !== 'other') u.place = place;
    }

    // Cops left far behind, or stuck, drop out; backup is owed for each chaser.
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
        if (u.place === 'chaser') this.owed.push(UNITS.backupAfter + this.random() * UNITS.backupJitter);
        this.drop(u, player);
        events.push({ type: 'lost', id: u.id });
      }
    }

    // A new level's car that has arrived sends one of the old kind in its place away, the farthest first.
    const isOld = (u: Unit) => u.role === 'chase' && ((u.place === 'chaser' && u.kind !== lineup.chaser) || (u.place === 'rammer' && u.kind !== lineup.rammer));
    const old = this.chasers.filter(isOld).sort((a, b) => dist(at(b), player.p) - dist(at(a), player.p));
    for (const u of old.length ? this.lineup : []) {
      if (u.place === 'other' || isOld(u) || this.swapped.has(u.id) || !reports.has(u.id) || dist(at(u), player.p) > UNITS.arrive) continue;
      const i = old.findIndex((o) => o.place === u.place);
      if (i < 0) continue;
      this.swapped.add(u.id);
      this.drop(old.splice(i, 1)[0], player);
    }

    // Backup: on its timer, and the owed ones sooner. Of the new kind only; while the old
    // kind is still about, a little past the lineup (they're on their way out).
    this.backupIn -= dt;
    this.owed = this.owed.map((t) => t - dt);
    const due = this.owed.findIndex((t) => t <= 0);
    if (this.backupIn <= 0 || due >= 0) {
      if (due >= 0) this.owed.splice(due, 1);
      else this.backupIn = UNITS.backupEvery[Math.min(UNITS.backupEvery.length, level) - 1];
      if (this.openPlace(lineup.chaser) === 'chaser' && this.lineup.length < mostCops(level) + (old.length ? UNITS.swapping : 0)) {
        const joined = this.reinforce(lineup.chaser, player, at, seen ? null : lastSeen);
        if (joined) events.push({ type: 'joined', id: joined.id });
        // Nowhere out of sight just now: try again soon.
        else if (due < 0) this.backupIn = Math.min(this.backupIn, UNITS.backupRetry);
      }
    }

    // Rammers (the SUVs), by chance: close ahead but out of sight, on the road ahead facing the player or out of a side street; two when both places are open.
    if (lineup.rammer) {
      this.ambushIn -= dt;
      if (this.ambushIn <= 0) {
        const every = AMBUSH.every[level - 1] || 30;
        this.ambushIn = every * (0.7 + 0.6 * this.random());
        // Only while a cop sees the player: nobody sets up for a player they've lost.
        if (seen && this.openPlace(lineup.rammer) === 'rammer' && this.random() < AMBUSH.chance) {
          const spot = this.ambushSpot(player);
          // Nowhere out of sight ahead just now: tried again soon.
          if (!spot) this.ambushIn = AMBUSH.retry;
          else {
            const ram = (s: Spot) => {
              const u = this.add(lineup.rammer!, 'ambush', s);
              [u.place, u.startSpeed] = ['rammer', AMBUSH.speed];
              return u;
            };
            const u = ram(spot);
            events.push({ type: 'ambush', id: u.id });
            // A second one just behind it on the same road.
            const second = this.openPlace(lineup.rammer) === 'rammer' ? spawnBehind(this.graph, spot, AMBUSH.pair) : null;
            if (second && this.unseen(player.p, second.p) && !this.parked.near(second.p, UNITS.clearOfParked) && !this.list.some((x) => x !== u && dist(this.where(x), second.p) < 6)) ram(second);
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

    // A cop waiting on a side street ahead, to charge out at the player (from level `LURK.from`), while there's a place.
    if (level >= LURK.from) {
      this.lurkIn -= dt;
      if (this.lurkIn <= 0) {
        const every = LURK.every[Math.min(LURK.every.length, level) - 1] || 25;
        this.lurkIn = every * (0.7 + 0.6 * this.random());
        const place = this.openPlace(lineup.chaser);
        if (seen && place && !this.list.some((u) => u.role === 'lurk') && this.random() < LURK.chance) {
          const spot = this.lurkSpot(player);
          if (spot) this.add(lineup.chaser, 'lurk', spot).place = place;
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
      // Those following behind, nearest first, each hanging back for the ones in front.
      const behind = chasers.filter((u) => u.slot === 'behind').sort((a, b) => dist(at(a), player.p) - dist(at(b), player.p));
      behind.forEach((u, i) => (u.queue = i));
      for (const u of chasers) if (u.slot !== 'behind') u.queue = 0;
    }
  }

  /** The nearest idle unit or patrol of `kind` within reach joins; else a new one comes in from a junction out of sight. */
  private reinforce(kind: CopId, player: PlayerSpot, at: (u: Unit) => Point, lastSeen: Point | null): Unit | null {
    const idle = this.list.filter((u) => (u.role === 'idle' || u.role === 'patrol') && u.kind === kind && dist(at(u), player.p) < UNITS.joinFrom && (u.live || this.unseen(player.p, u.spot.p))).sort((a, b) => dist(at(a), player.p) - dist(at(b), player.p));
    if (idle.length) {
      this.enter(idle[0], 'chaser');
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

  /** A roadblock down the road ahead, at the first distance with a spot out of sight and clear of parked cars and other cops (one at a time, on top of the lineup). False when there's none. */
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
    this.setRole(u, 'leave');
    this.away(u, player);
  }

  /** Somewhere for a leaving unit to drive off to, on its own side of the player. */
  private away(u: Unit, player: PlayerSpot) {
    const p = this.where(u);
    const from = Math.atan2(p[1] - player.p[1], p[0] - player.p[0]);
    u.goal = this.findSpot(player.p, 300, 450, false, from) ?? u.goal ?? u.spot;
    u.roleTime = 0;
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
