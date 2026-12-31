/**
 * The chase's director: what the cops do together. One play at a time; everyone else only
 * follows. Pure (kamote/units.ts steps it once a frame and hands each cop its part; the
 * brain, brain.ts, drives it).
 *
 * **Who stands where** (`handOut`): one right behind the player, one at each side and up to
 * two ahead (by level: `flankers`, `scouts`); that's everyone who comes close between plays.
 * From level 3 one or two more keep further ahead (`van`), whatever play is on.
 * Those beside and ahead keep their job for `stick` s or more (`standing`). The rest hang back
 * in support, in rows of two along the line the player drove (`trail`), and take a closer
 * cop's place when it drops out or is in a play.
 *
 * **The rhythm** (`Phase`), with the level's times (levels.ts):
 * - `follow`: they keep their distance, nobody strikes. Then a play is picked: never the
 *   same twice in a row, and only one the cops there can make (`fits`).
 * - `form`: the play's cops get to their spots. Not there in time: called off, unseen.
 * - `tell`: in place, they tighten up and hold it for a moment: the player's warning. One
 *   that loses its spot (the player braked, or turned off) sends it back to `form`.
 * - `strike`: they go. A hit, a miss, or out of time ends it.
 * - `recover`: after a hit nobody touches the player until they're driving again (over
 *   `DRIVING.speed`, pointing the way they go; `DRIVING.most` s at most), then the level's
 *   breather on top. At the levels with a `boxIn` (3 on) there's none: that soon after the hit
 *   they go for a box (`closeIn`), with no more knocks for `spare` s.
 * - A play set up out of sight (a side street, a head-on ram, a roadblock: `setup`) waits for
 *   the player next to all that: the cops behind go on with their own plays meanwhile, and
 *   only follow once the player is nearly at it.
 * - `surround`: the player (nearly) stopped, or slow at the higher levels (`slow`): the cops close the ring round them, which is
 *   what fills the BUSTED bar; from level 2 one or two push in to keep them there. Never
 *   while the player is getting over a hit.
 *
 * **Next to the plays**, from level 3: a slingshot (`slingshot`: one cop at a time surges past
 * on a straight to get in front), and the cops beside the player shutting the next lane before
 * a junction or round something in the player's way (`choke`).
 *
 * **The plays**: what the player sees first, and the way out of each.
 * - `nudge`: one closes right up behind, then bumps. Pull away, or change lanes.
 * - `pit`: one sits at the rear corner, then leans on it until the tail goes. Steer against
 *   it, or get clear of it.
 * - `curb`: one runs level with the door on the open side, then leans in, toward the near
 *   curb. Brake.
 * - `squeeze`: both doors, one lean each. Brake.
 * - `check`: one gets in front, close, then stops dead (two in the manhunt; from level 3 with no
 *   warning, from 4 with a box after it). Round it.
 * - `box`: ahead, behind and on the near side, or on the other one with a wall there; it closes
 *   and slows the player down, or (`halt`) stops dead with the one behind pushing. The open side
 *   stays open, or is shut after `shuts` s (at once: shut all round). It starts with one ahead
 *   and one behind, the sides joining. Out by the open side before it shuts, or by shoving the
 *   lightest car.
 * - `rolling`: two side by side ahead and one behind, slowing the player down, or stopping.
 *   A side street, or the gap at the edge.
 * - `side`, `pincer`: out of a side street ahead, or from both sides of a junction. Brake.
 * - `headon`: a rammer coming down the road. Change lanes late: it can't correct.
 * - `roadblock`, `hammer`: kamote/roadblocks.ts; in a hammer a line of cops closes in behind.
 */
import type { CopId } from '../../car/cops';
import type { Point } from '../../map/types';
import { hypot2 } from '../../map/hypot';
import { aheadSlot, SLOT, slotPoint, type Fit, type SlotName } from '../pursuit';
import { leanFor } from '../tactics';
import { tacticsAt, type LevelTactics } from './levels';
import { across, assignRing, RING, ringShut } from './ring';
import type { MoveName } from './moves';
import { Trail } from './trail';

export type PlayName = 'nudge' | 'pit' | 'curb' | 'squeeze' | 'check' | 'box' | 'rolling' | 'side' | 'pincer' | 'headon' | 'roadblock' | 'hammer';
export type Phase = 'follow' | 'form' | 'tell' | 'strike' | 'recover' | 'surround';

/** The plays units.ts sets up out of sight. */
const SET_UP: readonly PlayName[] = ['side', 'pincer', 'headon', 'roadblock', 'hammer'];

/** What a cop ahead of the player does there: keeps its distance, eases off in front of them, or stops dead. */
export type Ahead = 'keep' | 'slow' | 'stop';

/** A cop's part in it all, until the director says otherwise. */
export interface Part {
  slot: SlotName;
  /** Following behind: how many are in front of it in the queue. */
  queue: number;
  /** In the play now on (the rest only follow, and keep their distance). */
  in: boolean;
  /** How close in its spot is. */
  fit: Fit;
  /** The move it may make now, or null. */
  move: MoveName | null;
  ahead: Ahead;
  /** Surging past on a straight, to get in front (one cop at a time). */
  sling: boolean;
  /** One of the ring round a stopped player (ring.ts): on its side it leans in, harder (`press`) with something on the far side to press them against, and with the ring shut it stands there like a wall (`hold`). */
  ring?: 'lean' | 'press' | 'hold';
  /** Holding its place in a box or a rolling block: it's at its full weight there, not to be shoved aside. */
  firm?: boolean;
  /** In a rolling block: side by side with the others of it, they don't give way to each other. */
  wall?: boolean;
  /** In the ring, behind another cop on its side. */
  pile?: boolean;
}

export const IDLE_PART: Part = { slot: 'behind', queue: 0, in: false, fit: 'usual', move: null, ahead: 'keep', sling: false };

/** A cop as the director sees it. */
export interface DirectorCop {
  id: number;
  kind: CopId;
  suv: boolean;
  p: Point;
}

export interface DirectorWorld {
  player: { p: Point; heading: number; speed: number; z: number; turned?: boolean };
  level: number;
  /** A cop sees the player. */
  seen: boolean;
  /** The cops driving after the player. */
  cops: DirectorCop[];
  /** The road the player is on: its width, and how far left of its middle they are (m); null off the roads. */
  road: { w: number; left: number; heading?: number } | null;
  /** A building right by the player, on their left and right: as good as a cop on that side. */
  walls?: [boolean, boolean];
  /** How far the road ahead goes on straight, and how far off its next junction is (m). */
  straight?: number;
  junction?: number;
}

/** Sets up a play out of sight: the units in it, or null with no place for it now. `busy`: are any of them still at it; `near`: is the player nearly there. */
export interface SetUps {
  set: (play: PlayName) => number[] | null;
  busy: (ids: readonly number[]) => boolean;
  near?: (ids: readonly number[]) => boolean;
}

/** The player is driving again after a hit: over `speed` (m/s) and within `slip` (rad) of the way they point; taken as so after `most` s. */
export const DRIVING = { speed: 5.5, slip: 0.45, most: 4 };

/** The plays that hold the player without knocking them about: the only ones for a while after a hit (the level's `spare`). */
const BOXING: readonly PlayName[] = ['box', 'rolling', 'check', 'roadblock', 'hammer'];

export const DIRECTOR = {
  /** Once the ring has closed (the level's `slow`): over `going` m/s, and `faster` over what closed it, for `goingFor` s: they're off again. */
  going: 7,
  faster: 2.5,
  goingFor: 0.5,
  /** Only cops this near (m) are picked for a play, and the player has to be going this fast (m/s). */
  near: 70,
  fast: 8,
  /** And only ones going the player's way already, at this share of their speed or more. */
  along: 0.5,
  /** Within this far (m) to the side: on their road, not the next one over. */
  beside: 14,
  /** One getting into place that has dropped this far off (m) is swapped for another that's nearer. */
  swap: 45,
  /** The longest the cops take to get in place (s; several of them: `formMany`), and to strike once they go (s). */
  form: 7,
  formMany: 11,
  /** The cops making a rolling block have this long (s) to get the first of them past the player. */
  passBy: 4,
  /** One alone in front waits this long (s) for the other. */
  alone: 0.9,
  /** A rolling block that comes from ahead: this long to be on (s); on a road going straight for `wallStraight` m, and `wallAgain` s apart. */
  formAhead: 18,
  wallStraight: 75,
  wallAgain: 14,
  /** One already leading in ahead becomes the play with the player this near (m, plus seconds of their speed). */
  wallNear: 25,
  wallSoon: 1.6,
  /** A box that's on gives way to it with the player still going over this (m/s). */
  wallOver: 14,
  strike: 2,
  /** A play set up out of sight lasts at most this long (s); the cops behind start one of their own after this share of the calm meanwhile. */
  set: 28,
  meanwhile: 0.5,
  /** A cop that has just struck is out of the next plays this long (s). */
  rest: 5,
  /** After a play that never came off, the next one is tried this soon (s; `againHot`, where they close in in a hurry); after a miss, this share of the calm. */
  again: 1.5,
  againHot: 0.7,
  /** One further down the player's road than `from` m (once it is, until it's nearer than `to`), within `side` of a straight line there: it drives on ahead of them, slower, until they've come up. */
  leads: { from: 90, to: 55, side: 0.35 },
  /** With the player over `over` m/s nobody gets past them: a place ahead only goes to a cop less than `by` m behind their nose. */
  passing: { over: 30, by: 12 },
  /** The cops ahead of the player are this far along their way again (m): left behind. */
  lost: -10,
  missed: 0.8,
  /** After a hit's breather, this share of the calm. */
  after: 0.45,
  /** No roadblock this soon after a hit (s). */
  roadblockAfter: 10,
  /** A second hit counts as the same play this soon after the first (s: both doors, both sides of a junction). */
  together: 0.5,
  /** A full stop comes once the player is slowed under this (m/s), with the brake lights on this long first (s). */
  haltUnder: 17,
  /** A rolling block is only on once its cops are this close in front (m, plus seconds of the player's speed). */
  wall: [15, 0.35] as [number, number],
  /** This share of rolling blocks end in one, and a play that's stopping goes on this much longer (s). */
  rollingHalt: 0.9,
  haltFor: 4,
  /** Stopped (or nearly) in one for this much longer (s) than it takes otherwise: the ring closes round them. */
  stopped: 0.4,
  haltTell: 0.8,
  /** A box (or a rolling block) waits this long for the rest of it once it's getting in place (s), at the levels that close in in a hurry; then front and back are enough to start with. */
  sidesWait: 0.8,
  /** After a hit or a brake check the cops go for a box, and nothing else, for this long (s), looking every `boxAgain` s for the cops for it. */
  boxFor: 4,
  boxAgain: 0.3,
  /** A slingshot: from `from` m behind to the player's nose, on a road straight for `straight` m (called off under `least`), the player over `over` m/s, for `for` s at most; it's by once `past` m ahead; cut short within `begun` s, the next try comes that soon. */
  sling: { from: 35, straight: 80, least: 25, over: 10, for: 4, past: 12, begun: 1 },
  /** Round a slow player a cop within this far (m) of its spot is there. */
  there: 3,
  /** The cops at the sides pull up to shut the next lane this long (s) before a junction, or while there's something in the player's way (`choke`, for `chokeFor` s). */
  shutLane: 2.2,
  chokeFor: 0.5,
  /** A box (or a rolling block) with this many cops out of place for this long (s) is broken. */
  broken: 1.2,
  /** A cop keeps its middle this far (m) in from the road's edge, and spreads at most `open` m to the player's side; the rear corner needs `flank` m there. One keeps its place until another is `keep` m nearer. A cop that's getting ahead by another street comes from at least `round` m off. */
  edge: 1.3,
  open: 4.5,
  flank: 2.4,
  /** How fast the room to each side follows the player across the road (a second), and how far off their road's way they may point and still count as following it (rad). */
  settle: 1.2,
  weave: 0.6,
  /** A job between plays is kept at least `stick` s, and after that until another cop is `better` m nearer to it; one that has dropped off further than this (m, by job) loses it. For a spot ahead, one that still has to get past the player counts `past` m further. */
  stick: 6,
  better: 20,
  past: 40,
  off: { side: 70, scout: 150 },
  keep: 8,
  round: 60,
  /** The road has to be this wide (m) for the six-car box, and this narrow or less counts a curb as a side of it. */
  wideBox: 10,
  /** A cop on the other side of the player counts this much further (m) from a place ahead on this one: it would have to cross behind them. */
  wrongSide: 10,
};

interface Play {
  name: PlayName;
  /** `joins`: still on its way to a place in a play that went without it. */
  cops: { id: number; slot: SlotName; joins?: boolean }[];
  /** Places still to fill, as cops for them turn up; `shut`, the one that shuts the box, kept open for a moment (the level's `shuts`). */
  wants: SlotName[];
  shut: SlotName | null;
  /** Held (a box, a rolling block) for this long (s), and whether it ends in a full stop; how long it has been stopping (s). */
  hold: number;
  /** One of its cops ahead has been in front of the player. */
  led: boolean;
  /** A rolling block with only one in front so far: for how long (s). */
  alone?: number;
  /** Set up on the road ahead, out of sight (units.ts `WALL_AHEAD`). */
  ahead?: boolean;
  halt: boolean;
  halting: number;
  off: number;
}

/** A cop's place round the player: m ahead of them, m to their left. */
function frame(player: DirectorWorld['player'], p: Point): { along: number; left: number; d: number } {
  const [c, s] = [Math.cos(player.heading), Math.sin(player.heading)];
  const [dx, dy] = [p[0] - player.p[0], p[1] - player.p[1]];
  return { along: dx * c + dy * s, left: -dx * s + dy * c, d: hypot2(dx, dy) };
}

/** Is a cop in its spot for a play (near enough to strike from it)? */
export function inPlace(slot: SlotName, at: { along: number; left: number }, speed: number, wall = false): boolean {
  const { along, left } = at;
  const side = slot.endsWith('left') ? 1 : -1;
  if (slot === 'behind') return along > -14 && along < -3 && Math.abs(left) < 2.4;
  if (slot === 'behind-left' || slot === 'behind-right') return along > -18 && along < -3 && left * side > -0.8 && Math.abs(left) < 6;
  if (slot === 'rear-left' || slot === 'rear-right') return along > -9.5 && along < -1 && left * side > 0.3 && Math.abs(left) < 5;
  if (slot === 'left' || slot === 'right') return along > -4.5 && along < 4 && left * side > 1.2 && Math.abs(left) < 6.5;
  if (wall && aheadSlot(slot)) return along > 3 && along < DIRECTOR.wall[0] + Math.max(0, speed) * DIRECTOR.wall[1] && Math.abs(left) < 5;
  return along > 3 && along < SLOT.tight.ahead + 7 + Math.max(0, speed) * 0.6 && Math.abs(left) < 6;
}

export class Director {
  phase: Phase = 'follow';
  /** The play on (form, tell, strike), the one set up ahead out of sight, and the last one. */
  play: Play | null = null;
  setup: { name: PlayName; ids: number[]; time: number } | null = null;
  last: PlayName | null = null;
  private lastSet: PlayName | null = null;
  private time0 = false;
  /** Seconds in this phase. */
  time = 0;
  readonly parts = new Map<number, Part>();
  /** Something solid right by the player, on their left and right. */
  walls: [boolean, boolean] = [false, false];
  /** The way the player's car points for the ring (rad): backing up it's given turned round (pursuit.ts `travelling`), and every nudge back sent each cop to the opposite side. */
  facing = 0;
  /** How fast it's really getting anywhere that way (m/s, + forward), over the last moment: rocking back and forth in a box is no reason for the cops to change sides. */
  drift = 0;
  /** The line the player has driven, and the road's room to their left and right (m): the cops behind follow the one, spread over the other. */
  readonly trail = new Trail();
  readonly room: [number, number] = [0, 0];
  /** The way the player is going (rad): along their road while they roughly keep to it, so the spots round them don't swing about as they weave. */
  way = 0;
  /** The jobs between plays, by name: who has each, since when (s). */
  private readonly jobs = new Map<string, { id: number; since: number }>();
  /** The ones far down the player's road, and the side each keeps to (`DIRECTOR.leads`). */
  private readonly leading = new Map<number, SlotName>();
  /** The cops in support, in the order they stand behind the player. */
  private order: number[] = [];
  private clock = 0;
  private calm = 0;
  private roadblockIn = 0;
  /** A rolling block on the road ahead the player hasn't come up on yet, since when (the clock, s): the others go on meanwhile. */
  private wall: { ids: number[]; since: number } | null = null;
  /** No rolling block ahead of the player before then (the clock, s). */
  private wallAt = 0;
  private rammerIn = 0;
  private lastHit = -Infinity;
  /** No more knocks until then; and a box and nothing else until then (the clock, s). */
  private spareUntil = -Infinity;
  private boxBy = -Infinity;
  private chokedUntil = -Infinity;
  /** The cop surging past, until when, and when the next one may (the clock, s). */
  private sling: { id: number; until: number } | null = null;
  private slingAt = 0;
  private hitAt: number | null = null;
  private breather: number | null = null;
  private slowFor = 0;
  private goingFor = 0;
  private was: Point | null = null;
  private velocity: Point = [0, 0];
  /** Each cop's last place and how fast it's moving (m/s, smoothed). */
  private readonly tracks = new Map<number, { p: Point; v: Point }>();
  private readonly resting = new Map<number, number>();
  private readonly random: () => number;

  constructor(random: () => number = Math.random) {
    this.random = random;
  }

  /** A new chase. */
  clear() {
    this.enter('follow');
    this.play = this.setup = null;
    this.last = this.lastSet = null;
    this.jobs.clear();
    this.leading.clear();
    this.time0 = false;
    this.parts.clear();
    this.resting.clear();
    this.tracks.clear();
    this.trail.clear();
    this.order = [];
    this.was = this.hitAt = this.breather = null;
    this.lastHit = this.spareUntil = this.boxBy = this.chokedUntil = -Infinity;
    this.sling = null;
    this.slingAt = 6;
    this.slowFor = this.goingFor = this.clock = 0;
    this.calm = tacticsAt(1).calm * 0.6;
    this.roadblockIn = 5;
    this.wallAt = 8;
    this.wall = null;
    this.rammerIn = 12;
  }

  /** A cop's move is over, and whether it hit (a push into a stopped player isn't a hit). */
  end(id: number, hit: boolean) {
    this.resting.set(id, this.clock + DIRECTOR.rest);
    if (!hit) return;
    this.lastHit = this.clock;
    this.hitAt ??= this.clock;
  }

  /** Is the player still getting over a hit (nobody may touch them)? */
  get sparing(): boolean {
    return this.phase === 'recover' || this.breather !== null || this.clock < this.spareUntil;
  }

  /** There's traffic (or a wreck) in the player's way: the cops beside them shut the lane round it. */
  choke() {
    this.chokedUntil = this.clock + DIRECTOR.chokeFor;
  }

  part(id: number): Part {
    return this.parts.get(id) ?? IDLE_PART;
  }

  private enter(phase: Phase) {
    this.phase = phase;
    this.time = 0;
  }

  /** Back to following, the next play `calm` s off. */
  private rest(calm: number) {
    this.play = null;
    this.hitAt = null;
    this.calm = calm * (0.75 + 0.5 * this.random());
    this.enter('follow');
  }

  /** Straight into a box, with the cops that are there. */
  private closeIn() {
    this.play = null;
    this.hitAt = this.breather = null;
    this.calm = 0;
    this.boxBy = this.clock + DIRECTOR.boxFor;
    this.enter('follow');
  }

  step(w: DirectorWorld, dt: number, setUps: SetUps) {
    const D = DIRECTOR;
    const L = tacticsAt(w.level);
    const { player } = w;
    this.clock += dt;
    this.time += dt;
    if (this.was && dt > 0) {
      const k = Math.min(1, dt * 10);
      this.velocity = [this.velocity[0] + ((player.p[0] - this.was[0]) / dt - this.velocity[0]) * k, this.velocity[1] + ((player.p[1] - this.was[1]) / dt - this.velocity[1]) * k];
    }
    this.was = [player.p[0], player.p[1]];
    this.trail.push(player.p);
    const half = w.road ? w.road.w / 2 - D.edge : D.open;
    // Smoothed: a player drifting over a lane doesn't move everyone about.
    const ease = this.time0 ? Math.min(1, dt * D.settle) : 1;
    this.time0 = true;
    this.room[0] += (Math.min(D.open, Math.max(0, half - (w.road?.left ?? 0))) - this.room[0]) * ease;
    this.room[1] += (Math.min(D.open, Math.max(0, half + (w.road?.left ?? 0))) - this.room[1]) * ease;
    const h = w.road?.heading;
    this.way = h !== undefined && Math.cos(h - player.heading) > Math.cos(D.weave) ? h : player.heading;
    this.walls = w.walls ?? [false, false];
    this.facing = player.heading + (player.turned ? Math.PI : 0);
    this.drift += ((player.turned ? -player.speed : player.speed) - this.drift) * Math.min(1, dt / RING.sure);
    this.track(w.cops, dt);
    const speed = Math.abs(player.speed);
    this.slowFor = speed < L.slow[0] ? this.slowFor + dt : 0;
    this.goingFor = speed > (L.off?.[0] ?? Math.max(D.going, L.slow[0] + D.faster)) ? this.goingFor + dt : 0;
    // The next roadblock's wait only runs while none is up.
    if (L.roadblocks && this.setup?.name !== 'roadblock' && this.setup?.name !== 'hammer') this.roadblockIn -= dt;
    if (L.rammer && this.setup?.name !== 'headon') this.rammerIn -= dt;
    // The one set up ahead: over once its cops have come and gone.
    if (this.setup) {
      this.setup.time += dt;
      if (!setUps.busy(this.setup.ids) || this.setup.time > D.set) this.setup = null;
    }
    const arriving = this.setup !== null && (setUps.near?.(this.setup.ids) ?? false);

    // A hit: over with the play (a moment later, for the other half of a pair), and the breather, or at the higher levels a moment and the box.
    if (this.hitAt !== null && this.clock - this.hitAt >= D.together) {
      this.hitAt = null;
      this.breather = null;
      if (this.play) this.last = this.play.name;
      this.play = null;
      if (L.boxIn !== undefined) this.spareUntil = this.lastHit + L.spare;
      this.enter('recover');
    }
    if (this.phase === 'recover') {
      if (L.boxIn !== undefined) {
        if (this.clock - this.lastHit >= L.boxIn) this.closeIn();
      } else if (this.breather === null && (this.driving(speed, player.heading) || this.time > DRIVING.most)) this.breather = L.breather;
      else if (this.breather !== null) this.breather -= dt;
      if (this.breather !== null && this.breather <= 0) {
        this.breather = null;
        this.rest(L.calm * D.after);
      }
    } else if (this.phase === 'surround') {
      if (this.goingFor > (L.off?.[1] ?? D.goingFor)) {
        // At the top levels they go straight for the next box.
        if (L.off) this.closeIn();
        else this.rest(L.calm * 0.5);
      }
    } else if (w.seen && this.slowFor > L.slow[1] + (this.play && this.held(this.play) && this.phase === 'strike' ? (w.level >= RING.from ? D.stopped : Infinity) : 0)) {
      this.play = null;
      this.enter('surround');
    }

    this.ahead(w, L, setUps);
    if (this.phase === 'follow') {
      this.calm -= dt;
      if (this.calm <= 0 && w.seen && speed > D.fast && !arriving) this.pick(w, L, setUps);
    } else if (this.play && arriving && this.phase === 'form') this.rest(D.again);
    else if (this.play) this.run(w, L, dt);
    this.handOut(w, L);
  }

  private track(cops: readonly DirectorCop[], dt: number) {
    const here = new Set(cops.map((c) => c.id));
    for (const id of this.tracks.keys()) if (!here.has(id)) this.tracks.delete(id);
    if (dt <= 0) return;
    const k = Math.min(1, dt * 6);
    for (const c of cops) {
      const t = this.tracks.get(c.id);
      if (!t) {
        this.tracks.set(c.id, { p: [c.p[0], c.p[1]], v: [0, 0] });
        continue;
      }
      for (const i of [0, 1] as const) {
        t.v[i] += ((c.p[i] - t.p[i]) / dt - t.v[i]) * k;
        t.p[i] = c.p[i];
      }
    }
  }

  /** The player has the car back: moving, the way it points. */
  private driving(speed: number, heading: number): boolean {
    const [vx, vy] = this.velocity;
    const v = hypot2(vx, vy);
    if (speed < DRIVING.speed || v < DRIVING.speed) return false;
    return Math.abs(vx * Math.cos(heading) + vy * Math.sin(heading)) / v > Math.cos(DRIVING.slip);
  }

  /** A play that's held for a while, not one hit. */
  private held(p: Play): boolean {
    return p.name === 'box' || p.name === 'rolling';
  }

  /** The next play: the level 5 rammer or a roadblock when one is due, else by the level's odds, never the last one again, the first the cops there can make. */
  private pick(w: DirectorWorld, L: LevelTactics, setUps: SetUps) {
    const D = DIRECTOR;
    // Closing in after a hit or a brake check: a box, or nothing.
    if (this.clock < this.boxBy) {
      if (L.box && this.start('box', w, L)) return;
      this.calm = D.boxAgain;
      return;
    }
    if (!this.setup && L.rammer && this.rammerIn <= 0) {
      const ids = setUps.set('headon');
      if (ids) {
        this.rammerIn = L.rammer * (0.9 + 0.2 * this.random());
        this.setOut('headon', ids, L);
        return;
      }
      // No road for it just here.
      this.rammerIn = 2;
    }
    if (!this.setup && L.roadblocks && this.roadblockIn <= 0 && this.clock - this.lastHit > D.roadblockAfter) {
      const name: PlayName = this.random() < L.hammer ? 'hammer' : 'roadblock';
      const ids = setUps.set(name);
      if (ids) {
        this.roadblockIn = L.roadblocks * (0.8 + 0.4 * this.random());
        this.setOut(name, ids, L);
        return;
      }
      // No place for one just here.
      this.roadblockIn = 2;
    }
    const names = (Object.keys(L.plays) as PlayName[]).filter((n) => ((n !== this.last && n !== this.lastSet) || Object.keys(L.plays).length === 1) && !(this.setup && SET_UP.includes(n)) && !(this.clock < this.spareUntil && !BOXING.includes(n)));
    while (names.length) {
      let r = this.random() * names.reduce((n, x) => n + L.plays[x]!, 0);
      let i = 0;
      while (i < names.length - 1 && (r -= L.plays[names[i]]!) > 0) i++;
      const name = names.splice(i, 1)[0];
      if (SET_UP.includes(name)) {
        const ids = setUps.set(name);
        if (ids) return this.setOut(name, ids, L);
        continue;
      }
      if (this.start(name, w, L) || (name === 'rolling' && L.walls === undefined && this.startAhead(w, L, setUps))) return;
    }
    // Nothing they can do from where they are: soon again.
    this.calm = L.boxIn === undefined ? D.again : D.againHot;
  }

  /** Starts a play with the cops there, if there are enough for it. */
  private start(name: PlayName, w: DirectorWorld, L: LevelTactics): boolean {
    const slots = this.slots(name, w, L);
    if (!slots) return false;
    const shut = name === 'box' && L.shuts !== undefined ? this.openSide(slots) : null;
    let cops = this.cast(slots, w);
    let wants: SlotName[] = shut ? [shut] : [];
    // A box can start with two, or a brake check with one, the rest joining as they get there.
    const few = name === 'box' ? slots.slice(0, 2) : name === 'check' ? (['ahead'] as SlotName[]) : name === 'rolling' && L.boxIn !== undefined ? slots.filter(aheadSlot).slice(0, 2) : null;
    if (!cops && few && few.length < slots.length) {
      cops = this.cast(few, w);
      if (name !== 'check') wants = [...slots.filter((s) => !few.includes(s)), ...wants];
    }
    if (!cops) return false;
    const hold = L.hold[0] + this.random() * (L.hold[1] - L.hold[0]);
    this.play = { name, cops, wants, shut, hold, halt: this.random() < (name === 'rolling' ? DIRECTOR.rollingHalt : L.halt), halting: 0, off: 0, led: false };
    this.enter('form');
    return true;
  }

  /** A rolling block with none of the cops here to make it: a new one on the road ahead, that the player comes up on. */
  private startAhead(w: DirectorWorld, L: LevelTactics, setUps: SetUps): boolean {
    const D = DIRECTOR;
    if (L.boxIn === undefined || this.clock < this.wallAt || (w.straight ?? 0) < D.wallStraight) return false;
    const ids = setUps.set('rolling');
    this.wallAt = this.clock + (ids ? D.wallAgain : 1);
    if (!ids) return false;
    this.startWall(ids, L);
    return true;
  }

  /** The rolling block these cops are leading in is the play now. */
  private startWall(ids: number[], L: LevelTactics) {
    const D = DIRECTOR;
    const slots: SlotName[] = ids.length > 2 ? ['ahead-left', 'ahead', 'ahead-right'] : ['ahead-left', 'ahead-right'];
    this.play = { name: 'rolling', cops: ids.map((id, i) => ({ id, slot: slots[i] })), wants: ['behind'], shut: null, hold: L.hold[0] + this.random() * (L.hold[1] - L.hold[0]), halt: this.random() < D.rollingHalt, halting: 0, off: 0, led: false, ahead: true };
    this.enter('form');
  }

  /** The top levels keep putting rolling blocks on the road ahead while the cops there are at their own plays; the player nearly on it, it's the play. */
  private ahead(w: DirectorWorld, L: LevelTactics, setUps: SetUps) {
    const D = DIRECTOR;
    if (L.walls === undefined) return void (this.wall = null);
    if (this.wall) {
      const cops = this.wall.ids.map((id) => w.cops.find((c) => c.id === id));
      const old = this.clock - this.wall.since;
      if (cops.some((c) => !c)) {
        if (old > 0.5) this.wall = null;
        return;
      }
      const along = cops.map((c) => frame(w.player, c!.p));
      // Turned off, or too long: they're after the player like the rest.
      if (old > D.formAhead || along.some((f) => f.along < f.d * 0.6)) return void (this.wall = null);
      const busy = this.phase === 'surround' || this.phase === 'recover' || (this.play !== null && this.held(this.play) && this.phase !== 'form' && w.player.speed < D.wallOver);
      if (busy || Math.min(...along.map((f) => f.d)) > D.wallNear + Math.max(0, w.player.speed) * D.wallSoon) return;
      const { ids } = this.wall;
      this.wall = null;
      this.startWall(ids, L);
      return;
    }
    if (this.clock < this.wallAt || !w.seen || this.phase === 'surround' || this.play?.name === 'rolling' || this.setup?.name === 'roadblock' || this.setup?.name === 'hammer' || (w.straight ?? 0) < D.wallStraight) return;
    const ids = setUps.set('rolling');
    this.wallAt = this.clock + (ids ? L.walls : 0.7);
    if (ids) this.wall = { ids, since: this.clock };
  }

  /** The side of the player a box of these spots leaves open, or null. */
  private openSide(slots: readonly SlotName[]): SlotName | null {
    if (slots.includes('left') === slots.includes('right')) return null;
    return slots.includes('left') ? 'right' : 'left';
  }

  /** Cops for the places a play went without, and the one that shuts the box once it's time. */
  private fill(play: Play, w: DirectorWorld, L: LevelTactics) {
    const walls = w.walls ?? [false, false];
    for (const slot of [...play.wants]) {
      if (slot === play.shut && L.shuts && !(this.phase === 'strike' && this.time >= L.shuts)) continue;
      // A wall does it.
      if ((slot === 'left' && walls[0]) || (slot === 'right' && walls[1])) continue;
      const got = this.cast([slot], w, play.cops);
      if (!got) continue;
      play.cops.push({ ...got[0], joins: true });
      play.wants.splice(play.wants.indexOf(slot), 1);
    }
  }

  /** A play set up ahead: the rest go on with their own soon. */
  private setOut(name: PlayName, ids: number[], L: LevelTactics) {
    this.setup = { name, ids, time: 0 };
    this.lastSet = name;
    this.calm = L.calm * DIRECTOR.meanwhile;
  }

  /** The spots a play needs, or null where it can't be played. */
  private slots(name: PlayName, w: DirectorWorld, L: LevelTactics): SlotName[] | null {
    // The side with more road on it (the player nearer the other curb).
    const open = (w.road?.left ?? 0) > 0 ? 'right' : 'left';
    const side = this.random() < 0.5 ? 'left' : 'right';
    const wide = w.road?.w ?? 0;
    if (name === 'nudge') return ['behind'];
    if (name === 'pit') return [`rear-${side}`];
    if (name === 'curb') return [open];
    if (name === 'squeeze') return ['left', 'right'];
    if (name === 'check') return L.check.cops > 1 && wide >= 7 ? ['ahead-left', 'ahead-right'] : ['ahead'];
    if (name === 'rolling') return L.box >= 6 && wide >= DIRECTOR.wideBox && this.ready(w).length >= 4 ? ['ahead-left', 'ahead-right', 'ahead', 'behind'] : ['ahead-left', 'ahead-right', 'behind'];
    const near = this.ready(w).length;
    if (L.box >= 6 && wide >= DIRECTOR.wideBox && near >= 6) return ['ahead-left', 'ahead-right', 'left', 'right', 'behind-left', 'behind-right'];
    // By a wall, that's one side of it: the third cop pins them against it.
    const walls = w.walls ?? [false, false];
    if (walls[0] !== walls[1]) return ['ahead', 'behind', walls[0] ? 'right' : 'left'];
    if (L.shuts === 0 && near >= 4) return ['ahead', 'behind', 'left', 'right'];
    // The third one on the near side, leaving the side with more road to get out by.
    return ['ahead', 'behind', open === 'left' ? 'right' : 'left'];
  }

  /** The cops that could be in a play now: near, going the player's way, and not fresh from a strike. */
  private ready(w: DirectorWorld): DirectorCop[] {
    const { player } = w;
    const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
    return w.cops.filter((c) => {
      const v = this.tracks.get(c.id)?.v ?? [0, 0];
      const at = frame(player, c.p);
      return !this.wall?.ids.includes(c.id) && (this.resting.get(c.id) ?? 0) <= this.clock && at.d < DIRECTOR.near && Math.abs(at.left) < DIRECTOR.beside && v[0] * fx + v[1] * fy > player.speed * DIRECTOR.along;
    });
  }

  /** The nearest free cop for each spot, the hardest to reach first; null when there aren't enough near. A spot ahead needs one that's there already or can get there. */
  private cast(slots: SlotName[], w: DirectorWorld, not: readonly { id: number }[] = []): { id: number; slot: SlotName }[] | null {
    const { player } = w;
    const free = this.ready(w).filter((c) => !not.some((o) => o.id === c.id));
    if (free.length < slots.length) return null;
    const out: { id: number; slot: SlotName }[] = [];
    for (const slot of [...slots].sort((a, b) => Number(aheadSlot(b)) - Number(aheadSlot(a)))) {
      const at = slotPoint(slot, player);
      let best: DirectorCop | null = null;
      let bestD = Infinity;
      for (const c of free) {
        if (out.some((o) => o.id === c.id)) continue;
        const f = frame(player, c.p);
        // From behind, a place ahead is a long way round; the SUVs are for leaning in and holding, not for the quick jobs.
        const d = hypot2(c.p[0] - at[0], c.p[1] - at[1]) + (aheadSlot(slot) && f.along < 0 ? 15 : 0) + (c.suv ? (aheadSlot(slot) || slot.startsWith('rear') ? 12 : -8) : 0) + (aheadSlot(slot) && ((slot.endsWith('left') && f.left < -1) || (slot.endsWith('right') && f.left > 1)) ? DIRECTOR.wrongSide : 0);
        if (d < bestD) [best, bestD] = [c, d];
      }
      if (!best || bestD > DIRECTOR.near) return null;
      out.push({ id: best.id, slot });
    }
    return out;
  }

  /** The play on, this step. */
  private run(w: DirectorWorld, L: LevelTactics, dt: number) {
    const D = DIRECTOR;
    // It has landed: the breather comes next (`step`).
    if (this.hitAt !== null) return;
    const play = this.play!;
    const over = (calm: number) => {
      this.last = play.name;
      this.rest(calm);
    };
    if (this.phase === 'form') this.swap(play, w);
    if (play.wants.length) this.fill(play, w, L);
    const cops = play.cops.map((c) => w.cops.find((x) => x.id === c.id));
    // Just put on the road ahead: not reported yet.
    if (play.ahead && this.phase === 'form' && this.time < 0.5 && cops.some((c) => !c)) return;
    // Out of sight, or one of them gone: called off.
    if (!w.seen || cops.some((c) => !c)) return over(D.again);
    // In a box of four or more, one can be late (two of six): it closes in without them. Ones that joined it on the way count once they're there.
    const missing = play.cops.filter((c, i) => !inPlace(c.slot, frame(w.player, cops[i]!.p), w.player.speed, play.name === 'rolling' && L.boxIn !== undefined));
    const placed = (at: (s: SlotName) => boolean) => play.cops.some((c) => at(c.slot) && !missing.includes(c));
    for (const c of play.cops) if (c.joins && !missing.includes(c)) c.joins = false;
    // One in front and one behind: the box (or the rolling block) is on, the others close in as they get there.
    if (this.phase === 'form' && this.held(play) && L.boxIn !== undefined && this.time > D.sidesWait && (play.name === 'rolling' ? play.cops.filter((c) => aheadSlot(c.slot) && !missing.includes(c)).length > 1 : placed(aheadSlot) && placed((s) => s.startsWith('behind')))) for (const c of missing) c.joins = true;
    // One in front of them is enough: it doesn't wait there for the other, that joins it.
    if (this.phase === 'form' && play.name === 'rolling' && L.boxIn !== undefined) {
      play.alone = placed(aheadSlot) ? (play.alone ?? 0) + dt : 0;
      if (play.alone > D.alone) for (const c of missing) c.joins = true;
    }
    const set = play.cops.filter((c) => !c.joins).length;
    // A rolling block holds for as long as one of them is still in the way.
    const inWay = play.name === 'rolling' && L.boxIn !== undefined && this.phase === 'strike' && placed(aheadSlot);
    const out = inWay ? 0 : Math.max(0, missing.filter((c) => !c.joins).length - (play.name === 'box' ? Math.floor(set / 3 - 0.3) : 0));
    if (this.phase === 'form') {
      const front = play.cops.flatMap((c, i) => (aheadSlot(c.slot) ? [frame(w.player, cops[i]!.p).along] : []));
      play.led ||= front.some((a) => a > 0);
      if (out === 0) this.enter('tell');
      // The player turned off and left the ones in front behind: another play, not a race back round.
      else if (play.led && front.every((a) => a < DIRECTOR.lost)) over(D.again);
      // Not past them by now (a narrow street, a bend): something else.
      else if (play.name === 'rolling' && !play.ahead && L.boxIn !== undefined && !play.led && this.time > D.passBy) over(D.again);
      else if (this.time > (play.ahead ? D.formAhead : play.cops.length > 1 ? D.formMany : D.form)) over(D.again);
    } else if (this.phase === 'tell') {
      // Lost their spots: a way out taken.
      play.off = out > 0 ? play.off + dt : 0;
      if (play.off > 0.5) {
        play.off = 0;
        this.enter('form');
        this.time = (play.cops.length > 1 ? D.formMany : D.form) * 0.5;
      } else if (this.time >= (play.name === 'check' ? L.check.warn : L.tell * (play.name === 'box' ? 2 : 1))) this.enter('strike');
    } else if (this.held(play)) {
      if (play.halt && Math.abs(w.player.speed) < (L.stopUnder ?? D.haltUnder)) play.halting += dt;
      // A car or more shoved out of it: they've broken out.
      play.off = out > 0 ? play.off + dt : 0;
      if (play.off > D.broken) over(L.calm * D.missed);
      else if (this.time > play.hold + (play.halting > 0 ? D.haltFor : 0)) {
        // Held long enough: they let go, and it counts as a hit for the breather.
        this.letGo(play, L);
      }
    } else if (this.time > (play.name === 'check' ? 2.5 : D.strike + (play.name === 'curb' || play.name === 'squeeze' ? leanFor(w.level) : 0))) {
      if (play.name !== 'check') return over(L.calm * D.missed);
      this.letGo(play, L);
    }
  }

  /** A box or a brake check that did its work: a breather as after a hit; higher up a box after the brake check, or a short calm. */
  private letGo(play: Play, L: LevelTactics) {
    this.last = play.name;
    if (play.name === 'check' && L.check.box) return this.closeIn();
    if (L.boxIn !== undefined) return this.rest(L.calm * (play.name === 'rolling' ? 0.2 : DIRECTOR.after));
    this.play = null;
    this.enter('recover');
  }

  /** One that has dropped back (or gone) on its way into place: another one takes its spot. */
  private swap(play: Play, w: DirectorWorld) {
    const spare = this.ready(w).filter((c) => !play.cops.some((o) => o.id === c.id));
    for (const c of play.cops) {
      const cop = w.cops.find((x) => x.id === c.id);
      const at = slotPoint(c.slot, w.player);
      const far = (p: Point) => hypot2(p[0] - at[0], p[1] - at[1]);
      if (cop && far(cop.p) < DIRECTOR.swap) continue;
      if (play.ahead && cop) continue;
      spare.sort((a, b) => far(a.p) - far(b.p));
      if (!spare.length || (cop && far(spare[0].p) > far(cop.p) - 10)) continue;
      c.id = spare.shift()!.id;
    }
  }

  /** Every cop's part, from the phase and the play. */
  private handOut(w: DirectorWorld, L: LevelTactics) {
    const { player } = w;
    const before = new Map(this.parts);
    this.parts.clear();
    const set = (id: number, part: Partial<Part>) => this.parts.set(id, { ...IDLE_PART, ...part });
    const rest = new Map(w.cops.map((c) => [c.id, c]));
    if (this.phase === 'surround' || (this.phase === 'recover' && this.slowFor > 0)) {
      this.surround(w, L, before, set);
      return;
    }
    this.wall?.ids.forEach((id, i, all) => {
      if (rest.delete(id)) set(id, { slot: (all.length > 2 ? (['ahead-left', 'ahead', 'ahead-right'] as const) : (['ahead-left', 'ahead-right'] as const))[i], in: true, wall: true, fit: all.length > 2 ? 'wall3' : 'wall' });
    });
    this.slingshot(w, L);
    const slung = this.sling?.id;
    const play = this.play;
    if (play) {
      const going = this.phase === 'strike';
      // With no warning it comes in close straight away.
      const sudden = play.name === 'check' && !L.check.warn;
      for (const c of play.cops) {
        if (!rest.delete(c.id)) continue;
        set(c.id, { slot: c.slot, in: true, sling: c.id === slung && aheadSlot(c.slot), fit: this.fitOf(play, sudden), move: going ? this.moveOf(play, c, w, L) : null, ahead: this.aheadOf(play, going, L), firm: going && this.held(play), wall: play.name === 'rolling' && aheadSlot(c.slot) });
      }
    } else if (this.setup?.name === 'hammer') {
      // A line across the road behind, closing in while the player runs out of road.
      const near = [...rest.values()].sort((a, b) => frame(player, a.p).d - frame(player, b.p).d).slice(0, (w.road?.w ?? 0) >= 12 ? 3 : 2);
      (['behind-left', 'behind-right', 'behind'] as const).forEach((slot, i) => {
        if (!near[i]) return;
        rest.delete(near[i].id);
        set(near[i].id, { slot, in: true });
      });
    }
    this.standing(rest, w, L, set);
    this.support([...rest.values()], w, set);
  }

  /**
   * Round the player between plays: a cop at each side (where the road has the room, and not
   * beside a play's cops) and a couple ahead. Each keeps its job for a while: handed round
   * every half second, nobody ever got to where they were sent. Takes them out of `rest`.
   */
  private standing(rest: Map<number, DirectorCop>, w: DirectorWorld, L: LevelTactics, set: (id: number, part: Partial<Part>) => void) {
    const D = DIRECTOR;
    const player = { ...w.player, heading: this.way };
    // Way down the road already: on ahead of the player until they've come up.
    for (const c of [...rest.values()]) {
      const f = frame(player, c.p);
      if (f.along < (this.leading.has(c.id) ? D.leads.to : D.leads.from) || Math.abs(f.left) > f.along * D.leads.side) {
        this.leading.delete(c.id);
        continue;
      }
      const side = this.leading.get(c.id) ?? ([...this.leading.values()].filter((s) => s === 'ahead-left').length * 2 > this.leading.size ? 'ahead-right' : 'ahead-left');
      this.leading.set(c.id, side);
      set(c.id, { slot: side, fit: 'lead' });
      rest.delete(c.id);
    }
    const busy = this.play ? this.play.cops.map((c) => c.slot) : [];
    // The one nearest behind stays the lead.
    const lead = busy.some((s) => s.startsWith('behind')) ? undefined : this.order.find((id) => rest.has(id));
    const wanted: { name: string; part: Partial<Part>; ahead: boolean }[] = [];
    // A junction or traffic coming up: the ones beside the player pull up level with their nose, the next lane shut.
    const shutting = this.clock < this.chokedUntil || (w.junction ?? Infinity) < Math.abs(player.speed) * D.shutLane;
    // With a play of several cops on, the others leave them the room.
    if (busy.length <= 1) {
      const sides = ([0, 1] as const).filter((i) => this.room[i] >= (this.jobs.has(`side${i}`) ? D.flank * 0.5 : D.flank) && !busy.includes(i ? 'rear-right' : 'rear-left') && !busy.includes(i ? 'right' : 'left'));
      sides.sort((a, b) => Number(this.jobs.has(`side${b}`)) - Number(this.jobs.has(`side${a}`)) || this.room[b] - this.room[a]);
      for (const i of sides.slice(0, L.flankers)) wanted.push({ name: `side${i}`, ahead: false, part: L.doors && this.room[i] >= D.flank ? { slot: i ? 'right' : 'left', fit: shutting ? 'block' : L.leans && !this.sparing ? 'lean' : 'usual', firm: L.leans } : { slot: i ? 'rear-right' : 'rear-left', fit: 'wide' } });
    }
    if (!busy.some(aheadSlot)) for (let i = 0; i < L.scouts; i++) wanted.push({ name: `ahead${i}`, ahead: true, part: { slot: i ? 'ahead-right' : 'ahead-left', fit: 'scout' } });
    // Further ahead there's room whatever play is on, with the cops for it: the place right behind the player comes first.
    const spare = rest.size - wanted.length - (busy.some((s) => s.startsWith('behind')) ? 0 : 1);
    for (let i = 0; i < Math.min(L.van ?? 0, spare); i++) wanted.push({ name: `van${i}`, ahead: true, part: { slot: i ? 'ahead-right' : 'ahead-left', fit: 'far' } });
    // The first side, then the first ahead, and so on.
    wanted.sort((a, b) => Number(a.name.slice(-1)) - Number(b.name.slice(-1)) || Number(a.ahead) - Number(b.ahead));
    const names = new Set(wanted.map((j) => j.name));
    for (const name of this.jobs.keys()) if (!names.has(name) && (!this.play || name.startsWith('van'))) this.jobs.delete(name);
    const taken = new Set([...this.jobs].filter(([name, j]) => names.has(name) && rest.has(j.id)).map(([, j]) => j.id));
    for (const job of wanted) {
      const at = slotPoint(job.part.slot!, player, job.part.fit);
      const cost = (c: DirectorCop) => {
        const f = frame(player, c.p);
        // Along the road counts less than across it; one ahead that's behind them now has to get past.
        const dx = [c.p[0] - at[0], c.p[1] - at[1]];
        const along = dx[0] * Math.cos(this.way) + dx[1] * Math.sin(this.way);
        const across = -dx[0] * Math.sin(this.way) + dx[1] * Math.cos(this.way);
        return hypot2(along * 0.5, across) + (job.ahead && f.along < 0 ? D.past : 0);
      };
      let has = this.jobs.get(job.name);
      const holder = has && rest.get(has.id);
      const most = job.ahead ? D.off.scout : D.off.side;
      // (Whoever's getting past in a slingshot has it all the same.)
      const can = (c: DirectorCop) => !job.ahead || player.speed < D.passing.over || c.id === this.sling?.id || frame(player, c.p).along > -D.passing.by;
      if (has && (!holder || frame(player, holder.p).d > most || !can(holder))) {
        if (holder) taken.delete(holder.id);
        this.jobs.delete(job.name);
        has = undefined;
      }
      if (!has || this.clock - has.since > D.stick) {
        const free = [...rest.values()].filter((c) => !taken.has(c.id) && c.id !== lead && !(job.ahead && c.suv) && can(c) && frame(player, c.p).d < most * 0.85).sort((a, b) => cost(a) - cost(b))[0];
        if (free && (!has || cost(free) + D.better < cost(rest.get(has.id)!))) {
          if (has) taken.delete(has.id);
          this.jobs.set(job.name, (has = { id: free.id, since: this.clock }));
          taken.add(free.id);
        }
      }
      if (has) set(has.id, job.ahead ? { ...job.part, sling: has.id === this.sling?.id } : job.part);
    }
    for (const id of taken) rest.delete(id);
  }

  /** One at a time, a cop behind surges past on a straight with nobody in front of the player: the play's one for a place ahead, or it gets the job. */
  private slingshot(w: DirectorWorld, L: LevelTactics) {
    const S = DIRECTOR.sling;
    const { player } = w;
    const straight = w.straight ?? 0;
    if (L.sling === undefined) this.sling = null;
    if (this.sling) {
      const cop = w.cops.find((c) => c.id === this.sling!.id);
      if (cop && this.clock < this.sling.until && straight >= S.least && frame(player, cop.p).along < S.past && this.phase !== 'strike') return;
      // Hardly begun (a bend, a brake): another try soon.
      const begun = S.for - (this.sling.until - this.clock) > S.begun;
      this.sling = null;
      this.slingAt = this.clock + (begun ? L.sling! * (0.8 + 0.4 * this.random()) : S.begun);
      return;
    }
    if (L.sling === undefined || this.clock < this.slingAt || !w.seen || player.speed < S.over || straight < S.straight || this.phase === 'strike') return;
    const at = w.cops.map((c) => ({ c, f: frame(player, c.p) })).filter((x) => Math.abs(x.f.left) < DIRECTOR.beside * 0.7);
    if (at.some((x) => x.f.along > 5 && x.f.along < 45)) return;
    const first = this.play?.cops.filter((c) => aheadSlot(c.slot)).map((c) => c.id) ?? [];
    const others = this.play?.cops.map((c) => c.id) ?? [];
    const can = this.ready(w).map((c) => at.find((x) => x.c === c)).filter((x) => x !== undefined && !x.c.suv && x.f.along <= 5 && x.f.along > -S.from && (first.length ? first.includes(x.c.id) : !others.includes(x.c.id))) as typeof at;
    // Rather one with nothing beside the player to do.
    const beside = new Set([...this.jobs].filter(([name]) => name.startsWith('side')).map(([, j]) => j.id));
    const best = can.sort((a, b) => Number(beside.has(a.c.id)) - Number(beside.has(b.c.id)) || b.f.along - a.f.along)[0];
    if (!best) return;
    this.sling = { id: best.c.id, until: this.clock + S.for };
    if (first.length || !L.scouts) return;
    for (const [name, j] of this.jobs) if (j.id === best.c.id) this.jobs.delete(name);
    this.jobs.set('ahead0', { id: best.c.id, since: this.clock });
  }

  /** The cops behind: one right behind, the rest hanging back in their order. */
  private support(cops: DirectorCop[], w: DirectorWorld, set: (id: number, part: Partial<Part>) => void) {
    const D = DIRECTOR;
    const { player } = w;
    const { play } = this;
    // In line: as they were, one only getting past another that's well further off.
    const far = new Map(cops.map((c) => [c.id, frame(player, c.p).d]));
    this.order = [...this.order.filter((id) => far.has(id)), ...cops.map((c) => c.id).filter((id) => !this.order.includes(id)).sort((a, b) => far.get(a)! - far.get(b)!)];
    for (let i = 1; i < this.order.length; i++) for (let k = i; k > 0 && far.get(this.order[k])! < far.get(this.order[k - 1])! - D.keep; k--) [this.order[k - 1], this.order[k]] = [this.order[k], this.order[k - 1]];
    const line = [...this.order];
    const busy = play ? play.cops.map((c) => c.slot) : [];
    // The place right behind is a play's, or the first one's.
    let queue = busy.some((s) => s.startsWith('behind')) ? 1 : 0;
    const lead = queue === 0 ? line.shift() : undefined;
    if (lead !== undefined) set(lead, { queue: queue++ });
    for (const id of line) set(id, { queue: queue++ });
  }

  /** How close in a play's cops are: further off while they get in place, a rolling block close in from the start. */
  private fitOf(play: Play, sudden: boolean): Fit {
    if (this.phase === 'form' && !sudden && play.name !== 'rolling') return 'usual';
    if (play.name !== 'rolling') return 'tight';
    return play.cops.some((c) => c.slot === 'ahead') ? 'wall3' : 'wall';
  }

  /** What a play's cop strikes with, now. */
  private moveOf(play: Play, c: { id: number; slot: SlotName }, w: DirectorWorld, L: LevelTactics): MoveName | null {
    const suv = w.cops.find((x) => x.id === c.id)?.suv ?? false;
    if (play.name === 'nudge') return 'shunt';
    if (play.name === 'pit') return 'pit';
    if (play.name === 'curb' || play.name === 'squeeze') return suv ? 'ram' : 'swipe';
    // Stopped in the box, the one behind pushes in.
    if (this.held(play) && play.halting > (L.stopTell ?? DIRECTOR.haltTell) && c.slot.startsWith('behind')) return 'pin';
    return null;
  }

  /** What a play's cops ahead do. */
  private aheadOf(play: Play, going: boolean, L: LevelTactics): Ahead {
    if (!going) return 'keep';
    if (play.name === 'check') return 'stop';
    return play.halting > (L.stopTell ?? DIRECTOR.haltTell) ? 'stop' : 'slow';
  }

  /** Round a slow or stopped player: the nearest cop to each spot, the ones ahead stopping in the way, the rest in a queue. */
  private surround(w: DirectorWorld, L: LevelTactics, before: ReadonlyMap<number, Part>, set: (id: number, part: Partial<Part>) => void) {
    if (w.level >= RING.from) {
      const player = { p: w.player.p, heading: this.facing, speed: this.drift };
      const walls = w.player.turned ? [this.walls[1], this.walls[0]] : this.walls;
      const ring = assignRing(w.cops.map((c) => ({ ...c, slot: before.get(c.id)?.ring ? before.get(c.id)!.slot : undefined })), player, w.level, walls);
      const shut = ringShut(w.cops, player, walls);
      let place = 0;
      const sides = new Set<SlotName>();
      for (const c of [...w.cops].sort((a, b) => frame(w.player, a.p).d - frame(w.player, b.p).d)) {
        const slot = ring.get(c.id);
        if (slot) set(c.id, { slot, in: true, ahead: 'stop', ring: shut.size >= RING.holds ? 'hold' : this.phase === 'surround' && shut.has(across(slot)) ? 'press' : 'lean', pile: sides.has(slot) });
        else set(c.id, { queue: ++place, in: true, ahead: 'stop' });
        if (slot) sides.add(slot);
      }
      return;
    }
    const slots = assignSlots(
      w.cops.map((c) => ({ ...c, slot: before.get(c.id)?.slot })),
      w.player,
      w.level,
      // A wall is one side of the ring: the cop for it goes elsewhere.
      SLOTS[Math.min(SLOTS.length, Math.max(1, w.level)) - 1].filter((s) => !(s === 'left' && w.walls?.[0]) && !(s === 'right' && w.walls?.[1])),
      L.boxIn === undefined ? SLOT_KEEP : SLOT_KEEP_HOT,
    );
    // The heavy ones push in first.
    const far = (c: DirectorCop) => frame(w.player, c.p).d - (c.suv ? 5 : 0);
    const near = [...w.cops].sort((a, b) => far(a) - far(b));
    let queue = 0;
    let pins = this.phase === 'surround' && this.time > 1 ? L.pins : 0;
    for (const c of near) {
      const slot = slots.get(c.id) ?? 'behind';
      // The nearest push in to keep them there; closing in in a hurry, only once they're where they belong.
      const there = slot === 'behind' || L.boxIn === undefined || hypot2(c.p[0] - slotPoint(slot, w.player, 'tight')[0], c.p[1] - slotPoint(slot, w.player, 'tight')[1]) < DIRECTOR.there;
      const pin = pins > 0 && there && frame(w.player, c.p).d < 12;
      if (pin) pins--;
      set(c.id, { slot, queue: slot === 'behind' ? queue++ : 0, in: true, move: pin ? 'pin' : null, ahead: 'stop' });
    }
  }
}

/** The spots round a slow player, by level, in the order they're filled. */
export const SLOTS: SlotName[][] = [
  ['behind', 'ahead', 'left'],
  ['behind', 'ahead', 'left', 'right'],
  ['behind', 'ahead', 'left', 'right', 'ahead-left'],
  ['behind', 'ahead', 'left', 'right', 'ahead-left', 'ahead-right'],
];

/** A cop keeps the slot it has unless another is this much nearer to it (m): no swapping back and forth. */
export const SLOT_KEEP = 25;
/** Where they close in in a hurry (the levels with a `boxIn`): whoever's there takes it. */
const SLOT_KEEP_HOT = 7;

/**
 * Hands out slots: for each slot of the level in order, the nearest cop to its spot that
 * has none yet; the rest go behind.
 */
export function assignSlots(cops: { id: number; p: Point; slot?: SlotName }[], player: DirectorWorld['player'], level: number, names: SlotName[] = SLOTS[Math.min(SLOTS.length, Math.max(1, level)) - 1], keep = SLOT_KEEP): Map<number, SlotName> {
  const out = new Map<number, SlotName>();
  for (const slot of names) {
    const at = slotPoint(slot, player);
    let best = -1;
    let bestD = Infinity;
    for (const c of cops) {
      if (out.has(c.id)) continue;
      // A cop already on this slot keeps it unless another is `SLOT_KEEP` m nearer.
      const d = hypot2(c.p[0] - at[0], c.p[1] - at[1]) - (c.slot === slot ? keep : 0);
      if (d < bestD) [best, bestD] = [c.id, d];
    }
    if (best < 0) break;
    out.set(best, slot);
  }
  for (const c of cops) if (!out.has(c.id)) out.set(c.id, 'behind');
  return out;
}
