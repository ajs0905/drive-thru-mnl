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
 *   (`UnitPlace`): the **chasers**, the level's own cars; the **rammers** (from level 3, the
 *   SUVs), who come at the player head on and drive off once past; and **others** who
 *   join along the way: roaming cops that see the player, cops out of a side street, and one
 *   of a roadblock's cars or a rammer that missed, when hardly anyone else is after the
 *   player (`few`). Each place has its own count, so a rammer or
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
 * - **The director** (kamote/ai/director.ts) says what they do together: it hands each
 *   chasing cop its part (`Unit.part`: a spot round the player, and what it may do there),
 *   and asks for the plays set up out of the player's sight, only while a cop sees them:
 *   - **rammers** (the SUVs at levels 3 and 4, the Armored Truck at 5, whose head-on hit ends the
 *     chase: kamote/takedowns.ts `TOTAL`) come in on the player's own road in front of
 *     them (role `ambush`, `AMBUSH`), in their lane facing them, two at 3
 *     and 4 (the second a little way behind the first) and one truck, already rolling at the player: hidden if there's something to hide it, else far down
 *     the road. It charges head on, and once past, drives off (or turns round and chases with
 *     `few` cops or fewer on the player; the truck never);
 *   - **side street cops** (`LURK`): one waits on a street coming into a junction ahead, or one
 *     on each side of it, lights off; they come on as the player gets near, and out it charges;
 *   - **roadblocks** (from level 2, kamote/roadblocks.ts), down the road ahead: cop cars
 *     parked across the road (role `block`, lights on). Once the player is past (or after a
 *     while) they stay where they are (`done`), gone once out of sight; one joins the chase
 *     with `few` cops or fewer on the player. Their pieces go once the player is far off.
 * - **Disabled units** (`disable`, a cop out of HP or flipped over: the drive decides,
 *   kamote/takedowns.ts): out of the chase where they lie (role `disabled`), gone once out
 *   of sight far behind (or the oldest, past `wrecks` of them, once out of sight). The next backup waits a while (`REPLACE_DISABLED`), and only by chance is one
 *   owed for it; from level 3 on they're replaced for sure, two or three at once (`WAVE`).
 * - New cop cars never come in on a parked car or another cop (`clearAt`).
 */
import type { Point } from '../map/types';
import { hypot2 } from '../map/hypot';
import { anchorPose, snap, type RoadGraph } from '../routing/graph';
import { CHASE, sidesShut, type PlayerSpot } from './chase';
import { isSuv, type CopId } from '../car/cops';
import { WRECKER } from './takedowns';
import { Director, IDLE_PART, type Part, type PlayName } from './ai/director';
import { roadLook, spawnAhead, spawnBehind, type Spot } from './pursuit';
import { roadblockLayout, roadblockSite, ROADBLOCKS, type BlockCar, type BlockJob, type ChaseRoadblock, type RoadblockLayout, type RoadblockSite } from './roadblocks';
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
  /** Its part in the chase (kamote/ai/director.ts). */
  part: Part;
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
  /** Seconds left of charging the player (out of a side street), and waiting there with its lights on already: about to. */
  charge: number;
  warn: boolean;
  /** At a roadblock: what it does besides stand there, and whether it has started (rolling into the gap). */
  does: BlockJob | null;
  rolling: boolean;
  /** Waiting there: the nearest the player has come (m). */
  nearest: number;
  /** Its speed (m/s) the moment it comes in (ambushers come in already rolling). */
  startSpeed: number;
  /** A roadblock's car the player has got past: it stays there, out of the chase. */
  done: boolean;
  /** Out of a trap for its charge only: then it drives off, unless the player has hardly anyone after them. */
  brief: boolean;
  /** Driving off, it comes back into the chase if it gets to see the player again (decided as it leaves). */
  returns: boolean;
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

/** An alert level's force: the chasers' car and how many (some of them another car: `also`, up to so many), the rammers' and how many, and how many others may join along the way. */
export interface Lineup {
  chaser: CopId;
  chasers: number;
  also?: { kind: CopId; count: number };
  rammer: CopId | null;
  rammers: number;
  others: number;
}

/** The force at each alert level, the same on every graphics setting. */
export const LINEUP: Lineup[] = [
  { chaser: 'patrol-sedan', chasers: 3, rammer: null, rammers: 0, others: 2 },
  { chaser: 'patrol-sedan', chasers: 5, also: { kind: 'patrol-hatch', count: 3 }, rammer: null, rammers: 0, others: 3 },
  { chaser: 'highway-sedan', chasers: 6, rammer: 'light-suv', rammers: 2, others: 3 },
  { chaser: 'highway-sedan', chasers: 8, rammer: 'heavy-suv', rammers: 2, others: 4 },
  { chaser: 'heavy-suv', chasers: 10, also: { kind: 'ram-pickup', count: 2 }, rammer: 'armored-truck', rammers: 1, others: 5 },
];

export function lineupAt(level: number): Lineup {
  return LINEUP[Math.min(LINEUP.length, Math.max(1, level)) - 1];
}

/**
 * A rolling block that forms ahead, when the cops behind can't: `count` cars side by side
 * (`three` where the road is over `wide` m, at level 5), going the player's way at `pace` of
 * their speed, out of sight at one of `ahead` m (never in plain view: they'd pop up down the road and wait there), the outer ones `back` m behind the middle or the first. Only for a
 * player over `over` m/s (how often: director.ts `wallAgain`). With the lineup full, chasers left over `spare` m
 * off make way.
 */
export const WALL_AHEAD = { count: 2, wide: 10.5, narrow: 6.4, pace: 0.6, ahead: [70, 90, 115, 140, 170], over: 13, spare: 110, side: 1.8, side3: 3, back: 2.6 };

/** Is this one of the level's chasers' cars? */
export function isChaser(l: Lineup, kind: CopId): boolean {
  return kind === l.chaser || kind === l.also?.kind;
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
  /** A chaser has driven off from where it came in after this long (s): room for another there. */
  offSpot: 3,
  /** An idle unit becomes a real car within `wake` m of the player, or `wakeHidden` behind a building (so it's standing there already when the player comes round the corner), and stops being one past `sleep`, out of sight. */
  wake: 170,
  wakeHidden: 320,
  sleep: 380,
  /** A cop's car is only taken away once the player hasn't been able to see it for `goneAfter` s and it's over `goneFrom` m off; who can see whom is looked at every `viewEvery` s. */
  goneAfter: 3,
  goneFrom: 150,
  /**
   * With more than this many cars about (wrecks not counted) one goes sooner: after `goneSoon` s that far off, or after
   * `goneAfter` s from `goneNear` m on. In a long manhunt up to 18 of them were still driving off round the player,
   * behind the buildings, and every one costs as much as one that's chasing.
   */
  crowd: 14,
  goneSoon: 1,
  goneNear: 80,
  viewEvery: 0.25,
  /** Seconds between backups at each alert level, and before the first; idle units and patrols this far (m) can join. */
  backupEvery: [10, 8, 6, 3, 1],
  backupFirst: 10,
  joinFrom: 250,
  /** A chaser more than `lost` m from the player and not seeing them for `lostFor` s drops out (not in its first `lostGrace` s, coming in); another comes `backupAfter` s later (plus up to `backupJitter`). */
  lost: [180, 180, 180, 180, 130],
  lostFor: 3,
  lostGrace: 10,
  /** From this level on the ones left behind are swapped sooner: every wait of theirs is this share as long. */
  hurryFrom: 4,
  hurry: [1, 1, 1, 0.5, 0.25],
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
  /** With nowhere there (the player hiding close by where they were seen), this far (m) from level `WAVE.from` on: never nobody looking for them. */
  searchWide: 380,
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
  /** A leaving unit gets a new place to drive off to every this many seconds. This share of them, of the level's own kind, come back in if they see the player within `returnNear` m, from `returnAfter` s on. */
  leaveFor: 25,
  returns: 0.6,
  returnNear: 90,
  returnAfter: 4,
  /** A roadblock's car or a rammer that missed joins the chase only with this many cops or fewer within `fewNear` m of the player: one of them. */
  few: 1,
  fewNear: 130,
  /** Wrecks lying about at once: past this many, the oldest out of sight goes, however near. */
  wrecks: 6,
  /** Past the lineup by this many while the old level's kind is still about. */
  swapping: 2,
  /** Seconds between looks for idle spots. */
  placeEvery: 1,
};

/** A disabled unit: the next backup waits `after` s (somewhere between), and by `chance` one is owed for it then. From level `WAVE.from` on, a wave instead. */
export const REPLACE_DISABLED = { chance: 0.6, after: [8, 14] as [number, number] };

/** From level `from` on, disabled units are always replaced, together: `after` s (from that level up) after the first of them, `size` cars (least, most) as far as there's room for them, and none by the timer until then. So disabling cops buys that long. */
export const WAVE = { from: 3, after: [12, 9, 6], size: [2, 3] as [number, number], retry: 0.7 };

/** A building within this far (m) of the player's middle, straight to the side: a wall right by them. */
const BY_WALL = 3.2;

/** The player is nearly at a play set up ahead of them within `near` m of one of its cops plus `perSpeed` s of their speed: the cops behind start nothing of their own. */
export const ARRIVING = { near: 35, perSpeed: 1.6 };

/** Seconds between looks at the road the player is on. */
const ROAD_EVERY = 0.3;

/** Patrols: how many, where they start (m from the player, out of sight), how far their next stop is, when one's reached (m), and their cruising speed (m/s, about 40 km/h). */
export const PATROL = { count: 2, near: 200, far: 400, next: [150, 400], reached: 20, speed: 11 };

/**
 * Rammers coming in: on the player's own road, in front of them (no further to the side than
 * `straight` of how far ahead it is, so not round a bend), in their lane, facing them: `ahead`
 * m down it where something hides them, or else `far` m, where a car is only a few pixels.
 * How long one lasts at most (s; the truck longer while it's within `still` m ahead of them); its speed (m/s); and how far off (m) one already in the
 * chase is sent away for a new one. The second of two comes this far behind the first (`behind`, m, from and to).
 */
export const AMBUSH = { ahead: [90, 120, 150, 180], far: [220, 250, 280, 320, 360, 420], straight: 0.2, for: 25, speed: 16, swap: 40, still: 160, behind: [28, 100] };

/**
 * A cop waiting on a side street to charge out (`lurk`): on a street coming across the
 * player's road into a junction `at` m ahead, out of sight. Its lights come on `warn` s before
 * it goes; out it comes once the player is `eta` s plus `near` m off, charging (`charge` s of
 * an intercept); given up after `for` s, `giveUp` m off,
 * or once the player has turned off (`turnedOff` m further away again).
 */
export const LURK = { at: [70, 170] as [number, number], eta: 2, near: 20, warn: 1.2, charge: 3, for: 25, giveUp: 260, turnedOff: 30 };

/**
 * Backup coming in while the cops see the player (`BACKUP`): somewhere the player can't see,
 * not far: on the road behind (`behind` m), on the road ahead facing them (`ahead` m), or on
 * a side street (`side` m round). How often each comes ahead, by alert level; the rest
 * split between behind and the side. From level `hotFrom` on they're already driving when they
 * come in, flat out: one ahead the player's way, at a share of their speed up to a top (`lead`:
 * share, m/s; from `UNITS.hurryFrom` on `pace`), to get in front; one behind at the player's speed within `roll` (m/s), and from `UNITS.hurryFrom` on, behind a player over `open.over` m/s who isn't looking back, even on an open road from `open.from` m off, at `open.pace` of their speed up to `open.top` (tried first `open.share` of the time); one on a
 * side street at the least of it, toward where the player will be in `meet` s.
 *
 * Left to that, nearly everyone came up from behind and stayed there: from there they have to
 * get past the player to be in front, and seldom do. So from level `front.from` on, with fewer
 * than `front.want` cops in front of or beside a player over `front.over` m/s (by level, within
 * `front.near` m), the next one comes in from in front: out of a side street at a junction
 * `front.eta` s down the player's road (as near as `front.least` m), timed to be on it as they
 * come by, or else on the road ahead; only with nowhere there, from behind.
 */
export const BACKUP = { behind: [75, 95, 120, 150], ahead: [90, 120, 160], side: [70, 150], aheadShare: [0.25, 0.35, 0.45, 0.5, 0.5], hotFrom: 3, lead: [0.75, 22], pace: [0.9, 32], roll: [9, 32], meet: 4, open: { from: 65, over: 16, pace: 1.25, top: 48, share: 0.6 }, front: { from: 2, want: [0, 1, 2, 3, 4], over: 9, near: 150, eta: [2, 6.5] as [number, number], least: 45, aside: 0.3, roll: [7, 15] as [number, number] } };

/**
 * On a long straight at speed nobody gets past the player, so the ones sent to be in front
 * never are, and the whole chase ends up in one line behind them. So from level `from` on, a
 * player over `over` m/s gets cops further down the road, up to `want` of them on the way at once
 * (by level, from `from`): at the first of `far` m where they can't be seen coming in (round a
 * bend, or past what's drawn, `UNITS.popIn`), at least `eta` s away, already going their way,
 * up to `slower` of their speed under it (less the nearer: it has to pick that up again, `pull`),
 * so the player catches up with them. And the line is cut: with more than
 * `keep` (by level, from `from`) of them more than `back` m behind and at nothing, the last one
 * drops out for one in front, every `every` s at most, and only when there's a place for it there.
 */
export const RELAY = { from: 3, over: 25, far: [200, 250, 310, 380, 490, 550], eta: 4.2, slower: 0.78, pull: 6, least: 7, keep: [3, 2, 3], back: 25, every: 1.5, want: [2, 3, 4], within: 650 };

export type UnitEvent = { type: 'ambush'; id: number } | { type: 'joined'; id: number } | { type: 'lost'; id: number } | { type: 'roadblock'; id: number } | { type: 'disabled'; id: number };

/** What the drive is doing, for the units: free roam, a cargo run (no cops), or alerted after one. */
export type CopMode = 'free' | 'run' | 'alerted';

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

/** The road surface over a road's `z` (m), as drawn. */
const ROAD_TOP = 0.2;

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
      for (let dy = -1; dy <= 1; dy++) for (const q of this.cells.get(ParkedGrid.key(p[0] + dx * 20, p[1] + dy * 20)) ?? []) if (hypot2(q[0] - p[0], q[1] - p[1]) < r) return true;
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
  /** What the cops do together. */
  readonly director: Director;
  /** The road the player is on, for the director, looked up every `ROAD_EVERY` s. */
  private road: { w: number; left: number } | null = null;
  private roadIn = 0;
  private readonly graph: RoadGraph;
  private readonly random: () => number;
  private readonly nodes: number[];
  private readonly parked: ParkedGrid;
  private nextId = 1;
  private backupIn = 0;
  /** Backups owed for units that dropped out (seconds until each comes). */
  private owed: number[] = [];
  /** Chasers disabled since the last wave, and seconds until the next one comes for them (`WAVE`). */
  private down = 0;
  private waveIn: number | null = null;
  /** What's by the player: walls on their left and right, and the road ahead (looked at with `road`). */
  private walls: [boolean, boolean] = [false, false];
  private look: { straight: number; junction: number } | null = null;
  /** Units of a new level's kind that have arrived and sent one of the old kind away. */
  private readonly swapped = new Set<number>();
  private placeIn = 0;
  /** The chase's level, set each step. */
  private level = 1;
  private viewIn = 0;
  /** Seconds until another of the line behind may be sent round (`RELAY`). */
  private relayIn = 0;

  /** Lines of sight past the buildings, to put cops where the player can't see them come in (without: far enough away, `CHASE.sight`). */
  private readonly sight: SightLines | null;

  /** `parked`: where the parked cars stand (map), kept clear. */
  constructor(graph: RoadGraph, random: () => number = Math.random, parked: Point[] = [], sight: SightLines | null = null) {
    this.graph = graph;
    this.random = random;
    this.director = new Director(random);
    this.nodes = junctions(graph);
    this.parked = new ParkedGrid(parked);
    this.sight = sight;
  }

  /** Where each unit is now (its report, or where it was put), as of the last step. */
  private where: (u: Unit) => Point = (u) => u.spot.p;

  /** Room for a car to come in at `p`: no parked car or other cop car there. */
  private clearAt(p: Point): boolean {
    return !this.parked.near(p, UNITS.clearOfParked) && !this.list.some((u) => dist(this.where(u), p) < UNITS.clearOfCops || (!(u.role === 'chase' && u.roleTime > UNITS.offSpot) && dist(u.spot.p, p) < UNITS.clearOfCops));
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
    return this.list.filter((u) => u.role === 'chase' || (settingUp(u.role) && !u.done));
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
    if (isChaser(l, kind) && this.lineup.filter((u) => u.place === 'chaser' && isChaser(l, u.kind)).length < l.chasers && (kind !== l.also?.kind || this.inPlace('chaser', kind) < l.also.count)) return 'chaser';
    if (kind === l.rammer && this.inPlace('rammer', kind) < l.rammers) return 'rammer';
    return this.inPlace('other') < l.others ? 'other' : null;
  }

  /** The next chaser's car: the level's other one first, as far as there's room for it. */
  private nextChaser(l: Lineup): CopId {
    return l.also && this.inPlace('chaser', l.also.kind) < l.also.count ? l.also.kind : l.chaser;
  }

  /** Takes up a place in the chase. */
  private enter(u: Unit, place: UnitPlace) {
    u.place = place;
    this.setRole(u, 'chase');
  }

  /** More cars about than `UNITS.crowd`. */
  private crowded = false;

  /** The player hasn't been able to see it for a while, and it's well off: its car can go. */
  private canGo(u: Unit, player: Point): boolean {
    const far = dist(this.where(u), player);
    if (this.crowded && (far > UNITS.goneFrom ? u.hiddenFor >= UNITS.goneSoon : far > UNITS.goneNear && u.hiddenFor >= UNITS.goneAfter)) return true;
    return u.hiddenFor >= UNITS.goneAfter && far > UNITS.goneFrom;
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

  /** A unit in the chase, or on its way out of it, is disabled (flipped over, or slammed into something): out of it where it lies, backup owed for one that was in it. True if it counts. */
  disable(id: number): boolean {
    const u = this.get(id);
    if (!u || (u.role !== 'chase' && u.role !== 'leave' && !settingUp(u.role))) return false;
    // One driving off still counts; nobody's owed for it.
    if (u.role === 'leave') {
      this.setRole(u, 'disabled');
      return true;
    }
    const chaser = u.place === 'chaser' && u.role === 'chase';
    this.setRole(u, 'disabled');
    if (this.level >= WAVE.from) {
      if (chaser) this.down++;
      this.waveIn ??= WAVE.after[Math.min(WAVE.after.length - 1, this.level - WAVE.from)];
      return true;
    }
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
    const u: Unit = { id: this.nextId++, kind, role, place: 'chaser', spot, rough, live: role !== 'idle', part: IDLE_PART, hiddenFor: 0, roleTime: 0, goal: null, lostFor: 0, movedAt: null, still: 0, charge: 0, warn: false, does: null, rolling: false, nearest: Infinity, startSpeed: 0, done: false, brief: false, returns: false, trail: 0, trailBest: Infinity };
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
      const d = hypot2(g.nodes[n][0] - center[0], g.nodes[n][1] - center[1]);
      return d >= near && d <= far && (!clearOf || hypot2(g.nodes[n][0] - clearOf.p[0], g.nodes[n][1] - clearOf.p[1]) >= clearOf.m);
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
    [this.down, this.waveIn] = [0, null];
    this.swapped.clear();
    this.director.clear();
    this.roadIn = 0;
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
    [this.down, this.waveIn] = [0, null];
    this.director.clear();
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
        idle.sort((a, b) => hypot2(b.spot.p[0] - center[0], b.spot.p[1] - center[1]) - hypot2(a.spot.p[0] - center[0], a.spot.p[1] - center[1]));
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

    this.crowded = this.list.filter((u) => u.live && u.role !== 'disabled').length > UNITS.crowd;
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
    // Rammers past the player (or after a while).
    for (const u of [...this.list]) {
      if (u.role !== 'ambush') continue;
      const p = at(u);
      const along = (p[0] - player.p[0]) * Math.cos(player.heading) + (p[1] - player.p[1]) * Math.sin(player.heading);
      // (One still coming at them, close by, goes on with it.)
      if (along >= -10 && (u.roleTime <= AMBUSH.for || (u.kind === WRECKER && along < AMBUSH.still && u.roleTime <= AMBUSH.for * 1.6))) continue;
      // It came to ram: past them, it drives off and another comes later. Only with hardly anyone after the player it turns round and chases (never the truck).
      if (u.kind !== WRECKER && this.few(player)) this.setRole(u, 'chase');
      else this.leave(u, player, false);
    }
    // Roadblock cars: once the player is past them (or after a while) they stay where they are, and go once out of sight. One of them joins in when the player has hardly anyone after them.
    for (const u of [...this.list]) {
      if (u.role !== 'block') continue;
      if (u.done) {
        if (this.canGo(u, player.p)) this.remove(u);
        continue;
      }
      const p = at(u);
      const along = (p[0] - player.p[0]) * Math.cos(player.heading) + (p[1] - player.p[1]) * Math.sin(player.heading);
      // The player nearly there: one waiting behind the weak side comes at them, one by a gap rolls into it.
      const wake = ROADBLOCKS.wake;
      if (u.does && along > 0 && dist(p, player.p) < wake.near + Math.max(0, player.speed) * wake.eta) {
        if (u.does.job === 'shut') u.rolling = true;
        else {
          u.charge = LURK.charge;
          u.brief = true;
          this.enter(u, this.inPlace('other') < lineupAt(this.level).others ? 'other' : (this.openPlace(u.kind) ?? 'other'));
          continue;
        }
      }
      if (along >= -ROADBLOCKS.passed && u.roleTime <= ROADBLOCKS.for) continue;
      const b = this.roadblocks.find((x) => x.units.includes(u.id));
      if (!b?.joined && this.few(player) && this.inPlace('other') < lineupAt(this.level).others) {
        if (b) b.joined = true;
        this.enter(u, 'other');
      } else u.done = true;
    }
    // Cops waiting on a side street: out they come as the player gets near, charging at them; given up on after a while.
    for (const u of [...this.list]) {
      if (u.role !== 'lurk') continue;
      const d = dist(at(u), player.p);
      const go = (eta: number) => d < Math.max(0, player.speed) * eta + LURK.near;
      u.warn = go(LURK.eta + LURK.warn);
      if (go(LURK.eta)) {
        [u.charge, u.warn] = [LURK.charge, false];
        this.setRole(u, 'chase');
      } else if (u.roleTime > LURK.for || d > Math.min(LURK.giveUp, u.nearest + LURK.turnedOff)) {
        u.warn = false;
        this.leave(u, player);
      }
      u.nearest = Math.min(u.nearest, d);
    }
    for (const u of [...this.list]) {
      u.charge = Math.max(0, u.charge - dt);
      if (!u.brief || u.charge > 0 || u.role !== 'chase') continue;
      u.brief = false;
      if (!this.few(player, u)) this.leave(u, player, false);
    }
    // Roadblocks: their pieces go once the player is far off and their cars are gone (or after a while).
    for (const b of [...this.roadblocks]) {
      b.time += dt;
      const manned = b.units.some((id) => this.get(id)?.role === 'block' && !this.get(id)?.done);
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
    this.level = level;
    // One of the others moves up when a chaser's place opens (a rammer's is kept for one coming at the player).
    for (const u of this.lineup) {
      // (A level up can make the old rammers' car the chasers'.)
      if (u.place !== 'other' && !(u.place === 'rammer' && u.kind !== lineup.rammer)) continue;
      const place = this.openPlace(u.kind);
      if (place === 'chaser') u.place = place;
    }

    // One on its way out that sees the player again: some come back in, if there's a place.
    for (const u of this.list) {
      if (u.role !== 'leave' || !u.returns || !isChaser(lineup, u.kind) || u.roleTime < UNITS.returnAfter || !reports.get(u.id)?.seen || dist(at(u), player.p) > UNITS.returnNear) continue;
      const place = this.openPlace(u.kind);
      if (!place) continue;
      this.enter(u, place);
      events.push({ type: 'joined', id: u.id });
    }

    // Cops left far behind, or stuck, drop out; backup is owed for each chaser.
    const wait = UNITS.hurry[level - 1] ?? 1;
    const lost = UNITS.lost[level - 1] ?? UNITS.lost[0];
    for (const u of [...this.list]) {
      if (u.role !== 'chase' || !reports.has(u.id)) continue;
      const p = at(u);
      u.lostFor = u.roleTime > UNITS.lostGrace * wait && !reports.get(u.id)?.seen && dist(p, player.p) > lost ? u.lostFor + dt : 0;
      if (!u.movedAt || dist(p, u.movedAt) > UNITS.stuckMove) [u.movedAt, u.still] = [[p[0], p[1]], 0];
      else u.still = dist(p, player.p) > UNITS.stuckNear ? u.still + dt : 0;
      // Trailing far behind and not getting any closer: swapped for a new one placed nearer.
      const along = (p[0] - player.p[0]) * Math.cos(player.heading) + (p[1] - player.p[1]) * Math.sin(player.heading);
      const d = dist(p, player.p);
      if (along < -UNITS.trailFrom && u.roleTime > UNITS.lostGrace * wait) {
        u.trail += dt;
        if (d < u.trailBest - UNITS.trailGain) [u.trail, u.trailBest] = [0, d];
        else u.trailBest = Math.min(u.trailBest, d);
      } else [u.trail, u.trailBest] = [0, Infinity];
      if (u.lostFor > UNITS.lostFor * wait || u.still > UNITS.stuckFor * wait || u.trail > UNITS.trailFor * wait) {
        if (u.place === 'chaser') this.owed.push((UNITS.backupAfter + this.random() * UNITS.backupJitter) * wait);
        this.drop(u, player);
        events.push({ type: 'lost', id: u.id });
      }
    }

    if (seen) this.relay(level, player, at, dt, events);

    // A new level's car that has arrived sends one of the old kind in its place away, the farthest first.
    const isOld = (u: Unit) => u.role === 'chase' && ((u.place === 'chaser' && !isChaser(lineup, u.kind)) || (u.place === 'rammer' && u.kind !== lineup.rammer));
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
    if (this.waveIn !== null) {
      this.waveIn -= dt;
      // Not one by one meanwhile.
      this.backupIn = Math.max(this.backupIn, dt);
      if (this.waveIn <= 0) {
        for (let n = Math.min(WAVE.size[1], Math.max(WAVE.size[0], this.down)); n > 0; n--) this.owed.push(0);
        [this.down, this.waveIn] = [0, null];
      }
    }
    const due = this.owed.findIndex((t) => t <= 0);
    if (this.backupIn <= 0 || due >= 0) {
      if (due >= 0) this.owed.splice(due, 1);
      else this.backupIn = UNITS.backupEvery[Math.min(UNITS.backupEvery.length, level) - 1];
      if (this.openPlace(this.nextChaser(lineup)) === 'chaser' && this.lineup.length < mostCops(level) + (old.length ? UNITS.swapping : 0)) {
        const joined = this.reinforce(lineup, player, at, seen ? null : lastSeen);
        if (joined) events.push({ type: 'joined', id: joined.id });
        // Nowhere out of sight just now: try again soon.
        else if (due < 0) this.backupIn = Math.min(this.backupIn, UNITS.backupRetry);
        else if (level >= WAVE.from) this.owed.push(WAVE.retry);
      }
    }

    // The plays: who does what, and the ones set up ahead.
    this.roadIn -= dt;
    if (this.roadIn <= 0) {
      this.roadIn = ROAD_EVERY;
      this.road = this.roadAt(player);
      this.look = roadLook(this.graph, player);
      const [sx, sy] = [-Math.sin(player.heading) * BY_WALL, Math.cos(player.heading) * BY_WALL];
      this.walls = [1, -1].map((k) => !!this.sight && !this.sight.clear(player.p, [player.p[0] + sx * k, player.p[1] + sy * k])) as [boolean, boolean];
    }
    const chasers = this.list.filter((u) => u.role === 'chase' && reports.has(u.id));
    this.director.step({ player, level, seen, road: this.road, walls: this.walls, straight: this.look?.straight, junction: this.look?.junction, cops: chasers.filter((u) => u.charge <= 0).map((u) => ({ id: u.id, kind: u.kind, suv: isSuv(u.kind) && u.kind !== lineup.chaser, p: at(u) })) }, dt, {
      set: (play) => this.setUp(play, level, player, events),
      busy: (ids) => ids.some((id) => this.atIt(this.get(id), player)),
      near: (ids) => ids.some((id) => this.arriving(this.get(id), player)),
    });
    for (const u of chasers) u.part = this.director.part(u.id);
  }

  /** How many sides of the player are shut: ahead, behind, and to each side by a cop or a wall (`CHASE.shutNear`). */
  shutIn(player: PlayerSpot, cops: readonly Point[]): number {
    return sidesShut(player, cops, this.walls);
  }

  /** The player's road (its width, and how far left of its middle they are), or null off the roads. */
  private roadAt(player: PlayerSpot): { w: number; left: number; heading: number } | null {
    const on = snap(this.graph, player.p, { heading: player.heading, z: player.z, reach: 15, works: true });
    if (!on) return null;
    const e = this.graph.edges[on.edge];
    const pose = anchorPose(this.graph, on);
    const h = Math.cos(pose.heading - player.heading) >= 0 ? pose.heading : pose.heading + Math.PI;
    return { w: e.w, left: -(player.p[0] - pose.p[0]) * Math.sin(h) + (player.p[1] - pose.p[1]) * Math.cos(h), heading: h };
  }

  /** Is a unit of a play set up out of sight still at it: waiting on its side street, charging, or at a roadblock the player is coming up to. */
  private atIt(u: Unit | undefined, player: PlayerSpot): boolean {
    if (!u || u.done) return false;
    if (u.role === 'lurk' || u.role === 'ambush' || (u.role === 'chase' && u.charge > 0)) return true;
    const b = u.role === 'block' ? this.roadblocks.find((x) => x.units.includes(u.id)) : undefined;
    if (!b) return false;
    // The player has turned off: further away again than they've been.
    const d = dist(b.p, player.p);
    b.nearest = Math.min(b.nearest, d);
    return d < b.nearest + ROADBLOCKS.off;
  }

  /** Has the player hardly anyone after them: `UNITS.few` cops at most within `UNITS.fewNear` m (but for `me`). */
  private few(player: PlayerSpot, me?: Unit): boolean {
    return this.list.filter((u) => u !== me && u.role === 'chase' && dist(this.where(u), player.p) < UNITS.fewNear).length <= UNITS.few;
  }

  /** Is the player nearly at a unit set up ahead of them (`ARRIVING`). */
  private arriving(u: Unit | undefined, player: PlayerSpot): boolean {
    if (!u || !this.atIt(u, player)) return false;
    return dist(this.where(u), player.p) < ARRIVING.near + Math.max(0, player.speed) * ARRIVING.perSpeed;
  }

  /** Sets up one of the director's plays ahead of the player, out of their sight: the units in it, or null with no place (in the lineup, or on the road) for it now. */
  private setUp(play: PlayName, level: number, player: PlayerSpot, events: UnitEvent[]): number[] | null {
    const lineup = lineupAt(level);
    if (play === 'roadblock' || play === 'hammer') {
      if (this.list.some((u) => u.role === 'block' && !u.done)) return null;
      return this.placeRoadblock(level, lineup.chaser, player, events);
    }
    if (play === 'headon') return lineup.rammer ? this.ram(lineup.rammer, player, events) : null;
    if (play === 'rolling') return this.wallAhead(level, player, events);
    if (play !== 'side' && play !== 'pincer') return null;
    const spots = play === 'side' ? [this.lurkSpot(player)] : this.crossSpots(player);
    const units: number[] = [];
    for (const spot of spots ?? []) {
      const place = this.openPlace(lineup.chaser) ?? (play === 'pincer' && units.length ? 'other' : null);
      if (!spot || !place) continue;
      const u = this.add(lineup.chaser, 'lurk', spot);
      u.place = place;
      units.push(u.id);
    }
    return units.length ? units : null;
  }

  /** A rolling block on the road ahead (`WALL_AHEAD`): its cars, from the player's left to their right. */
  private wallAhead(level: number, player: PlayerSpot, events: UnitEvent[]): number[] | null {
    const W = WALL_AHEAD;
    if (player.speed < W.over) return null;
    const kind = this.nextChaser(lineupAt(level));
    for (const m of W.ahead) {
      const s = spawnAhead(this.graph, player, m, false);
      if (!s || s.w < W.narrow || Math.cos(s.heading - player.heading) > -0.85) continue;
      const [dx, dy] = [s.p[0] - player.p[0], s.p[1] - player.p[1]];
      const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
      const along = dx * fx + dy * fy;
      if (along < m * 0.8 || Math.abs(-dx * fy + dy * fx) > along * AMBUSH.straight) continue;
      const way = s.heading + Math.PI;
      const n = level >= 5 && s.w >= W.wide ? 3 : W.count;
      const lanes = n === 3 ? [W.side3, 0, -W.side3] : [W.side, -W.side];
      const spots = lanes.map((x, i): Spot => {
        const back = (n === 3 ? i !== 1 : i > 0) ? W.back : 0;
        return { p: [s.p[0] - Math.sin(way) * x - Math.cos(way) * back, s.p[1] + Math.cos(way) * x - Math.sin(way) * back], heading: way, z: s.z };
      });
      if (!spots.every((x) => this.clearAt(x.p) && this.unseen(player.p, x.p))) continue;
      // Full up: the ones left behind make way.
      const spare = this.chasers.filter((u) => dist(this.where(u), player.p) > W.spare).sort((a, b) => dist(this.where(b), player.p) - dist(this.where(a), player.p));
      while (this.lineup.length + n > mostCops(level) && spare.length) this.drop(spare.shift()!, player);
      if (this.lineup.length + n > mostCops(level)) return null;
      const units = spots.map((x) => {
        const u = this.add(kind, 'chase', x);
        [u.place, u.startSpeed] = [this.inPlace('chaser') <= lineupAt(level).chasers ? 'chaser' : 'other', player.speed * W.pace];
        return u.id;
      });
      events.push({ type: 'joined', id: units[0] });
      return units;
    }
    return null;
  }

  /** The level's rammers come in: on the road ahead facing the player (`ambushSpots`), two together where the level has two and the road has room. With no place open, one of those in the chase makes way: well behind by now, it goes; else it stays as one of the others, while there's room. */
  private ram(kind: CopId, player: PlayerSpot, events: UnitEvent[]): number[] | null {
    const open = lineupAt(this.level).rammers - this.inPlace('rammer', kind);
    const spots = this.ambushSpots(player, Math.max(1, open));
    if (!spots.length) return null;
    if (this.openPlace(kind) !== 'rammer') {
      const back = this.chasers.filter((u) => u.place === 'rammer').sort((a, b) => dist(this.where(b), player.p) - dist(this.where(a), player.p))[0];
      if (!back) return null;
      // (The truck always: there's only ever one of them after the player.)
      if (kind === WRECKER || dist(this.where(back), player.p) > AMBUSH.swap) this.drop(back, player);
      else if (this.inPlace('other') < lineupAt(this.level).others) back.place = 'other';
      else return null;
    }
    const units = spots.map((spot) => {
      const u = this.add(kind, 'ambush', spot);
      [u.place, u.startSpeed] = ['rammer', AMBUSH.speed];
      return u.id;
    });
    // One warning for both.
    events.push({ type: 'ambush', id: units[0] });
    return units;
  }

  /** The nearest idle unit or patrol of the chasers' kind within reach joins, if there's a place for it; else a new one comes in from a junction out of sight. */
  private reinforce(l: Lineup, player: PlayerSpot, at: (u: Unit) => Point, lastSeen: Point | null): Unit | null {
    const idle = this.list.filter((u) => (u.role === 'idle' || u.role === 'patrol') && this.openPlace(u.kind) === 'chaser' && dist(at(u), player.p) < UNITS.joinFrom && (u.live || this.unseen(player.p, u.spot.p))).sort((a, b) => dist(at(a), player.p) - dist(at(b), player.p));
    if (idle.length) {
      this.enter(idle[0], 'chaser');
      return idle[0];
    }
    // Seen: close, where the player can't see it come in (behind, ahead, or a side street).
    // Lost: round where they were last seen (to join the search), never right by the
    // player, who'd be found by a car out of nowhere.
    const hidden = (x: Spot) => this.unseen(player.p, x.p);
    const spot: (Spot & { rolling?: number }) | null = lastSeen
      ? (this.findSpot(lastSeen, UNITS.searchNear, UNITS.searchFar, false, undefined, { p: player.p, m: UNITS.sideNear }, hidden) ?? (this.level >= WAVE.from ? this.findSpot(lastSeen, UNITS.searchFar, UNITS.searchWide, false, undefined, { p: player.p, m: UNITS.sideNear }, hidden) : null))
      : (this.backupSpot(player) ?? this.findSpot(player.p, UNITS.sideNear, UNITS.sideFar, false, player.heading, undefined, hidden));
    if (!spot) return null;
    const u = this.add(this.nextChaser(l), 'chase', spot);
    u.startSpeed = spot.rolling ?? 0;
    return u;
  }

  /** Cops after the player who are in front of them or beside them (`BACKUP.front.near`). */
  private inFront(player: PlayerSpot): number {
    const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
    return this.chasers.filter((u) => {
      const p = this.where(u);
      return dist(p, player.p) < BACKUP.front.near && (p[0] - player.p[0]) * fx + (p[1] - player.p[1]) * fy > -3;
    }).length;
  }

  /** On a side street at a junction down the player's road, out of their sight, already rolling: it's out on the road in front of them about when they get there (`BACKUP.front`). Null with none. */
  private outAhead(player: PlayerSpot): (Spot & { rolling: number }) | null {
    const g = this.graph;
    const F = BACKUP.front;
    const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
    const [near, far] = [Math.max(F.least, player.speed * F.eta[0]), Math.max(F.least * 2, player.speed * F.eta[1])];
    const ahead = this.nodes
      .map((n) => ({ n, along: (g.nodes[n][0] - player.p[0]) * fx + (g.nodes[n][1] - player.p[1]) * fy, left: -(g.nodes[n][0] - player.p[0]) * fy + (g.nodes[n][1] - player.p[1]) * fx }))
      .filter((x) => x.along > near && x.along < far && Math.abs(x.left) < x.along * F.aside)
      .sort((a, b) => a.along - b.along);
    for (const { n, along } of ahead) {
      for (let tries = 0; tries < 6; tries++) {
        const s = spotAt(g, n, false, this.random);
        if (!s || Math.abs(Math.cos(s.heading - player.heading)) > 0.6 || !this.unseen(player.p, s.p) || !this.clearAt(s.p)) continue;
        // There with them: slower the longer they take.
        const eta = along / Math.max(1, player.speed);
        return { ...s, rolling: Math.min(F.roll[1], Math.max(F.roll[0], (F.roll[1] * F.eta[0]) / eta)) };
      }
    }
    return null;
  }

  /** Down the player's road past what's drawn, going their way slower than they are (`RELAY`). Null with nowhere there, or enough of them on the way already. */
  private farAhead(player: PlayerSpot): (Spot & { rolling: number }) | null {
    const R = RELAY;
    if (this.level < R.from || player.speed < R.over || this.toCome(player) >= R.want[Math.min(R.want.length, this.level - R.from + 1) - 1]) return null;
    for (const m of R.far) {
      if (m < player.speed * R.eta) continue;
      const s = spawnAhead(this.graph, player, m);
      if (s && dist(s.p, player.p) > m * 0.8 && this.clearAt(s.p) && this.unseen(player.p, s.p)) return { p: s.p, z: s.z, heading: s.heading + Math.PI, rolling: Math.max(R.least, player.speed - Math.min(player.speed * R.slower, Math.sqrt(R.pull * m))) };
    }
    return null;
  }

  /** Chasers down the road ahead of the player, near or still far off. */
  private toCome(player: PlayerSpot): number {
    const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
    return this.chasers.filter((u) => {
      const p = this.where(u);
      return dist(p, player.p) < RELAY.within && (p[0] - player.p[0]) * fx + (p[1] - player.p[1]) * fy > 8;
    }).length;
  }

  /** The last of a long line behind the player drops out for one in front (`RELAY`). */
  private relay(level: number, player: PlayerSpot, at: (u: Unit) => Point, dt: number, events: UnitEvent[]) {
    const R = RELAY;
    this.relayIn -= dt;
    if (level < R.from || player.speed < R.over || this.relayIn > 0) return;
    const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
    const line = this.chasers.filter((u) => !u.part.move && !u.part.in && u.charge <= 0 && u.roleTime > 2 && (at(u)[0] - player.p[0]) * fx + (at(u)[1] - player.p[1]) * fy < -R.back);
    if (line.length <= R.keep[Math.min(R.keep.length, level - R.from + 1) - 1]) return;
    const s = this.toCome(player) < R.want[Math.min(R.want.length, level - R.from + 1) - 1] ? (this.outAhead(player) ?? this.farAhead(player)) : null;
    this.relayIn = s ? R.every : R.every / 3;
    if (!s) return;
    const last = line.sort((a, b) => dist(at(b), player.p) - dist(at(a), player.p))[0];
    const { place } = last;
    this.drop(last, player);
    const u = this.add(this.nextChaser(lineupAt(level)), 'chase', s);
    [u.place, u.startSpeed] = [place, s.rolling];
    events.push({ type: 'joined', id: u.id });
  }

  /** Where backup comes in while the cops see the player (see `BACKUP`): the way picked by chance first, then the others. */
  private backupSpot(player: PlayerSpot): (Spot & { rolling?: number }) | null {
    const B = BACKUP;
    const share = B.aheadShare[Math.min(B.aheadShare.length, Math.max(1, this.level)) - 1];
    const r = this.random();
    const order: ('ahead' | 'behind' | 'side')[] = r < share ? ['ahead', 'side', 'behind'] : r < share + (1 - share) / 2 ? ['behind', 'side', 'ahead'] : ['side', 'behind', 'ahead'];
    if (this.level >= UNITS.hurryFrom && player.speed > B.open.over && order[0] !== 'behind' && this.random() < B.open.share) order.sort((a, b) => Number(b === 'behind') - Number(a === 'behind'));
    const F = B.front;
    if (this.level >= F.from && player.speed > F.over && this.inFront(player) < F.want[Math.min(F.want.length, this.level) - 1]) {
      const s = this.outAhead(player) ?? this.farAhead(player);
      if (s) return s;
      order.sort((a, b) => Number(a === 'behind') - Number(b === 'behind') || Number(b === 'ahead') - Number(a === 'ahead'));
    }
    const free = (s: Spot) => this.clearAt(s.p);
    // Down in a cut (C5 by SM Aura) the streets above are close by but a long way round.
    const near = (s: Spot) => player.z > -2 || s.z < -2;
    const hot = this.level >= B.hotFrom;
    for (const way of order) {
      if (way === 'behind') {
        // Behind the player, out of sight too (they may be looking back, or reversing).
        for (const m of B.behind) {
          const s = spawnBehind(this.graph, player, m);
          // The cut is open from end to end, no building to come out from: there far enough behind a player driving away will do.
          const away = player.z < -2 && s !== null && s.z < -2 && player.speed > 8 && dist(s.p, player.p) > 100;
          // At the top levels too, behind a player driving off at speed: the camera looks ahead, and they come up in the mirrors of their own accord.
          const fast = this.level >= UNITS.hurryFrom && player.speed > B.open.over && !player.looksBack && s !== null && dist(s.p, player.p) > B.open.from;
          if (s && free(s) && (away || fast || this.unseen(player.p, s.p))) return hot ? { ...s, rolling: fast ? Math.min(B.open.top, player.speed * B.open.pace) : Math.min(B.roll[1], Math.max(B.roll[0], player.speed)) } : s;
        }
      } else if (way === 'ahead') {
        for (const m of B.ahead) {
          const s = spawnAhead(this.graph, player, m);
          // From level `hotFrom` on going the player's way already, to get in front of them with.
          if (s && free(s) && this.unseen(player.p, s.p)) return !hot ? s : { p: s.p, z: s.z, heading: s.heading + Math.PI, rolling: this.level >= UNITS.hurryFrom ? Math.min(B.pace[1], Math.max(0, player.speed) * B.pace[0]) : Math.min(B.lead[1], Math.max(0, player.speed) * B.lead[0]) };
        }
      } else {
        const s = this.findSpot(player.p, B.side[0], B.side[1], false, hot ? player.heading : undefined, undefined, (x) => near(x) && this.unseen(player.p, x.p));
        if (s && !hot) return s;
        // Coming out toward where the player will be.
        const go = player.speed * B.meet;
        const to = [player.p[0] + Math.cos(player.heading) * go, player.p[1] + Math.sin(player.heading) * go];
        if (s) return { ...s, heading: Math.cos(Math.atan2(to[1] - s.p[1], to[0] - s.p[0]) - s.heading) < 0 ? s.heading + Math.PI : s.heading, rolling: B.roll[0] };
      }
    }
    return null;
  }

  /** Where rammers come in (`AMBUSH`): on the player's road ahead, facing them (on their own carriageway, never the far side of a divided road). Two of them the first place with room for the second behind it; else one, or none where the road bends off. */
  private ambushSpots(player: PlayerSpot, count: number): Spot[] {
    const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
    const at = (m: number, far: boolean) => {
      const s = spawnAhead(this.graph, player, m);
      if (!s || !this.clearAt(s.p) || (!far && !this.unseen(player.p, s.p))) return null;
      const [dx, dy] = [s.p[0] - player.p[0], s.p[1] - player.p[1]];
      const along = dx * fx + dy * fy;
      return along > m * 0.8 && Math.cos(s.heading - player.heading) < -0.8 && Math.abs(-dx * fy + dy * fx) < along * AMBUSH.straight ? s : null;
    };
    const found: Spot[] = [];
    for (const far of [false, true]) {
      for (const m of far ? AMBUSH.far : AMBUSH.ahead) {
        const s = at(m, far);
        if (!s) continue;
        if (count < 2) return [s];
        const first = found.find((f) => {
          const back = dist(s.p, player.p) - dist(f.p, player.p);
          return back >= AMBUSH.behind[0] && back <= AMBUSH.behind[1];
        });
        if (first) return [first, s];
        found.push(s);
      }
    }
    return found.slice(0, 1);
  }

  /** A roadblock down the road ahead, at the first distance with a spot out of sight and clear of parked cars and other cops (one at a time, on top of the lineup): its cars, or null when there's none. */
  private placeRoadblock(level: number, chaser: CopId, player: PlayerSpot, events: UnitEvent[]): number[] | null {
    // The first place it's a wall of cars; with none, the one with the fewest barricades.
    let best: { site: RoadblockSite; layout: RoadblockLayout; bars: number } | null = null;
    for (const m of ROADBLOCKS.ahead) {
      const site = roadblockSite(this.graph, player, m);
      if (!site || !this.unseen(player.p, site.p)) continue;
      const layout = roadblockLayout(site, this.random, level, chaser, undefined, (p) => this.clearAt(p));
      if (!layout.cars.every((c) => this.clearAt(c.spot.p))) continue;
      const bars = layout.pieces.filter((x) => x.kind === 'barricade').length - layout.cars.length;
      if (!best || bars < best.bars) best = { site, layout, bars };
      if (bars <= 0) break;
    }
    if (best) {
      const { site, layout } = best;
      const { cars } = layout;
      // Down in the cut the pieces stand on its road.
      const pieces = Math.abs(site.z) > 0.05 ? layout.pieces.map((p) => ({ ...p, y: ROAD_TOP + site.z })) : layout.pieces;
      const cover = level > 2 && this.random() < ROADBLOCKS.cover ? this.coverSpot(player, site.p, chaser) : null;
      const units = [...cars, ...(cover ? [cover] : [])].map((c) => {
        const u = this.add(c.kind, 'block', c.spot);
        u.does = c.does ?? null;
        return u.id;
      });
      const b: ChaseRoadblock = { id: this.nextBlock++, p: site.p, heading: site.heading, z: site.z, w: site.w, pieces, units, time: 0, nearest: Infinity };
      this.roadblocks.push(b);
      this.roadblockVersion++;
      events.push({ type: 'roadblock', id: b.id });
      return units;
    }
    return null;
  }

  /** A car across a side street between the player and a roadblock at `block`, so they're herded on into it (out of sight like the rest); null with none. */
  private coverSpot(player: PlayerSpot, block: Point, kind: CopId): BlockCar | null {
    const g = this.graph;
    const R = ROADBLOCKS;
    const far = dist(player.p, block);
    const [fx, fy] = [(block[0] - player.p[0]) / (far || 1), (block[1] - player.p[1]) / (far || 1)];
    for (const n of this.nodes) {
      const [dx, dy] = [g.nodes[n][0] - player.p[0], g.nodes[n][1] - player.p[1]];
      const along = dx * fx + dy * fy;
      if (along < R.coverFrom || along > far - R.coverBefore || Math.abs(-dx * fy + dy * fx) > 12) continue;
      for (const ei of g.out[n]) {
        const e = g.edges[ei];
        if (!street(e) || e.roundabout || e.w > 13 || e.length < 30) continue;
        const pose = anchorPose(g, { edge: ei, s: Math.min(e.length - 5, e.trimStart + 5) });
        // A street off to the side, not the road on.
        if (Math.abs(Math.cos(pose.heading - Math.atan2(fy, fx))) > 0.5 || !this.unseen(player.p, pose.p) || !this.clearAt(pose.p)) continue;
        return { kind, spot: { p: pose.p, heading: pose.heading + Math.PI / 2, z: pose.z } };
      }
    }
    return null;
  }

  /** Where a cop waits to charge out: on a side street coming into a junction ahead of the player, out of their sight. */
  private lurkSpot(player: PlayerSpot): Spot | null {
    const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
    const along = (p: Point) => (p[0] - player.p[0]) * fx + (p[1] - player.p[1]) * fy;
    return this.findSpot(player.p, LURK.at[0], LURK.at[1], false, player.heading, undefined, (x) => along(x.p) > LURK.at[0] * 0.6 && Math.abs(Math.cos(x.heading - player.heading)) < 0.6 && this.unseen(player.p, x.p));
  }

  /** One on each side of the same junction ahead, out of the player's sight, or null. */
  private crossSpots(player: PlayerSpot): Spot[] | null {
    const g = this.graph;
    const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
    const ahead = this.nodes
      .map((n) => ({ n, along: (g.nodes[n][0] - player.p[0]) * fx + (g.nodes[n][1] - player.p[1]) * fy, left: -(g.nodes[n][0] - player.p[0]) * fy + (g.nodes[n][1] - player.p[1]) * fx }))
      .filter((x) => x.along > LURK.at[0] && x.along < LURK.at[1] && Math.abs(x.left) < x.along * 0.25)
      .sort((a, b) => a.along - b.along);
    for (const { n } of ahead) {
      const sides: (Spot | null)[] = [null, null];
      for (let tries = 0; tries < 10 && !(sides[0] && sides[1]); tries++) {
        const s = spotAt(g, n, false, this.random);
        if (!s || Math.abs(Math.cos(s.heading - player.heading)) > 0.5 || !this.unseen(player.p, s.p) || !this.clearAt(s.p)) continue;
        sides[Math.sin(s.heading - player.heading) > 0 ? 0 : 1] = s;
      }
      if (sides[0] && sides[1]) return sides as Spot[];
    }
    return null;
  }

  /** A unit falls back: lights off, away from the player. */
  private leave(u: Unit, player: PlayerSpot, back = true) {
    this.setRole(u, 'leave');
    u.returns = back && u.kind !== WRECKER && this.random() < UNITS.returns;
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
  return hypot2(a[0] - b[0], a[1] - b[1]);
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
      const d = hypot2(q[0] - p[0], q[1] - p[1]);
      if (!best || d < best.d) best = { edge: item.edge, d };
    }
    if (!best) continue;
    const e = graph.edges[best.edge];
    const pose = anchorPose(graph, { edge: best.edge, s: e.length / 2 });
    return { p: pose.p, heading: pose.heading, z: pose.z };
  }
  return null;
}
