/**
 * The ground a chase is fought on: the numbers the cops drive by (`PURSUIT`), the spots
 * round the player they take up (`SlotName`), where a player out of sight has likely got to
 * (`roadGuess`, `searchRing`), and where cops come in behind and ahead of the player along
 * the roads (`spawnBehind`, `spawnAhead`). Pure. What a cop does with it: kamote/ai/
 * (`brain.ts` decides, `driver.ts` drives, `moves.ts` strikes, `crowd.ts` keeps them off
 * each other, `pace.ts` says how fast they are).
 */
import type { Point } from '../map/types';
import { hypot2 } from '../map/hypot';
import { anchorPose, snap, type RoadGraph } from '../routing/graph';

export const PURSUIT = {
  /** Seconds between routes to the player, and what a U-turn costs a cop in them (s). */
  replan: 1,
  uturn: 4,
  /** In sight and this close (m): straight for a spot by the player, across open ground like a player would (further out it keeps to the roads); past `closeAlways` m only when the road way is `shortcut` times as long or more. */
  direct: 60,
  closeAlways: 30,
  shortcut: 1.3,
  /** Once going straight it keeps at it until this much further off (a share of those), so it doesn't change its mind at the edge. */
  keepDirect: 1.2,
  /** The player off the roads (more than `offRoad` m from where its route ends: a plaza, a lot, an open space): in sight within `directOffRoad` m it goes straight for them; and at its route's end (within `routeEnd` m) it drives on for them, seen or not, instead of circling there. */
  offRoad: 12,
  directOffRoad: 120,
  routeEnd: 12,
  /** The cops' roads go against one-ways, at this many times the time; out of sight it heads where it last saw the player, then on along the player's road the way they were going for up to `guessFor` s of the player's speed then (`roadGuess`). */
  againstOneWay: 1.3,
  guessFor: 8,
  /** In sight, this close (m, center to center) and the player under `holdSpeed` (m/s): stop and wait. */
  hold: 7.5,
  holdSpeed: 2,
  /** The spot behind the player (m, center to center), plus `gapPerSpeed` s of the player's speed, less `lead` s of it (aiming at where a moving player will be); never nearer than `minGap`. */
  gap: 7.5,
  gapPerSpeed: 0.1,
  lead: 0.9,
  minGap: 7,
  /** The spot ahead of a player coming at the cop (a block): this far (m), plus `blockPerSpeed` s of the player's speed. */
  block: 9,
  blockPerSpeed: 0.6,
  /** Braking it plans with when closing in (m/s^2): well under what the brakes can do, as they bite late. */
  closing: 5,
  /** Within this far (m) of its spot it has arrived: it matches the player's speed (and to stop, brakes firmly instead of rolling on). */
  arrive: 1.5,
  /** Steering: full lock at this heading error (rad) and over. */
  fullLock: 0.4,
  /** At speed it steers softer: the full lock's error this much bigger for each m/s (a share), so it doesn't swing from side to side. */
  calmer: 0.03,
  /** It steers by its heading `settle` s on, as fast as it's turning now (counted up to `settleMost` rad/s). */
  settle: 0.15,
  settleMost: 1.5,
  /** Changing lanes round something, over `dodgeFrom` m/s: it steers for how fast that has to turn it (full lock turns it about `turns` rad/s, for small turns), and `dodgeSure` more of what it's short of that. */
  dodgeFrom: 7,
  turns: 2.8,
  dodgeSure: 0.6,
  /** Following a route: look-ahead (m) for steering, base plus seconds of speed, clamped (aiming further cut the corners across the sidewalks). */
  look: 6,
  lookPerSpeed: 0.5,
  lookMax: 30,
  /** Following a route: where it is along it is looked for this far back and ahead (m) of the last answer. */
  trackBack: 10,
  trackAhead: 45,
  /** A new route is planned from the one it's on while within this far of it (m); one that begins by turning back is only taken if it's shorter by `turnBack` m and `turnBackPerSpeed` s of its speed. */
  onRoute: 6,
  turnBack: 25,
  turnBackPerSpeed: 3,
  /**
   * Following a route: the speed for the bends ahead, like a player brakes for a corner
   * (`cornerSpeed`): each bend taken at what `cornerGrip` m/s^2 sideways allows for how
   * tight it is (its turn over `cornerOver` m, cut by up to `cornerRoom` m of road), never
   * under `slowest` m/s, braking for it in time at `cornerBrake` m/s^2 (looked at every
   * `cornerEvery` m, as far as it needs to stop from its speed, at least `cornerLook` m).
   */
  slowest: 8,
  cornerGrip: 10,
  cornerOver: 18,
  cornerRoom: 2,
  cornerBrake: 8,
  cornerEvery: 4,
  cornerLook: 40,
  /** Share of the car's top speed it drives at. */
  topShare: 1,
  /** Turning round: what it heads for this far off its nose (rad) or more; it brakes to under `turnSpeed` (m/s), reverses until it's within `turnDone` rad, for at most `turnFor` s. */
  turnFrom: 2,
  turnSpeed: 2,
  /** Turning round from over `jTurnFrom` m/s: a handbrake turn (spun round on the handbrake, a little throttle) instead of stopping first. */
  jTurnFrom: 6,
  /** A hard turn back from (nearly) standing: a run of at most `runUp` s, up to `runTo` m/s, then the same. */
  runUp: 1.6,
  runTo: 10,
  /** The player turned back past it: at speed it runs on this long (s), braking, before it spins round. */
  juked: 0.45,
  /** Into a sharp bend (over `sharp` rad) it swings out `wide` m first, from `early` s before it to `late` m short of it. */
  sharp: 0.9,
  wide: 1.8,
  early: 1.8,
  late: 9,
  turnDone: 1.1,
  turnFor: 2.5,
  /** Seconds it drives forward after a turn round before it may reverse again. */
  turnRest: 1.5,
  /** Turning round and unable to reverse for this long (s: something's behind it): forward instead. */
  turnHeld: 0.7,
  /** Feelers: how far ahead they reach (m: base plus seconds of speed, clamped), how hard it steers away (full lock at 1), and the room it keeps (m). Reaching well ahead, it starts round traffic and off walls early, gently. */
  feel: 6,
  feelPerSpeed: 1.1,
  feelMax: 50,
  avoid: 1.5,
  room: 2.5,
  /** Having had to back up `tightAfter` times in a row: it goes as near as `tight` m. */
  tight: 0.7,
  tightAfter: 1,
  /** With nothing ahead, it leans off what's this far to its side (m from its middle), hardest at `scrape`. */
  beside: 2.4,
  scrape: 1.1,
  /** Something ahead with one side clear: it goes round on that side, harder (`pass` times the steer), braking as if what's ahead were moving at `passSpeed` m/s, or as fast as it is, with `passBrake` m/s^2 of braking. */
  pass: 1.4,
  passSpeed: 6,
  passBrake: 8,
  /** A way past is open `passBeyond` m further than what's ahead, and `passWidth` m wide; it stays with a side for `passKeep` s. */
  passBeyond: 4,
  passWidth: 2.6,
  passKeep: 0.5,
  /** Turning by over this (rad) toward a clear way: what's ahead is only the outside of the bend. */
  bendFrom: 0.12,
  /** Nearly stopped (m/s) for `stuckAfter` s while wanting to go faster than `stuckWant` (m/s): back up for `backFor` s. */
  stuckSpeed: 1,
  stuckWant: 1.5,
  stuckAfter: 1,
  backFor: 1.3,
  /** On the gas but under `nowhere` m from where it was `nowhereFor` s ago: stuck too (at over `creeping` m/s, twice that long). Each time in a row it backs up half as long again, up to `backMost` times. */
  nowhere: 3,
  nowhereFor: 1.6,
  creeping: 2.5,
  backMost: 4,
  /** Backing up, it goes on until this much is clear ahead of it (m). */
  backRoom: 5,
};

/**
 * Where a cop takes up position round the player (kamote/ai/director.ts hands them out):
 * behind, at the rear corners, beside the doors, or ahead. `SLOT` sets them: the doors
 * `door` m to the side and `doorBack` m back; the rear corners `rearSide` m to the side and
 * `rear` m back; two abreast behind, `behindSide` to the side; ahead `ahead` m plus
 * `aheadPerSpeed` s of the player's speed. `Fit`: pulled in `tight` for a strike, or in
 * front with room between (`scout`), or well clear ahead behind those (`far`), or still a long way down the road, for the player to come up to (`lead`), or out at the rear corners between plays (`wide`), or level with the player's nose to shut the next lane (`block`). While closing on a spot it steers for a point `steerAhead` m (at
 * least, or half a second of speed) past it, so it runs alongside instead of cutting in.
 */
export type SlotName = 'behind' | 'behind-left' | 'behind-right' | 'rear-left' | 'rear-right' | 'left' | 'right' | 'ahead' | 'ahead-left' | 'ahead-right';
export type Fit = 'usual' | 'tight' | 'scout' | 'far' | 'wide' | 'block' | 'wall' | 'wall3' | 'lean' | 'lead';

/** `aheadSide`: how far to the side (m) the spots ahead-left and ahead-right are (`tight`: side by side). */
export const SLOT = {
  door: 3.6,
  doorBack: 1,
  rear: 5.5,
  rearSide: 2.4,
  behindBack: 8.5,
  behindSide: 2.4,
  ahead: 12,
  aheadPerSpeed: 0.6,
  aheadSide: 3.4,
  tight: { door: 2.7, rear: 4.3, rearSide: 2.1, ahead: 8, aheadPerSpeed: 0.35, aheadSide: 1.9 },
  scout: { ahead: 13, aheadPerSpeed: 0.55 },
  far: { ahead: 24, aheadPerSpeed: 0.9 },
  lead: { ahead: 18, aheadPerSpeed: 0.7 },
  wide: { rear: 8.5, rearSide: 3.3 },
  block: { door: 3.1, doorBack: -1.8 },
  /** The rolling block: close in front, two abreast with no way between them, or three across a wide road. */
  wall: { ahead: 7.5, aheadPerSpeed: 0.2, aheadSide: 1.55 },
  wall3: { ahead: 7.5, aheadPerSpeed: 0.2, aheadSide: 2.9 },
  /** Between plays at the top levels: up against the door, leaning on it. */
  lean: { door: 1.75, doorBack: 0.2 },
  steerAhead: 4,
};

/** Is it one of the spots ahead? */
export function aheadSlot(slot: SlotName): boolean {
  return slot === 'ahead' || slot === 'ahead-left' || slot === 'ahead-right';
}

/** A slot's spot from the player (m): along the way it points (ahead positive), and to its left. `speed` is the player's (m/s); `gap`, the gap behind at a standstill. */
export function slotOffset(slot: SlotName, speed: number, fit: Fit = 'usual', gap: number = PURSUIT.gap): [number, number] {
  const P = PURSUIT;
  const ahead = Math.max(0, speed);
  const s = fit === 'tight' ? { ...SLOT, ...SLOT.tight } : fit === 'scout' ? { ...SLOT, ...SLOT.scout } : fit === 'far' ? { ...SLOT, ...SLOT.far } : fit === 'lead' ? { ...SLOT, ...SLOT.lead } : fit === 'wide' ? { ...SLOT, ...SLOT.wide } : fit === 'block' ? { ...SLOT, ...SLOT.block } : fit === 'wall' ? { ...SLOT, ...SLOT.wall } : fit === 'lean' ? { ...SLOT, ...SLOT.lean } : fit === 'wall3' ? { ...SLOT, ...SLOT.wall3 } : SLOT;
  const side = slot.endsWith('left') ? 1 : slot.endsWith('right') ? -1 : 0;
  if (slot === 'left' || slot === 'right') return [-s.doorBack, side * s.door];
  if (aheadSlot(slot)) return [s.ahead + ahead * s.aheadPerSpeed, side * s.aheadSide];
  if (slot === 'rear-left' || slot === 'rear-right') return [-s.rear, side * s.rearSide];
  if (side) return [-s.behindBack, side * s.behindSide];
  return [-Math.max(Math.min(P.minGap, gap), gap + ahead * P.gapPerSpeed - ahead * P.lead), 0];
}

/** A slot's spot on the map for a player. */
export function slotPoint(slot: SlotName, player: Moving, fit: Fit = 'usual', gap?: number): Point {
  const [along, left] = slotOffset(slot, player.speed, fit, gap);
  const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
  return [player.p[0] + fx * along - fy * left, player.p[1] + fy * along + fx * left];
}

/** Where a car is (map space), where it points (radians counter-clockwise from east), and its forward speed (m/s). */
export interface Moving {
  p: Point;
  heading: number;
  speed: number;
  /** Half its length (m), where it's known: a PIT and a shunt go for its rear end (kamote/ai/moves.ts `PURSUIT_MOVES.half`). */
  half?: number;
  /** Given turned round, as it's backing up (`travelling`). */
  turned?: boolean;
}

/**
 * Where a cop that has lost sight of the player heads: where it last saw the player, then
 * on along the way the player was going, as far as the player would have got in up to
 * `PURSUIT.guessFor` s at the speed it had.
 */
export function huntTarget(last: Moving, unseenFor: number): Moving {
  const go = Math.max(0, last.speed) * Math.min(unseenFor, PURSUIT.guessFor);
  return { p: [last.p[0] + Math.cos(last.heading) * go, last.p[1] + Math.sin(last.heading) * go], heading: last.heading, speed: last.speed };
}

/**
 * Where the player has likely got to, out of sight: on along the road they were on (through
 * junctions the straightest way, as `spawnAhead`), as far as they'd have gone in up to
 * `PURSUIT.guessFor` s at the speed they had, facing the way they were going. A fast
 * getaway down a long road is followed down it, not looked for round where it was last
 * seen. Off the roads: the straight line on (`huntTarget`).
 */
export function roadGuess(graph: RoadGraph, last: Moving & { z?: number }, unseenFor: number): Moving {
  const go = Math.max(0, last.speed) * Math.min(unseenFor, PURSUIT.guessFor);
  const at = go > 1 ? spawnAhead(graph, { p: last.p, heading: last.heading, z: last.z ?? 0 }, go) : null;
  if (!at) return huntTarget(last, unseenFor);
  return { p: at.p, heading: wrap(at.heading + Math.PI), speed: last.speed };
}

/**
 * The search, once the guess runs out: round the furthest guess (`roadGuess`), on the
 * spots `SEARCH.near` m out to a ring that grows the longer the player stays unseen
 * (`ring` m, plus `grow` m a second past the guess, up to `most`).
 */
export const SEARCH = { near: 30, grow: 12, most: 450 };
export function searchRing(ring: number, unseenFor: number): number {
  return Math.min(SEARCH.most, ring + SEARCH.grow * Math.max(0, unseenFor - PURSUIT.guessFor));
}

/**
 * The player as the cops see them: the way they're going. Backing up faster than
 * `REVERSING` m/s, their heading is turned round and their speed made forward, so the spots
 * ahead are where they're backing to (blocking them there) and the spots behind are off
 * their nose, instead of the cops lining up in front of a car reversing away from them.
 */
export const REVERSING = 1.5;
export function travelling<T extends Moving>(player: T): T {
  return player.speed < -REVERSING ? { ...player, turned: true, heading: wrap(player.heading + Math.PI), speed: -player.speed } : player;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * A spot ahead of the player along their road (it bends with it), for a cop given a spot
 * ahead: where (map), and the way the road goes there. The drive works it out from the road
 * graph (`roadSlot`); without one, the spot is straight ahead of the player.
 */
export interface RoadSpot {
  p: Point;
  heading: number;
}

/** Where a road position is: map point, heading, height (m). */
export interface Spot {
  p: Point;
  heading: number;
  z: number;
}

/**
 * A spot `back` meters behind the player along the roads it came by (through junctions,
 * the way that runs straightest into the player's road), in the right-hand lane, facing
 * the way the player drives. Null off the road network.
 */
export function spawnBehind(graph: RoadGraph, player: Spot, back: number): Spot | null {
  const at = alongRoad(graph, player, -back);
  if (!at) return null;
  const { e, pose, oneway } = at;
  const heading = at.against ? pose.heading + Math.PI : pose.heading;
  const off = e.oneway || oneway ? 0 : Math.min(e.w / 4, 2);
  return { p: [pose.p[0] + Math.sin(heading) * off, pose.p[1] - Math.cos(heading) * off], heading: wrap(heading), z: pose.z };
}

/**
 * A spot `ahead` meters ahead of the player along the road they're on (through junctions,
 * straightest on), on the same carriageway (never the far side of a divided road), in
 * the player's lane, facing back at the player (`lane`: false for the middle of the
 * carriageway, as for a roadblock). Its `w` is the carriageway's width. Null off the roads.
 */
export function spawnAhead(graph: RoadGraph, player: Spot, ahead: number, lane = true): (Spot & { w: number; edge: number; s: number }) | null {
  const at = alongRoad(graph, player, ahead);
  if (!at) return null;
  const { e, pose, oneway } = at;
  // The way the player goes there, and back at them.
  const going = at.against ? pose.heading + Math.PI : pose.heading;
  // The player's lane: right of the middle, the way they go (on a two-way road).
  const off = lane && !e.oneway && !oneway ? Math.min(e.w / 4, 2) : 0;
  return { p: [pose.p[0] + Math.sin(going) * off, pose.p[1] - Math.cos(going) * off], heading: wrap(going + Math.PI), z: pose.z, w: e.w, edge: at.edge, s: at.s };
}

/**
 * A spot ahead of the player along their road (`RoadSpot`), for a cop given one of the
 * spots ahead: the slot's distance ahead (`slotOffset`) on along the road the way the
 * player goes (through junctions the straightest way), as far to the side of the road's
 * middle as the player is now plus the slot's own offset, kept on the road. Null for the
 * other slots, or off the roads.
 */
export function roadSlot(graph: RoadGraph, player: Spot & { speed: number }, slot: SlotName, fit: Fit = 'usual', least = 0): RoadSpot | null {
  if (!aheadSlot(slot)) return null;
  const [far, side] = slotOffset(slot, player.speed, fit);
  const along = Math.max(least, far);
  const here = alongRoad(graph, player, 0);
  if (!here) return null;
  const g0 = here.against ? here.pose.heading + Math.PI : here.pose.heading;
  // How far left of the road's middle the player is.
  const lat = -(player.p[0] - here.pose.p[0]) * Math.sin(g0) + (player.p[1] - here.pose.p[1]) * Math.cos(g0);
  const at = alongRoad(graph, player, along);
  if (!at) return null;
  const g = at.against ? at.pose.heading + Math.PI : at.pose.heading;
  const room = Math.max(0, at.e.w / 2 - 1.2);
  const off = clamp(lat + side, -room, room);
  return { p: [at.pose.p[0] - Math.sin(g) * off, at.pose.p[1] + Math.cos(g) * off], heading: wrap(g) };
}

/** Looking down the player's road for how straight it is: every `every` m, up to `most` m; over `bend` rad off the way they're going, it's a bend. */
const LOOK = { every: 15, most: 105, bend: 0.14 };

/** How far the player's road goes on straight (m, `LOOK`), and how far off the next junction on it is (m; Infinity: none on this stretch). Null off the roads. */
export function roadLook(graph: RoadGraph, player: Spot): { straight: number; junction: number } | null {
  const here = alongRoad(graph, player, 0);
  if (!here) return null;
  let straight = 0;
  for (let d = LOOK.every; d <= LOOK.most; d += LOOK.every) {
    const at = alongRoad(graph, player, d);
    // Clamped at a dead end, it stays where it was.
    const way = at && (at.against ? at.pose.heading + Math.PI : at.pose.heading);
    if (!at || Math.cos(way! - player.heading) < Math.cos(LOOK.bend) || dist2(at.pose.p, player.p) < d * 0.8) break;
    straight = d;
  }
  // The end of this stretch, the way they go: a junction where the road splits or meets others.
  const { e, s, against } = here;
  const node = against ? e.from : e.to;
  const roads = new Set([...graph.out[node], ...graph.inc[node]].filter((i) => graph.edges[i].main || graph.edges[i].works).map((i) => Math.min(i, graph.edges[i].twin < 0 ? i : graph.edges[i].twin)));
  const left = against ? s - e.trimStart : e.length - s - e.trimEnd;
  return { straight, junction: roads.size > 2 ? Math.max(0, left) : Infinity };
}

const dist2 = (a: Point, b: Point) => hypot2(a[0] - b[0], a[1] - b[1]);

/** Where the road the player is on goes `d` m on (back if negative), the way they drive along it, through junctions the straightest way. */
function alongRoad(graph: RoadGraph, player: Spot, d: number) {
  const at = snap(graph, player.p, { heading: player.heading, z: player.z, reach: 30, works: true });
  if (!at) return null;
  let edge = at.edge;
  const first = graph.edges[edge];
  // Going against a one-way: forward is back along it.
  const against = Math.cos(player.heading - anchorPose(graph, at).heading) < 0;
  // Along the edge's direction: forward for the player is + unless going against it.
  const step = against ? -d : d;
  let s = at.s + step;
  for (let guard = 0; guard < 12 && (s < 0 || s > graph.edges[edge].length); guard++) {
    const e = graph.edges[edge];
    // Past the end: an edge leaving there; before the start: one arriving. The straightest.
    const past = s > e.length;
    const options = past ? graph.out[e.to] : graph.inc[e.from];
    const h0 = anchorPose(graph, { edge, s: past ? e.length : 0 }).heading;
    let best = -1;
    let bestCos = -2;
    for (const ei of options) {
      const x = graph.edges[ei];
      if (ei === e.twin || !(x.main || x.works)) continue;
      const h = anchorPose(graph, { edge: ei, s: past ? 0 : x.length }).heading;
      const c = Math.cos(h - h0);
      if (c > bestCos) [best, bestCos] = [ei, c];
    }
    if (best < 0) {
      s = clamp(s, 0, e.length);
      break;
    }
    s = past ? s - e.length : s + graph.edges[best].length;
    edge = best;
  }
  const e = graph.edges[edge];
  const sAt = clamp(s, 0, e.length);
  return { e, edge, s: sAt, pose: anchorPose(graph, { edge, s: sAt }), against, oneway: first.oneway };
}
