/**
 * Roaming traffic: a few dozen cars (tiers.ts), simulated only around the player,
 * on the avenues and streets (not service roads: driveways and parking aisles), and only
 * on the biggest part of those that's strongly connected, so a car always has somewhere
 * to go next. Pure and seeded: the same seed and player path give the same traffic, so it
 * runs in headless tests and benchmarks.
 *
 * - **Where cars are**: on a lane of a road graph edge, `s` meters along it. Lanes sit
 *   right of the centerline on two-way roads (traffic keeps right), across the width on
 *   one-way roads, and inside the room parked cars leave (`parkingRoom`): a street whose
 *   parked cars leave no lane-wide gap isn't used. At the end of an edge a car takes the
 *   next one it picked when it entered (straight on more often than turning, avenues
 *   over streets, no U-turns unless it's a dead end).
 * - **How it moves**: the path follows the lane, its heading smoothed over a few meters so
 *   bends in a road don't snap; from where one edge's junction polygon starts to where the
 *   next one's ends, it follows a curve (a cubic from lane to lane, so turns are arcs and a
 *   change of lane through a junction is gradual; U-turns swing wide). The car is a
 *   bicycle model on that path: the front axle follows it and the rear axle trails it
 *   (a tractrix), so the body turns with the turning radius, the rear cuts a little inside
 *   on a bend like a real car's, and `steer` is the front wheels' angle. Sideways moves
 *   (going round something, changing lanes, getting back on the lane after a knock) are
 *   S-curves over 12 to 20 m. Speed and acceleration are smooth too. `acc` is kept for
 *   brake lights.
 * - **Lane changes** on roads with two or more lanes one way: when the next lane lets the
 *   car go faster and the car behind there has room (a light take on MOBIL), with the
 *   turn signal on. Signals also come on before turns and roundabout exits.
 * - **Roundabouts** (and traffic circles): a car picks its exit as it enters, keeps to
 *   the ring until it's there (moving to the outer lane on a two-lane ring), and after a
 *   lap more than planned takes the next exit, so no car circles forever.
 * - **How fast** (idm.ts): each car follows the nearest thing ahead in its lane: another
 *   car (on this edge or the next, or any car going its way physically in front of it in
 *   its lane's corridor, for merges and roads drawn close together), a stop line it
 *   hasn't been given yet, the player's car, or a car the player knocked out of the
 *   flow. It slows for turns.
 * - **Junctions**: nodes joined by very short roads (a divided avenue's crossing is two or
 *   more nodes a few meters apart) are one junction. A car asks for the junction ahead
 *   about `reserveAt` meters before it, and waits at the stop line until it's free. One
 *   movement at a time (cars following each other in the same lane along the same path
 *   through it go together), requests served in order. The stop line is before the junction polygon
 *   (big on the wide avenues), and a car lets go once it's out of the polygon by its
 *   length and a margin, so it never waits inside a junction it's blocking. Since roads
 *   too short to wait on are inside a junction, waits can't form a loop.
 * - **Around the player**: cars appear between `spawnMin` and `spawnMax` meters away
 *   (out of sight in the city) and go past `despawn`. A knocked car (the player hit it)
 *   leaves the flow: the physics moves it, the others treat it as an obstacle, and it
 *   goes once it's far behind.
 */
import { hypot2 } from '../map/hypot';
import { seeded } from '../map/hash';
import type { Point } from '../map/types';
import { stronglyConnected, type GraphEdge, type RoadGraph } from '../routing/graph';
import { IDM, idmAccel } from './idm';
import { internalEdge, JUNCTION_CLUSTER, junctionGroups } from './junctions';
import type { Signals } from './signals';

export const TRAFFIC = {
  spawnMin: 140,
  spawnMax: 280,
  despawn: 330,
  /** The first fill can start this close (m): there's nobody around yet. */
  firstMin: 45,
  /** Free room (m) a new car needs on its lane, either side. */
  spawnRoom: 15,
  /** Ask for the next junction this far (m) before its stop line; the stop line is at least this far (m) before the node, and before the junction polygon. */
  reserveAt: 18,
  stopBack: 3,
  /** Two cars may go through a junction at once if their paths stay this far (m) apart. */
  pathsApart: 2.7,
  /** Let go of a node once this far (m) past its start, plus the car's length. */
  releasePast: 4,
  /** Nodes joined by a road with less than this (m) between the junction polygons at its ends are one junction (traffic/junctions.ts). */
  cluster: JUNCTION_CLUSTER,
  /** Speed through a turn (m/s), and from how far before it (m) to slow down. */
  turnSpeed: 6,
  turnFrom: 30,
  /** How far ahead (m) a car looks for what's in front. */
  lookAhead: 80,
  /** Something counts as in a car's lane within this far (m) of its center line. */
  laneHalf: 1.8,
  /** Speeds (m/s) per class, each car a little faster or slower. */
  speed: { major: 13, minor: 9, service: 6 } as Record<string, number>,
  /** Every connection between edges is a curve at least this long (m) on each side, at most this share of either edge. */
  blend: 5,
  /** On a ring the curve is short, or it would cut across the island. */
  ringBlend: 8,
  blendShare: 0.45,
  /** The heading follows the lane over this far (m) either way, so a bend in a road isn't a snap. */
  smooth: 3,
  /** Room (m) a car needs across its lane, and kept from a parked car's side. */
  laneMin: 2.4,
  parkedRoom: 0.3,
  /** How fast acceleration changes (per second, toward what the driver model wants): no jolts, emergencies still brake at once. */
  jerk: 6,
  /** Parked cars' half width (m). */
  parkedHalf: 0.95,
  /** Going round something stopped in the lane (the player's car at the curb, a knocked car): side room kept (m), how fast it moves over (m/s), and how far over it may go on a two-way road past its lane's center (m). */
  passRoom: 0.35,
  passRate: 1.1,
  passOver: 0.3,
  /** Knocked cars go once this far (m) from the player. */
  knockedGone: 160,
  /** Wheelbase as a share of a car's length: the front axle follows the path, the rear trails it. */
  wheelbase: 0.6,
  /** U-turns: speed (m/s), and how much wider (m) than a plain half circle the curve swings. */
  uturnSpeed: 3.5,
  uturnSwing: 2,
  /** Sideways moves (going round, lane changes, back onto the lane after a knock): S-curves over `latPerSpeed` s of driving, `latMin` to `latMax` m of road, and no slower than `latTime` s when crawling. */
  latMin: 12,
  latMax: 20,
  latPerSpeed: 1.6,
  latTime: 2,
  /** Lane changes: at most one per `laneEvery` s per car, only above `laneFrom` m/s, when the next lane lets it accelerate at least `laneGain` m/s² harder (up to twice that for calmer drivers), and the car behind there wouldn't have to brake harder than `laneSafe` m/s². */
  laneEvery: 6,
  laneFrom: 3,
  laneGain: 0.35,
  laneSafe: 3,
  /** Roundabouts: top speed on the ring (m/s), and laps (past the planned exit) after which a car takes the next exit. */
  ringSpeed: 7,
  ringSlack: 0.5,
  /** Turn signals come on this far (m) before a turn. */
  signalFrom: 35,
  /**
   * Getting out of the way of the player's car coming at it: head-on in its lane less than
   * `evadeTime` s from meeting, or closing in from behind in its lane `evadeClosing` m/s
   * faster within `evadeBehind` m. The driver brakes (down to `evadeSpeed` m/s, or 70% of
   * its speed) and, if moving at `evadeFrom` m/s or more, steers away from where the player
   * will pass (left or right, whichever has room, at least `evadeMin` m, and nobody alongside
   * or within `evadeAhead` m ahead there), up to `evadeMax` m over at least `evadeLen` m of
   * road (`evadePerSpeed` s of driving), for `evadeFor` s after the threat was last seen,
   * then steers back. Both moves go with the car's travel, front wheels first.
   */
  evadeTime: 3,
  evadeClosing: 6,
  evadeBehind: 28,
  evadeSpeed: 3,
  evadeMax: 1.2,
  evadeLen: 8,
  /** The front wheels turn this far at most for a sideways move (rad, about 35 degrees). */
  steerMax: 0.6,
  evadePerSpeed: 1,
  evadeFrom: 2,
  evadeMin: 0.4,
  /** Closer to the middle than this (m), either side is as good to dodge to. */
  evadeEither: 0.3,
  evadeAhead: 25,
  evadeFor: 1.6,
  /**
   * A cop with its lights on, moving: a car with it coming up behind (within `behind` m, in
   * this lane or the next) or coming at it (within `ahead` m, `across` m to either side)
   * pulls over to the curb and slows, as for a dodge.
   */
  siren: { behind: 45, ahead: 50, across: 3.6, speed: 3 },
};

export interface TrafficModel {
  /** Length and width (m), and how common it is. */
  size: [number, number];
  weight: number;
}

export interface Agent {
  id: number;
  edge: number;
  /** The edge it takes at the end of this one, and the one after that (-1: nowhere to go). */
  next: number;
  after: number;
  lane: number;
  /** The lane it takes on `next` (-1: not picked yet; picked where the curve into it starts), and where it came from (edge and lane, -1 at a spawn). */
  nextLane: number;
  prev: number;
  prevLane: number;
  /** How far it has moved over to the left of its lane (m: going round something stopped, or still on its way over from the last lane), and how far it wants to. */
  shift: number;
  shiftTo: number;
  /** The sideways move under way: from and to (shift, m), how far along it is (0 to 1), over how many meters of road, and whether it may go on while crawling (by time: going round something it's stopped behind). */
  latFrom: number;
  latTo: number;
  latP: number;
  latLen: number;
  latCrawl: boolean;
  /** When it last changed lanes (s), and how much it takes to make it change (1 to 2: calmer drivers want more). */
  laneAt: number;
  calm: number;
  /** Turn signal: 1 left, -1 right, 0 off. */
  signal: number;
  /** Getting out of the player's way until this time (s), and how far over (shift, m, negative: toward the curb). */
  evadeUntil: number;
  evadeShift: number;
  /** On or heading into a roundabout: the exit it picked (-1 none), and how far (m) it may still go round before taking any exit. */
  ringExit: number;
  ringLeft: number;
  /** Wheelbase (m), where the rear axle is (map), and the front wheels' angle (radians, + left). */
  wb: number;
  /** The path's direction at the front axle (radians, map): the lane's, while the body turns a little to move over. */
  path: number;
  rx: number;
  ry: number;
  steer: number;
  /** How fast the car is moving over (m of shift per m of road, + left): what turns its front wheels in a sideways move. */
  slope: number;
  /** Center, meters along the edge; speed (m/s), acceleration (m/s², negative: braking) and wanted speed. */
  s: number;
  v: number;
  acc: number;
  v0: number;
  len: number;
  width: number;
  model: number;
  paint: number;
  knocked: boolean;
  /** Distance driven (m). */
  odo: number;
  /** Junctions it holds, and the distance driven when it left each (null: not yet); the junction it's waiting for (-1 none) and since when (s). */
  held: { junction: number; passedAt: number | null }[];
  waiting: number;
  waitSince: number;
  /** Pose, refreshed every step: map position, height above the ground (m), heading and pitch (radians). */
  x: number;
  y: number;
  z: number;
  heading: number;
  pitch: number;
}

export interface Obstacle {
  p: Point;
  /** Speed (m/s) along `heading`, its half length and half width (m; default 1.2, the player's car with its mirrors). */
  speed: number;
  heading: number;
  half: number;
  side?: number;
  /** A cop car with its lights on (Kamote Mode): cars ahead of it pull over to the curb and slow (`TRAFFIC.siren`). */
  siren?: boolean;
}

interface Movement {
  agent: Agent;
  inEdge: number;
  outEdge: number;
  /** Its way through (index into the sim's `paths`), or -1 if it isn't known all the way. */
  path: number;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Lateral offset (m, + right of the travel direction) of a lane's center line. `room`:
 * how far the road is clear left and right of its center line, in the travel direction
 * (parked cars take the rest; default half the width either side).
 */
export function laneOffset(e: Pick<GraphEdge, 'oneway' | 'w' | 'lanes'>, lane: number, room: [number, number] = [e.w / 2, e.w / 2]): number {
  const [left, right] = room;
  if (e.oneway) {
    const w = laneWidth(e, room);
    return (right - left) / 2 + (lane + 0.5) * w - (w * e.lanes) / 2;
  }
  return (lane + 0.5) * laneWidth(e, room);
}

/** How wide each lane is (m), given the room either side (as in `laneOffset`). */
export function laneWidth(e: Pick<GraphEdge, 'oneway' | 'lanes'>, [left, right]: [number, number]): number {
  return Math.min(3.4, (e.oneway ? left + right : right) / e.lanes);
}

/** The lanes as they're painted (pipeline/roads/marks.ts): how wide, and where the first one starts, from the center line to the right. */
const EDGE = 0.35;
function paintedLanes(e: Pick<GraphEdge, 'oneway' | 'w' | 'lanes'>): { w: number; from: number } {
  return e.oneway ? { w: (e.w - 2 * EDGE) / e.lanes, from: EDGE - e.w / 2 } : { w: (e.w / 2 - EDGE) / e.lanes, from: 0 };
}

/** Which of the painted lanes parked cars leave open: the first, and how many (0: none is clear all the way, cars squeeze past). */
export function openLanes(e: Pick<GraphEdge, 'oneway' | 'w' | 'lanes'>, [left, right]: [number, number]): { first: number; n: number } {
  const { w, from } = paintedLanes(e);
  // A parked car's mirror over the line doesn't close a lane.
  const clear = (k: number) => from + k * w >= -left - 0.3 && from + (k + 1) * w <= right + 0.3;
  let first = 0;
  while (first < e.lanes && !clear(first)) first++;
  let n = 0;
  while (first + n < e.lanes && clear(first + n)) n++;
  return n && w >= TRAFFIC.laneMin ? { first, n } : { first: 0, n: 0 };
}

/** Where cars in an open lane drive (m, + right of the center line): the middle of the painted lane, or of the room there is. */
export function lanePlace(e: Pick<GraphEdge, 'oneway' | 'w' | 'lanes'>, lane: number, room: [number, number]): number {
  const { first, n } = openLanes(e, room);
  if (!n) return laneOffset(e, lane, room);
  const { w, from } = paintedLanes(e);
  return from + (first + Math.min(lane, n - 1) + 0.5) * w;
}

export interface TrafficOptions {
  /** Cars to keep around the player. */
  count: number;
  seed?: string;
  models: TrafficModel[];
  /** Paint weights (index = paint id). */
  paints: number[];
  /** How far each road (map index) is clear of parked cars left and right of its center line, along the road's direction (`parkingRoom`). Roads not in it are clear across. */
  room?: Map<number, [number, number]>;
  /** The junctions' traffic signals (built on the same graph), obeyed: stop on red, and on amber unless too close to stop comfortably. */
  signals?: Signals;
}

interface Pose {
  x: number;
  y: number;
  z: number;
  heading: number;
  pitch: number;
}

export class TrafficSim {
  readonly agents: Agent[] = [];
  readonly graph: RoadGraph;
  count: number;
  private readonly opts: TrafficOptions;
  private readonly rand: () => number;
  private readonly usable: Uint8Array;
  private readonly usableList: number[];
  private readonly usableLength: number[];
  private nextId = 1;
  private time = 0;
  private filled = false;
  /** Live traffic signals, if the map has any (traffic/signals.ts): a red or late amber is a stop line. */
  private readonly signals: Signals | null;
  /** Holders and queues per junction (a group of nodes, `group`). */
  private readonly holders = new Map<number, Movement[]>();
  private readonly queues = new Map<number, Movement[]>();
  /** The junction each node belongs to: nodes joined by roads shorter than `TRAFFIC.cluster` are one junction. */
  private readonly group: Int32Array;
  /** Per edge: the room left and right of the center line in its travel direction. */
  private readonly room: [number, number][];
  /** Per edge, how far right of the center line each lane's cars drive (m). */
  private readonly places: number[][];
  /** Kept between steps: cars by lane, and what's in the way. */
  private readonly lanes = new Map<number, Agent[]>();
  private readonly blocks: Obstacle[] = [];

  constructor(graph: RoadGraph, opts: TrafficOptions) {
    this.opts = opts;
    this.count = opts.count;
    this.rand = seeded(opts.seed ?? 'traffic');
    this.group = junctionGroups(graph);
    this.signals = opts.signals ?? null;
    this.usable = new Uint8Array(graph.edges.length);
    this.usableList = [];
    this.usableLength = [];
    this.room = graph.edges.map((e) => {
      const r = opts.room?.get(e.road);
      if (!r) return [e.w / 2, e.w / 2];
      return e.forward ? [r[0], r[1]] : [r[1], r[0]];
    });
    oncomingRoom(graph, this.room);
    this.places = graph.edges.map((e, i) => Array.from({ length: e.lanes }, (_, k) => lanePlace(e, k, this.room[i])));
    // From here on a road has the lanes parked cars leave open.
    this.graph = graph = { ...graph, edges: graph.edges.map((e, i) => { const { n } = openLanes(e, this.room[i]); return n && n < e.lanes ? { ...e, lanes: n } : e; }) };
    // The roads traffic may use (lanes wide enough, past any parked cars), then only their biggest strongly connected part: every car always has a way on (no dead ends to pile up at).
    // Not over the C5 works either: they end at the playable edge, so there it only squeezed through one lane and stood.
    const wide = graph.edges.map((e, i) => e.main && !e.works && (e.cls === 'major' || e.cls === 'minor') && laneWidth(e, this.room[i]) >= TRAFFIC.laneMin);
    const comp = stronglyConnected({ nodes: graph.nodes, edges: graph.edges, out: graph.out.map((list) => list.filter((i) => wide[i])) });
    const sizes = new Map<number, number>();
    graph.edges.forEach((e, i) => {
      if (wide[i] && comp[e.from] === comp[e.to]) sizes.set(comp[e.from], (sizes.get(comp[e.from]) ?? 0) + e.length);
    });
    let main = -1;
    for (const [c, len] of sizes) if (main < 0 || len > sizes.get(main)!) main = c;
    let total = 0;
    graph.edges.forEach((e, i) => {
      if (!wide[i] || comp[e.from] !== main || comp[e.to] !== main) return;
      this.usable[i] = 1;
      if (this.internal(e) || e.length - e.trimStart - e.trimEnd < 12) return; // inside a junction, or too short to start a car on
      this.usableList.push(i);
      total += e.length;
      this.usableLength.push(total);
    });
  }

  /** One step (s). `player`: where the player's car is, or null (nobody to spawn around). `obstacles`: what else is in the way (the player's car). */
  step(dt: number, player: Point | null, obstacles: Obstacle[] = []) {
    this.time += dt;
    if (player) {
      this.despawn(player);
      this.spawn(player);
    }
    const lanes = this.laneLists();
    // Further off than this, a car isn't in front of another one (the look ahead, and as much again for its sides).
    const near = TRAFFIC.lookAhead / 2 + 4;
    // Knocked cars are obstacles too, wherever the physics has put them.
    const blocks = this.blocks;
    blocks.length = 0;
    for (const o of obstacles) blocks.push(o);
    for (const a of this.agents) if (a.knocked) blocks.push({ p: [a.x, a.y], speed: 0, heading: a.heading, half: a.len / 2, side: a.width / 2 });
    for (const a of this.agents) {
      if (a.knocked) continue;
      const e = this.graph.edges[a.edge];
      const left = e.length - a.s;
      // Turning ahead: slow for it.
      let v0 = e.roundabout ? Math.min(a.v0, TRAFFIC.ringSpeed) : a.v0;
      const turn = a.next >= 0 ? Math.abs(this.turnOf(a.edge, a.next)) : 0;
      if (turn > 0.5 && left < TRAFFIC.turnFrom) {
        const slow = turn > 2.5 ? TRAFFIC.uturnSpeed : TRAFFIC.turnSpeed;
        v0 = Math.min(v0, slow + (left / TRAFFIC.turnFrom) * (v0 - slow));
      }
      if (e.roundabout) a.ringLeft -= a.v * dt;
      let gap = Infinity;
      let lead = 0;
      const ahead = this.leader(a, lanes);
      if (ahead) [gap, lead] = ahead;
      // The node ahead: a stop line until it's ours.
      const junction = this.group[e.to];
      // Inside a junction already (on a short link in it), the rest of it is ours.
      const inside = this.group[e.from] === junction && this.internal(e);
      // The stop line is before the junction polygon (wide avenues have big ones), and the asking starts that much earlier.
      const stopAt = Math.max(TRAFFIC.stopBack, e.stopEnd);
      const holding = a.held.some((h) => h.junction === junction);
      // A red light (or an amber it can still stop for comfortably) is a stop line; it doesn't even ask for the junction.
      const lamp = !inside && !holding && a.next >= 0 ? this.signals?.edgeLamp(a.edge) : undefined;
      const toStop = left - stopAt - a.len / 2;
      if (lamp && lamp !== 'green' && toStop > 0 && (lamp === 'red' || (a.v * a.v) / (2 * IDM.brake) < toStop)) {
        if (toStop < gap) [gap, lead] = [Math.max(0.1, toStop), 0];
        // Out of the line for the junction, so whoever has green doesn't wait for it.
        if (a.waiting >= 0) { this.remove(this.queues, a.waiting, a); a.waiting = -1; }
      } else if (a.next >= 0 && left < TRAFFIC.reserveAt + stopAt && !inside && !holding) {
        // Only the first one at the line asks: with the junction promised to a car behind it, neither would ever get to go.
        const first = !(lanes.get(laneKey(a.edge, a.lane)) ?? NONE).some((o) => o.s > a.s && o !== a && !o.held.some((h) => h.junction === junction));
        if (first && this.request(a, junction)) a.held.push({ junction, passedAt: null });
        else {
          const stop = left - stopAt - a.len / 2;
          if (stop < gap) [gap, lead] = [Math.max(0.1, stop), 0];
        }
      }
      if (a.next < 0) {
        const end = left - a.len / 2 - 1;
        if (end < gap) [gap, lead] = [Math.max(0.1, end), 0];
      }
      [this.gap, this.lead] = [gap, lead];
      this.follow(a, near);
      // The player's car and knocked cars: follow them, or, stopped and with room on the left, ease over and go round.
      // As far as the road's left edge allows on a one-way road, or just past the center line on a two-way one.
      const here = this.offset(a.edge, a.lane);
      const maxShift = e.oneway ? here + this.room[a.edge][0] - a.width / 2 - 0.2 : here + TRAFFIC.passOver;
      let shiftTo = this.goRound(a, maxShift);
      [gap, lead] = [this.gap, this.lead];
      // The player's car coming at it fast: brake, and steer out of its way for a moment.
      const threat = this.threat(a, obstacles);
      if (threat !== 0) {
        // Which way, decided once per dodge: away from where the player will be when they meet.
        if (this.time >= a.evadeUntil) a.evadeShift = a.v < TRAFFIC.evadeFrom ? 0 : this.dodge(a, here, threat);
        a.evadeUntil = this.time + TRAFFIC.evadeFor;
      }
      const evading = this.time < a.evadeUntil;
      if (evading) {
        v0 = Math.min(v0, Math.max(TRAFFIC.evadeSpeed, a.v * 0.7));
        if (shiftTo === 0 && Math.abs(a.evadeShift) > 0.2) shiftTo = a.evadeShift;
      }
      a.shiftTo = shiftTo;
      // A dodge, and the way back from one, is steered: it moves along the road with the car (front wheels first), never sideways at a standstill.
      const steered = evading || (a.evadeShift !== 0 && a.latTo === a.evadeShift);
      // A new sideways move when the target grows, falls back to the lane, or shrinks a lot (small wobbles in it don't restart the curve).
      if (a.shiftTo - a.latTo > 0.1 || a.latTo - a.shiftTo > 0.4 || (a.shiftTo === 0 && a.latTo !== 0))
        this.moveOver(a, a.shiftTo, !steered, steered ? Math.max(TRAFFIC.evadeLen, a.v * TRAFFIC.evadePerSpeed) : undefined);
      else if (shiftTo === 0) this.changeLane(a, lanes, ahead ? ahead[0] : Infinity, ahead ? ahead[1] : 0, v0);
      a.latP = Math.min(1, a.latP + Math.max((a.v * dt) / a.latLen, a.latCrawl ? dt / TRAFFIC.latTime : 0));
      const was = a.shift;
      a.shift = a.latFrom + (a.latTo - a.latFrom) * smoother(a.latP);
      // How fast it's moving over per meter of road: the front axle's path turns by that much.
      a.slope = a.v * dt > 1e-4 ? (a.shift - was) / (a.v * dt) : 0;
      // Acceleration eases toward what the driver model wants (no jolts), except a hard stop, which comes at once.
      const want = idmAccel(a.v, v0, gap, lead);
      a.acc = want < -IDM.brake ? want : a.acc + Math.max(-TRAFFIC.jerk * dt, Math.min(TRAFFIC.jerk * dt, want - a.acc));
      a.v = Math.max(0, a.v + a.acc * dt);
      if (a.v === 0 && a.acc < 0) a.acc = Math.max(a.acc, -1);
      a.s += a.v * dt;
      a.odo += a.v * dt;
      this.advance(a);
      this.pickNextLane(a);
      this.place(a);
      a.signal = this.signalOf(a);
    }
    this.release();
  }

  /** The nearest thing a car follows so far in its step: how far (m) and how fast (m/s). */
  private gap = Number.POSITIVE_INFINITY;
  private lead = 0;

  // The two loops of a car's step that look at every other car are functions of their own: `step` is so long that
  // the browser often ran it unoptimized, and them with it.

  /** Follows the nearest car in front (`gap`, `lead`), if one is nearer than what it follows so far. */
  private follow(a: Agent, near: number) {
    // Any car physically in front in this lane's corridor, whatever edge it's on (merges, roads drawn close together, a car stopped in a junction).
    const [hc, hs] = [Math.cos(a.heading), Math.sin(a.heading)];
    for (const o of this.agents) {
      const dx = o.x - a.x;
      const dy = o.y - a.y;
      // Most are nowhere near: out before anything else (this looks at every pair of cars, every step).
      if (dx > near || dx < -near || dy > near || dy < -near || o === a || o.knocked) continue;
      // Same way, or across the path and slow (stopped in a junction); not moving across or head-on (the junction rules handle those).
      const facing = Math.cos(o.heading - a.heading);
      if ((facing < 0.5 && o.v > 2) || facing < -0.5) continue;
      const along = dx * hc + dy * hs;
      // Its center ahead of this car's front (one alongside or tangled up with it isn't "ahead": they can pull apart).
      if (along <= a.len / 2 || along > TRAFFIC.lookAhead / 2 || Math.abs(a.z - o.z) > 2) continue;
      const across = -dx * hs + dy * hc;
      if (Math.abs(across) > (a.width + o.width) / 2 + 0.3) continue;
      const g = along - a.len / 2 - o.len / 2;
      if (g < this.gap) [this.gap, this.lead] = [Math.max(0.1, g), Math.max(0, o.v * facing)];
    }
  }

  /** Follows or goes round what's in the way (`blocks`): how far it moves over for it (m), `maxShift` at most. */
  private goRound(a: Agent, maxShift: number): number {
    let shiftTo = 0;
    for (const o of this.blocks) {
      const [dx, dy] = [o.p[0] - a.x, o.p[1] - a.y];
      // Measured along the lane (not the body, which turns a little while moving over).
      const along = dx * Math.cos(a.path) + dy * Math.sin(a.path);
      // Left of the lane's center (+), counting how far this car has already moved over.
      const across = -dx * Math.sin(a.path) + dy * Math.cos(a.path) + a.shift;
      const need = a.width / 2 + (o.side ?? 1.2) + TRAFFIC.passRoom;
      if (along < -(a.len / 2 + o.half + 1) || along > TRAFFIC.lookAhead || Math.abs(across) >= need) continue;
      const pass = across + need;
      if (o.speed < 1 && across < 0 && pass <= maxShift) {
        // Going round: keep the shift while alongside, and slow to a crawl until moved over far enough.
        shiftTo = Math.max(shiftTo, pass);
        if (along > 0 && a.shift < pass - 0.15) {
          const g = along - a.len / 2 - o.half - 1.5;
          if (g < this.gap) [this.gap, this.lead] = [Math.max(0.1, g), 0];
        }
        continue;
      }
      if (along <= 0) continue;
      const g = along - a.len / 2 - o.half;
      if (g < this.gap) [this.gap, this.lead] = [Math.max(0.1, g), Math.max(0, o.speed * Math.cos(o.heading - a.heading))];
    }
    return shiftTo;
  }

  /** Starts a sideways move from where the car is now to `to` (shift, m), an S-curve over 12 to 20 m depending on speed. */
  private moveOver(a: Agent, to: number, crawl = true, length?: number) {
    a.latCrawl = crawl;
    a.latFrom = a.shift;
    a.latTo = to;
    a.latP = 0;
    a.latLen = length ?? Math.max(TRAFFIC.latMin, Math.min(TRAFFIC.latMax, a.v * TRAFFIC.latPerSpeed));
  }

  /**
   * Which way to dodge (a shift, m: + left, - right, 0 none): away from where the player's car will be when
   * they meet (`threat`, m across: + it'll pass on this car's left, - on its right), as far as the road allows up to
   * `evadeMax`, and only with nobody in the way on that side. With no room there it holds its lane and brakes: the
   * other way is into the player's path. Only for one coming right down the middle either side is as good, the curb's first.
   */
  private dodge(a: Agent, here: number, threat: number): number {
    const [left, right] = this.room[a.edge];
    // Room from this lane to the road's edges (a two-way road's left is the oncoming side).
    const room = {
      [-1]: right - here - a.width / 2 - 0.25,
      [1]: left + here - a.width / 2 - 0.25,
    } as Record<number, number>;
    const middle = Math.abs(threat) < TRAFFIC.evadeEither;
    const first = threat > 0 || middle ? -1 : 1;
    for (const side of middle ? [first, -first] : [first]) {
      const shift = Math.min(TRAFFIC.evadeMax, room[side]);
      if (shift < TRAFFIC.evadeMin) continue;
      if (this.clearToSide(a, side * shift)) return side * shift;
    }
    return 0;
  }

  /**
   * Is the way clear for this car to move over by `shift` (m, + left): no other car where it would be, alongside or
   * up to `evadeAhead` m ahead (oncoming traffic on a two-way road included)? Cars in its own lane, which it
   * follows anyway, don't count.
   */
  private clearToSide(a: Agent, shift: number): boolean {
    const [c, s] = [Math.cos(a.path), Math.sin(a.path)];
    for (const o of this.agents) {
      if (o === a || Math.abs(o.z - a.z) > 2) continue;
      const [dx, dy] = [o.x - a.x, o.y - a.y];
      const along = dx * c + dy * s;
      if (along < -(a.len + o.len) / 2 - 2 || along > TRAFFIC.evadeAhead) continue;
      const across = -dx * s + dy * c;
      const apart = (a.width + o.width) / 2 + 0.3;
      if (Math.abs(across) >= apart - 0.5 && Math.abs(across - shift) < apart) return false;
    }
    return true;
  }

  /**
   * Is the player's car (or anything moving in `obstacles`) coming at this car fast: head-on in its lane, or from
   * behind in its lane much faster? 0 if not, else how far to the side of this car it'll be when they meet (m, never 0): + left, - right
   * (from where it is and how it's moving across, `evadeTime` s ahead at most).
   */
  private threat(a: Agent, obstacles: Obstacle[]): number {
    const [c, s] = [Math.cos(a.path), Math.sin(a.path)];
    for (const o of obstacles) {
      const [dx, dy] = [o.p[0] - a.x, o.p[1] - a.y];
      const along = dx * c + dy * s;
      const across = -dx * s + dy * c;
      const facing = Math.cos(o.heading - a.path);
      if (o.siren) {
        // A cop with its lights on: pull over to the curb (as if it'll pass on the left).
        const S = TRAFFIC.siren;
        if (o.speed < S.speed || Math.abs(across) > S.across) continue;
        const behind = facing > 0.5 && along < -a.len / 2 && along > -S.behind;
        const coming = facing < -0.5 && along > a.len / 2 && along < S.ahead;
        if (behind || coming) return 1;
        continue;
      }
      if (o.speed < 4) continue;
      const headOn = facing < -0.7 && along > a.len / 2 && Math.abs(across) < a.width / 2 + (o.side ?? 1.2) + 0.6 && along / (o.speed + a.v) < TRAFFIC.evadeTime;
      const behind = facing > 0.7 && along < -a.len / 2 && along > -TRAFFIC.evadeBehind && Math.abs(across) < 2 && o.speed * facing - a.v > TRAFFIC.evadeClosing;
      if (!headOn && !behind) continue;
      // Where it'll be across this car's path when they meet.
      const closing = Math.abs(o.speed * facing - a.v);
      const meet = Math.min(TRAFFIC.evadeTime, Math.abs(along) / Math.max(1, closing));
      const later = across + o.speed * Math.sin(o.heading - a.path) * meet;
      return later >= 0 ? Math.max(later, 0.01) : later;
    }
    return 0;
  }

  /**
   * A lane change, if it's worth it and safe (a light take on MOBIL): the car ahead in this
   * lane holds it back (`gap`, `lead`) more than the next lane's would, and the car behind
   * there has room. A two-lane roundabout ring: over to the outer lane before the exit.
   */
  private changeLane(a: Agent, lanes: Map<number, Agent[]>, gap: number, lead: number, v0: number) {
    const e = this.graph.edges[a.edge];
    if (e.lanes < 2 || a.latP < 1 || this.internal(e) || a.v < TRAFFIC.laneFrom || this.time - a.laneAt < TRAFFIC.laneEvery) return;
    // On the clear part of the road, with room for the whole move before the junction ahead.
    const room = Math.max(TRAFFIC.latMin, Math.min(TRAFFIC.latMax, a.v * TRAFFIC.latPerSpeed));
    const stopAt = Math.max(TRAFFIC.stopBack, e.stopEnd);
    if (a.s < this.blendIn(a.edge) + a.len || a.s + a.wb / 2 + room + TRAFFIC.reserveAt + stopAt > e.length) return;
    const exit = e.roundabout && a.next >= 0 && !this.graph.edges[a.next].roundabout;
    const here = idmAccel(a.v, v0, gap, lead);
    let best = -1;
    let gain = exit ? -Infinity : TRAFFIC.laneGain * a.calm;
    for (const lane of exit ? [e.lanes - 1] : [a.lane - 1, a.lane + 1]) {
      if (lane < 0 || lane >= e.lanes || lane === a.lane) continue;
      let [ahead, aheadV, behind, behindV, behindV0] = [Infinity, 0, Infinity, 0, 0];
      let blocked = false;
      for (const o of lanes.get(laneKey(a.edge, lane)) ?? NONE) {
        const g = Math.abs(o.s - a.s) - (o.len + a.len) / 2;
        if (g < 1.5) blocked = true;
        else if (o.s > a.s && g < ahead) [ahead, aheadV] = [g, o.v];
        else if (o.s < a.s && g < behind) [behind, behindV, behindV0] = [g, o.v, o.v0];
      }
      if (blocked || (Number.isFinite(behind) && idmAccel(behindV, behindV0, behind, a.v) < -TRAFFIC.laneSafe)) continue;
      // The player's car or a knocked car alongside or just ahead in that lane: not now.
      const side = this.offset(a.edge, a.lane) - a.shift - this.offset(a.edge, lane);
      for (const o of this.blocks) {
        const [dx, dy] = [o.p[0] - a.x, o.p[1] - a.y];
        const along = dx * Math.cos(a.path) + dy * Math.sin(a.path);
        const across = -dx * Math.sin(a.path) + dy * Math.cos(a.path);
        if (Math.abs(across - side) < a.width / 2 + (o.side ?? 1.2) + 0.3 && along > -(a.len / 2 + o.half + 4) && along < a.len / 2 + o.half + 15) blocked = true;
      }
      if (blocked) continue;
      const there = idmAccel(a.v, v0, ahead, aheadV) - here;
      if (there > gain) [best, gain] = [lane, there];
    }
    if (best < 0) return;
    // Same place on the road, new lane: the shift carries the difference, then eases back to nothing.
    a.shift += this.offset(a.edge, best) - this.offset(a.edge, a.lane);
    const from = lanes.get(laneKey(a.edge, a.lane));
    if (from) from.splice(from.indexOf(a), 1);
    const to = lanes.get(laneKey(a.edge, best));
    if (to) to.push(a);
    else lanes.set(laneKey(a.edge, best), [a]);
    a.lane = best;
    a.laneAt = this.time;
    this.moveOver(a, 0);
  }

  /** Turn signal: on through a lane change, and before (and through) a turn or a roundabout exit. */
  private signalOf(a: Agent): number {
    if (a.knocked) return 0;
    if (a.latP < 1 && Math.abs(a.latTo - a.latFrom) > 0.5) return a.latTo > a.latFrom ? 1 : -1;
    const e = this.graph.edges[a.edge];
    if (a.next >= 0 && e.length - a.s < TRAFFIC.signalFrom) {
      const turn = this.turnOf(a.edge, a.next);
      if (e.roundabout && !this.graph.edges[a.next].roundabout) return -1;
      if (Math.abs(turn) > 0.5 && !(e.roundabout && this.graph.edges[a.next].roundabout)) return turn > 2.5 || turn < -2.5 ? 1 : Math.sign(turn);
    }
    if (a.prev >= 0 && a.s < this.blendIn(a.edge)) {
      const turn = this.turnOf(a.prev, a.edge);
      if (Math.abs(turn) > 0.5 && !(this.graph.edges[a.prev].roundabout && e.roundabout)) return turn > 2.5 || turn < -2.5 ? 1 : Math.sign(turn);
    }
    return 0;
  }

  /** The player hit this car: it leaves the flow (the physics moves it now). */
  knock(id: number) {
    const a = this.agents.find((x) => x.id === id);
    if (!a || a.knocked) return;
    a.knocked = true;
    a.v = 0;
    this.drop(a);
  }

  /**
   * Back into the flow after a knock, once the physics has let a car come to rest: onto the
   * lane it's sitting in, if it's facing along it (within 40 degrees), on the clear part of
   * a road with nobody close. It starts where it is (the shift carries how far it is off
   * the lane's center) and eases back onto the lane's center over the next 12 to 20 m.
   * `v`: how fast it's rolling along (m/s). False if there's no lane like that here (it
   * stays knocked).
   */
  rejoin(id: number, x: number, y: number, z: number, heading: number, v = 0): boolean {
    const a = this.agents.find((k) => k.id === id);
    if (!a || !a.knocked) return false;
    if (this.agents.some((o) => o !== a && !o.knocked && hypot2(o.x - x, o.y - y) < 8)) return false;
    // The front axle on the lane: where along it, and how far right of the center line.
    const [fx, fy] = [x + (Math.cos(heading) * a.wb) / 2, y + (Math.sin(heading) * a.wb) / 2];
    let best: { edge: number; s: number; right: number; lane: number; off: number } | null = null;
    for (const { item } of this.graph.grid.query([fx - 6, fy - 6], [fx + 6, fy + 6])) {
      const base = this.graph.edges[item.edge];
      for (const ei of [item.edge, base.twin]) {
        if (ei < 0 || !this.usable[ei]) continue;
        const e = this.graph.edges[ei];
        const i = ei === item.edge ? item.i : e.points.length - 2 - item.i;
        const [p, q] = [e.points[i], e.points[i + 1]];
        const [dx, dy] = [q[0] - p[0], q[1] - p[1]];
        const len = hypot2(dx, dy) || 1;
        if ((dx * Math.cos(heading) + dy * Math.sin(heading)) / len < Math.cos((40 * Math.PI) / 180)) continue;
        const raw = ((fx - p[0]) * dx + (fy - p[1]) * dy) / len;
        // Beside this piece of the road (another piece of it is closer otherwise).
        if (raw < -0.5 || raw > len + 0.5) continue;
        const t = Math.max(0, Math.min(1, raw / len));
        const zHere = e.z[i] + (e.z[i + 1] - e.z[i]) * t;
        if (Math.abs(zHere - z) > 1) continue;
        // Right of the travel direction is (dy, -dx).
        const right = ((fx - p[0]) * dy - (fy - p[1]) * dx) / len;
        const sF = e.acc[i] + t * len;
        for (let lane = 0; lane < e.lanes; lane++) {
          const off = Math.abs(this.offset(ei, lane) - right);
          if (off < 2.5 && (!best || off < best.off)) best = { edge: ei, s: sF - a.wb / 2, right, lane, off };
        }
      }
    }
    if (!best) return false;
    const e = this.graph.edges[best.edge];
    if (this.internal(e) || best.s < e.trimStart + 4 || best.s > e.length - e.trimEnd - TRAFFIC.reserveAt - 4) return false;
    Object.assign(a, { knocked: false, edge: best.edge, s: best.s, lane: best.lane, prev: -1, prevLane: -1, nextLane: -1, v: Math.max(0, v), acc: 0, shiftTo: 0, ringExit: -1, waiting: -1 });
    a.rx = x - (Math.cos(heading) * a.wb) / 2;
    a.ry = y - (Math.sin(heading) * a.wb) / 2;
    a.shift = this.offset(best.edge, best.lane) - best.right;
    a.next = this.chooseNext(best.edge, a);
    a.after = a.next >= 0 ? this.chooseNext(a.next, a) : -1;
    // Only as it drives off: no sliding sideways on the spot.
    this.moveOver(a, 0, false);
    a.latLen = TRAFFIC.latMax;
    this.place(a);
    return true;
  }

  /** Where the physics has a knocked car (map position, heading). */
  moveKnocked(id: number, x: number, y: number, z: number, heading: number) {
    const a = this.agents.find((k) => k.id === id);
    if (!a || !a.knocked) return;
    Object.assign(a, { x, y, z, heading });
  }

  /** Everything gone (leaving the drive). */
  clear() {
    this.agents.length = 0;
    this.holders.clear();
    this.queues.clear();
    this.filled = false;
  }

  // --- Spawning and despawning.

  private despawn(player: Point) {
    for (let i = this.agents.length - 1; i >= 0; i--) {
      const a = this.agents[i];
      const d = hypot2(a.x - player[0], a.y - player[1]);
      // A car whose numbers went bad (a knocked body the physics lost) goes too: it can't be drawn or followed.
      if (!Number.isFinite(d + a.z + a.heading) || d > (a.knocked ? TRAFFIC.knockedGone : TRAFFIC.despawn) || (!a.knocked && a.next < 0 && this.graph.edges[a.edge].length - a.s < a.len / 2 + 2 && a.v < 0.5)) {
        this.drop(a);
        this.agents.splice(i, 1);
      }
    }
  }

  private spawn(player: Point) {
    const min = this.filled ? TRAFFIC.spawnMin : TRAFFIC.firstMin;
    // A few tries per step: the city fills over a couple of seconds, without a hitch.
    for (let tries = 0; tries < 12 && this.agents.length < this.count && this.usableList.length; tries++) {
      const total = this.usableLength[this.usableLength.length - 1];
      const r = this.rand() * total;
      let lo = 0;
      let hi = this.usableLength.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (this.usableLength[mid] < r) lo = mid + 1;
        else hi = mid;
      }
      const ei = this.usableList[lo];
      const e = this.graph.edges[ei];
      // On the clear part of the road: not in a junction polygon, not at a stop line.
      const [from, to] = [e.trimStart + 6, e.length - e.trimEnd - TRAFFIC.reserveAt];
      if (to <= from) continue;
      const s = from + this.rand() * (to - from);
      const lane = Math.floor(this.rand() * e.lanes);
      const at = this.lanePose(ei, s, lane);
      const d = hypot2(at.x - player[0], at.y - player[1]);
      if (d < min || d > TRAFFIC.spawnMax) continue;
      if (this.agents.some((o) => (o.edge === ei && o.lane === lane && Math.abs(o.s - s) < TRAFFIC.spawnRoom) || hypot2(o.x - at.x, o.y - at.y) < 8)) continue;
      const model = this.pick(this.opts.models.map((m) => m.weight));
      const [len, width] = this.opts.models[model].size;
      const v0 = (TRAFFIC.speed[e.cls] ?? 10) * (0.85 + 0.3 * this.rand());
      const wb = len * TRAFFIC.wheelbase;
      const a: Agent = {
        id: this.nextId++,
        edge: ei,
        next: -1,
        after: -1,
        lane,
        nextLane: -1,
        prev: -1,
        prevLane: -1,
        s,
        v: v0 * 0.7,
        acc: 0,
        shift: 0,
        shiftTo: 0,
        latFrom: 0,
        latTo: 0,
        latP: 1,
        latLen: TRAFFIC.latMin,
        latCrawl: true,
        laneAt: this.time,
        calm: 1 + this.rand(),
        signal: 0,
        evadeUntil: -Infinity,
        evadeShift: 0,
        ringExit: -1,
        ringLeft: 0,
        v0,
        len,
        width,
        wb,
        model,
        paint: this.pick(this.opts.paints),
        knocked: false,
        odo: 0,
        held: [],
        waiting: -1,
        waitSince: 0,
        ...at,
        rx: at.x - (Math.cos(at.heading) * wb) / 2,
        ry: at.y - (Math.sin(at.heading) * wb) / 2,
        steer: 0,
        slope: 0,
        path: at.heading,
      };
      a.next = this.chooseNext(ei, a);
      a.after = a.next >= 0 ? this.chooseNext(a.next, a) : -1;
      this.place(a);
      this.agents.push(a);
    }
    if (this.agents.length >= this.count) this.filled = true;
  }

  private pick(weights: number[]): number {
    const total = weights.reduce((s, w) => s + w, 0);
    let r = this.rand() * total;
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i];
      if (r < 0) return i;
    }
    return weights.length - 1;
  }

  // --- Moving along.

  /** Is this road part of a junction (too little of it between the polygons at its ends to wait on)? */
  private internal(e: GraphEdge): boolean {
    return internalEdge(e);
  }

  /** Turn angle (radians, + left) from the end of edge a onto edge b. */
  private turnOf(a: number, b: number): number {
    const [ea, eb] = [this.graph.edges[a], this.graph.edges[b]];
    const [p, q] = [ea.points[ea.points.length - 2], ea.points[ea.points.length - 1]];
    const [r, t] = [eb.points[0], eb.points[1]];
    return wrap(Math.atan2(t[1] - r[1], t[0] - r[0]) - Math.atan2(q[1] - p[1], q[0] - p[0]));
  }

  /**
   * Where a car goes at the end of `edge`: on a roundabout, round the ring to the exit it
   * picked; otherwise straight on more often than turning, avenues over streets, no U-turn
   * unless it's a dead end.
   */
  private chooseNext(edge: number, a?: Agent): number {
    const e = this.graph.edges[edge];
    if (a && e.roundabout) {
      const ring = this.ringOut(e.to);
      if (a.ringExit < 0) this.planExit(a, edge);
      const exits = this.graph.out[e.to].filter((n) => this.usable[n] && !this.graph.edges[n].roundabout && n !== e.twin);
      const take = exits.includes(a.ringExit) ? a.ringExit : a.ringLeft < 0 && exits.length ? exits[0] : -1;
      if (take >= 0 || ring < 0) {
        a.ringExit = -1;
        if (take >= 0) return take;
      } else return ring;
    }
    const options = this.graph.out[e.to].filter((n) => this.usable[n] && n !== e.twin);
    if (!options.length) return e.twin >= 0 && this.usable[e.twin] ? e.twin : -1;
    const weights = options.map((n) => (Math.abs(this.turnOf(edge, n)) < 0.5 ? 3 : 1) * (this.graph.edges[n].cls === 'major' ? 1.5 : 1));
    return options[this.pick(weights)];
  }

  /** The ring road on from a roundabout node (-1 none). */
  private ringOut(node: number): number {
    for (const n of this.graph.out[node]) if (this.usable[n] && this.graph.edges[n].roundabout) return n;
    return -1;
  }

  /**
   * Picks a car's exit from a roundabout as it gets onto the ring at `edge`: any road out
   * of the ring (not back the way it came), the ones carrying on in its direction more
   * often. It may go round `ringSlack` laps past that before it takes any exit.
   */
  private planExit(a: Agent, edge: number) {
    const came = this.graph.edges[a.edge];
    const heading = Math.atan2(came.points[came.points.length - 1][1] - came.points[came.points.length - 2][1], came.points[came.points.length - 1][0] - came.points[came.points.length - 2][0]);
    const options: { exit: number; at: number; weight: number }[] = [];
    let [cur, along, lap] = [edge, 0, 0];
    for (let k = 0; k < 24; k++) {
      const e = this.graph.edges[cur];
      along += e.length;
      for (const n of this.graph.out[e.to]) {
        const x = this.graph.edges[n];
        if (!this.usable[n] || x.roundabout || x.road === came.road) continue;
        const d = Math.atan2(x.points[1][1] - x.points[0][1], x.points[1][0] - x.points[0][0]);
        options.push({ exit: n, at: along, weight: 1 + 2 * Math.max(0, Math.cos(d - heading)) });
      }
      const next = this.ringOut(e.to);
      if (next < 0 || next === edge) {
        lap = along;
        break;
      }
      cur = next;
    }
    if (!options.length) {
      a.ringExit = -1;
      a.ringLeft = 0;
      return;
    }
    const o = options[this.pick(options.map((x) => x.weight))];
    a.ringExit = o.exit;
    a.ringLeft = o.at + TRAFFIC.ringSlack * (lap || o.at);
  }

  private advance(a: Agent) {
    let e = this.graph.edges[a.edge];
    while (a.s > e.length && a.next >= 0) {
      a.s -= e.length;
      // Out of a junction (onto a road that leaves it): count from here how far it's gone past.
      const next = this.graph.edges[a.next];
      if (!this.internal(next)) {
        const h = a.held.find((x) => x.junction === this.group[next.from] && x.passedAt === null);
        // Counted from where the junction polygon ends on the road out.
        if (h) h.passedAt = a.odo - a.s + next.trimStart;
      }
      a.prev = a.edge;
      a.prevLane = a.lane;
      a.edge = a.next;
      e = this.graph.edges[a.edge];
      a.lane = a.nextLane >= 0 ? a.nextLane : this.freeLane(a, e);
      a.nextLane = -1;
      a.next = a.after;
      a.after = a.next >= 0 ? this.chooseNext(a.next, a) : -1;
    }
    if (a.next < 0) a.s = Math.min(a.s, e.length);
  }

  /**
   * The lane a car takes onto a new edge: its own if the edge has it, else the nearest one
   * (by index) with nobody alongside, so two cars from lanes that end don't land in one.
   */
  private freeLane(a: Agent, e: GraphEdge): number {
    const want = Math.min(a.lane, e.lanes - 1);
    const free = (lane: number) => !this.agents.some((o) => o !== a && !o.knocked && o.edge === a.edge && o.lane === lane && Math.abs(o.s - a.s) < (o.len + a.len) / 2 + 2);
    for (let d = 0; d < e.lanes; d++) for (const lane of [want - d, want + d]) if (lane >= 0 && lane < e.lanes && free(lane)) return lane;
    return want;
  }

  /** The nearest car ahead in a's lane (this edge, then the next): [gap bumper to bumper, its speed], or null. */
  private leader(a: Agent, lanes: Map<number, Agent[]>): [number, number] | null {
    const list = lanes.get(laneKey(a.edge, a.lane)) ?? NONE;
    let best: [number, number] | null = null;
    for (const o of list) {
      if (o === a || o.s <= a.s) continue;
      const g = o.s - o.len / 2 - (a.s + a.len / 2);
      if (!best || g < best[0]) best = [g, o.v];
    }
    if (best) return best;
    if (a.next < 0) return null;
    const left = this.graph.edges[a.edge].length - a.s;
    if (left > TRAFFIC.lookAhead) return null;
    const next = this.graph.edges[a.next];
    // Any lane of the next edge: cars merging into it count.
    const mine = this.offset(a.next, a.nextLane >= 0 ? a.nextLane : Math.min(a.lane, next.lanes - 1));
    for (let lane = 0; lane < next.lanes; lane++) {
      for (const o of lanes.get(laneKey(a.next, lane)) ?? NONE) {
        if (Math.abs(this.offset(a.next, lane) - mine) > 2) continue;
        const g = left + o.s - o.len / 2 - a.len / 2;
        if (!best || g < best[0]) best = [g, o.v];
      }
    }
    return best;
  }

  /** Cars by edge and lane, in lists kept between steps (no garbage each step). */
  private laneLists(): Map<number, Agent[]> {
    const m = this.lanes;
    for (const l of m.values()) l.length = 0;
    for (const a of this.agents) {
      if (a.knocked) continue;
      const k = laneKey(a.edge, a.lane);
      const l = m.get(k);
      if (l) l.push(a);
      else m.set(k, [a]);
    }
    return m;
  }

  // --- Junctions.

  /**
   * Can two movements through the same junction go together? Cars following each other along
   * the same path, and cars whose paths through it stay a car's width apart all the way
   * (side by side on an avenue, straight on from opposite sides).
   */
  private compatible(m: Movement, n: Movement): boolean {
    if (m.inEdge === n.inEdge && m.agent.lane === n.agent.lane) return m.outEdge === n.outEdge;
    if (m.path < 0 || n.path < 0) return false;
    const [a, b] = m.path < n.path ? [m.path, n.path] : [n.path, m.path];
    const key = a * 65536 + b;
    let apart = this.apart.get(key);
    if (apart === undefined) {
      const [p, q] = [this.paths[a], this.paths[b]];
      apart = !p.some(([x, y]) => q.some(([u, v]) => (x - u) ** 2 + (y - v) ** 2 < TRAFFIC.pathsApart ** 2));
      this.apart.set(key, apart);
    }
    return apart;
  }
  private readonly paths: Point[][] = [];
  private readonly pathIds = new Map<string, number>();
  private readonly apart = new Map<number, boolean>();

  /** The way a car takes through the junction ahead, as points about 1.5 m apart (`paths`). */
  private pathOf(a: Agent): number {
    if (a.next < 0) return -1;
    const through = this.internal(this.graph.edges[a.next]);
    // A junction with more than one link in a row: it goes alone.
    if (through && (a.after < 0 || this.internal(this.graph.edges[a.after]))) return -1;
    const key = `${a.edge},${a.lane},${a.next},${through ? a.after : ''}`;
    const known = this.pathIds.get(key);
    if (known !== undefined) return known;
    const points: Point[] = [];
    const pose: Pose = { x: 0, y: 0, z: 0, heading: 0, pitch: 0 };
    const add = (p: Pose) => points.push([p.x, p.y]);
    const lane = Math.min(a.lane, this.graph.edges[a.next].lanes - 1);
    const curve = (from: number, l0: number, to: number, l1: number) => { const n = Math.ceil((this.blendOut(from) + this.blendIn(to)) / 1.5); for (let k = 0; k <= n; k++) add(this.curvePose(from, l0, to, l1, k, n, 0, pose)); };
    curve(a.edge, a.lane, a.next, lane);
    if (through) {
      for (let s = this.blendIn(a.next); s < this.graph.edges[a.next].length - this.blendOut(a.next); s += 1.5) add(this.lanePose(a.next, s, lane, 0, pose));
      curve(a.next, lane, a.after, Math.min(lane, this.graph.edges[a.after].lanes - 1));
    }
    this.pathIds.set(key, this.paths.length);
    this.paths.push(points);
    return this.paths.length - 1;
  }

  /** Asks for a junction; true once a holds it. The movement is the road in and the first road out of the junction. */
  private request(a: Agent, junction: number): boolean {
    let out = a.next;
    // Through a short link inside the junction: what counts is where it leaves.
    if (out >= 0 && this.internal(this.graph.edges[out]) && a.after >= 0) out = a.after;
    // Nobody drives into a junction they can't leave: with cars standing right behind it, wait at the line.
    if (out >= 0 && !this.roomBeyond(a, out)) {
      if (a.waiting >= 0) { this.remove(this.queues, a.waiting, a); a.waiting = -1; }
      return false;
    }
    const queue = this.queues.get(junction) ?? [];
    let me = queue.find((m) => m.agent === a);
    if (!me) {
      me = { agent: a, inEdge: a.edge, outEdge: out, path: this.pathOf(a) };
      queue.push(me);
      this.queues.set(junction, queue);
      a.waiting = junction;
      a.waitSince = this.time;
    }
    const holders = this.holders.get(junction) ?? [];
    const earlier = queue.slice(0, queue.indexOf(me));
    if (!holders.every((h) => this.compatible(h, me)) || !earlier.every((w) => this.compatible(w, me))) return false;
    this.remove(this.queues, junction, a);
    holders.push(me);
    this.holders.set(junction, holders);
    a.waiting = -1;
    return true;
  }

  /** Is there a car's length free on the road out, or are the cars there moving on? */
  private roomBeyond(a: Agent, out: number): boolean {
    const e = this.graph.edges[out];
    for (const o of this.agents) if (o !== a && !o.knocked && o.edge === out && o.v < 1 && o.s - o.len / 2 - e.trimStart < a.len + 1 && Math.abs(this.offset(out, o.lane) - this.offset(out, Math.min(a.lane, e.lanes - 1))) < 2) return false;
    return true;
  }

  /** Lets go of junctions cars are clear of: out of them by their length and a margin, or standing with their tail out of it. */
  private release() {
    for (const a of this.agents) {
      for (let k = a.held.length - 1; k >= 0; k--) {
        const h = a.held[k];
        if (h.passedAt === null) continue;
        const past = a.odo - h.passedAt;
        if (past <= a.len + TRAFFIC.releasePast && !(a.v < 0.5 && past > a.len / 2 + 0.3)) continue;
        a.held.splice(k, 1);
        this.remove(this.holders, h.junction, a);
      }
    }
  }

  /** Takes a car's movement out of one node's list (holders or queue), dropping the list once it's empty. */
  private remove(lists: Map<number, Movement[]>, node: number, a: Agent) {
    const list = lists.get(node);
    if (!list) return;
    const i = list.findIndex((m) => m.agent === a);
    if (i >= 0) list.splice(i, 1);
    if (!list.length) lists.delete(node);
  }

  /** Takes a car out of every queue and node. */
  private drop(a: Agent) {
    for (const h of a.held) this.remove(this.holders, h.junction, a);
    if (a.waiting >= 0) this.remove(this.queues, a.waiting, a);
    a.held.length = 0;
    a.waiting = -1;
  }

  // --- Poses.

  /** A lane's center line offset on an edge (m, + right), inside the room parked cars leave. */
  private offset(edge: number, lane: number): number {
    const at = this.places[edge];
    return at[Math.min(lane, at.length - 1)];
  }

  /** Where the curve out of an edge starts (m before its end), and where the curve into it ends (m after its start). */
  private blendOut(edge: number): number {
    const e = this.graph.edges[edge];
    return Math.min(e.roundabout ? TRAFFIC.ringBlend : Math.max(e.trimEnd, TRAFFIC.blend), e.length * TRAFFIC.blendShare);
  }
  private blendIn(edge: number): number {
    const e = this.graph.edges[edge];
    return Math.min(e.roundabout ? TRAFFIC.ringBlend : Math.max(e.trimStart, TRAFFIC.blend), e.length * TRAFFIC.blendShare);
  }

  /** The lane on the next edge, picked where the curve into it starts: its own if free, so two cars don't curve into one lane together. */
  private pickNextLane(a: Agent) {
    if (a.knocked || a.next < 0 || a.nextLane >= 0) return;
    const e = this.graph.edges[a.edge];
    // Picked before the front axle gets to the curve (the front follows the path).
    if (a.s + a.wb / 2 + 1 < e.length - this.blendOut(a.edge)) return;
    const next = this.graph.edges[a.next];
    const want = Math.min(a.lane, next.lanes - 1);
    const taken = (lane: number) =>
      this.agents.some((o) => o !== a && !o.knocked && ((o.next === a.next && o.nextLane === lane && o.edge !== a.edge) ||
        // Its own lane is full: not into the one beside it when a car there is right with it or coming up.
        (lane !== want && o.edge === a.edge && o.next === a.next && o.lane !== a.lane && (o.nextLane >= 0 ? o.nextLane : Math.min(o.lane, next.lanes - 1)) === lane && o.s > a.s - 30) ||
        (o.edge === a.next && o.lane === lane && o.s < this.blendIn(a.next) + o.len)));
    a.nextLane = want;
    for (let d = 0; d < next.lanes; d++)
      for (const lane of [want - d, want + d])
        if (lane >= 0 && lane < next.lanes && !taken(lane)) {
          a.nextLane = lane;
          return;
        }
  }

  /** The point `s` meters along an edge's center line, and the index of its piece, into `out`. */
  private centerAt(e: GraphEdge, s: number, out: Center): Center {
    let i = 0;
    while (i < e.points.length - 2 && e.acc[i + 1] < s) i++;
    const [p, q] = [e.points[i], e.points[i + 1]];
    const t = Math.max(0, Math.min(1, (s - e.acc[i]) / (e.acc[i + 1] - e.acc[i] || 1)));
    out.x = p[0] + (q[0] - p[0]) * t;
    out.y = p[1] + (q[1] - p[1]) * t;
    out.z = e.z[i] + (e.z[i + 1] - e.z[i]) * t;
    out.i = i;
    return out;
  }

  /** On a lane, `s` meters along an edge (moved `shift` m left of it), into `out`: the heading follows the lane over `smooth` meters either way, so bends don't snap. */
  private lanePose(edge: number, s: number, lane: number, shift = 0, out: Pose = { x: 0, y: 0, z: 0, heading: 0, pitch: 0 }): Pose {
    const e = this.graph.edges[edge];
    const c = this.centerAt(e, s, AT);
    const b = this.centerAt(e, Math.max(0, s - TRAFFIC.smooth), BEHIND);
    const f = this.centerAt(e, Math.min(e.length, s + TRAFFIC.smooth), AHEAD);
    const [p, q] = [e.points[c.i], e.points[c.i + 1]];
    const heading = hypot2(f.x - b.x, f.y - b.y) > 0.01 ? Math.atan2(f.y - b.y, f.x - b.x) : Math.atan2(q[1] - p[1], q[0] - p[0]);
    const off = this.offset(edge, lane) - shift;
    out.x = c.x + Math.sin(heading) * off;
    out.y = c.y - Math.cos(heading) * off;
    out.z = c.z;
    out.heading = heading;
    out.pitch = Math.atan2(e.z[c.i + 1] - e.z[c.i], e.acc[c.i + 1] - e.acc[c.i] || 1);
    return out;
  }

  /**
   * Through a connection: from the lane on `from` where its curve starts to the lane on `to`
   * where its curve ends, a cubic leaving and arriving along the lanes. `d` meters into it of
   * `total`, spread evenly along the curve's length. Into `out`.
   */
  private curvePose(from: number, fromLane: number, to: number, toLane: number, d: number, total: number, shift: number, out: Pose): Pose {
    const p0 = this.lanePose(from, this.graph.edges[from].length - this.blendOut(from), fromLane, shift, START);
    const p3 = this.lanePose(to, this.blendIn(to), toLane, shift, END);
    // Control points along each lane: about a circle's for a right angle, and enough to swing round on a U-turn.
    const span = hypot2(p3.x - p0.x, p3.y - p0.y);
    // U-turns (the lanes face apart): a wide half loop, not a hairpin.
    const k = Math.cos(p3.heading - p0.heading) < -0.7 ? span * 0.67 + TRAFFIC.uturnSwing : Math.max(1.5, span * 0.38);
    const [c1x, c1y] = [p0.x + Math.cos(p0.heading) * k, p0.y + Math.sin(p0.heading) * k];
    const [c2x, c2y] = [p3.x - Math.cos(p3.heading) * k, p3.y - Math.sin(p3.heading) * k];
    const bx = (t: number) => {
      const u = 1 - t;
      return u * u * u * p0.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * p3.x;
    };
    const by = (t: number) => {
      const u = 1 - t;
      return u * u * u * p0.y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * p3.y;
    };
    // Even pace: the curve's length in a few pieces, then where the share `d / total` of it falls.
    const N = 12;
    const lengths = CURVE_LENGTHS;
    let [px, py] = [p0.x, p0.y];
    lengths[0] = 0;
    for (let i = 1; i <= N; i++) {
      const [x, y] = [bx(i / N), by(i / N)];
      lengths[i] = lengths[i - 1] + hypot2(x - px, y - py);
      [px, py] = [x, y];
    }
    const share = Math.max(0, Math.min(1, d / total));
    const want = share * lengths[N];
    let i = 1;
    while (i < N && lengths[i] < want) i++;
    const t = (i - 1 + (want - lengths[i - 1]) / (lengths[i] - lengths[i - 1] || 1)) / N;
    const u = 1 - t;
    const dx = 3 * u * u * (c1x - p0.x) + 6 * u * t * (c2x - c1x) + 3 * t * t * (p3.x - c2x);
    const dy = 3 * u * u * (c1y - p0.y) + 6 * u * t * (c2y - c1y) + 3 * t * t * (p3.y - c2y);
    out.x = bx(t);
    out.y = by(t);
    out.z = p0.z + (p3.z - p0.z) * share;
    out.heading = hypot2(dx, dy) > 1e-6 ? Math.atan2(dy, dx) : p0.heading;
    out.pitch = Math.atan2(p3.z - p0.z, lengths[N] || 1);
    return out;
  }

  /**
   * The path `d` meters from the start of the car's edge (past its end: on into the next
   * one): on a curve between edges, or on a lane. Into `out`.
   */
  private pathAt(a: Agent, d: number, out: Pose): Pose {
    const e = this.graph.edges[a.edge];
    const blend = this.blendOut(a.edge);
    if (a.next >= 0 && d > e.length - blend) {
      const lane = a.nextLane >= 0 ? a.nextLane : Math.min(a.lane, this.graph.edges[a.next].lanes - 1);
      const into = this.blendIn(a.next);
      const past = d - (e.length - blend);
      if (past <= blend + into) return this.curvePose(a.edge, a.lane, a.next, lane, past, blend + into, a.shift, out);
      return this.lanePose(a.next, Math.min(d - e.length, this.graph.edges[a.next].length), lane, a.shift, out);
    }
    const into = a.prev >= 0 ? this.blendIn(a.edge) : 0;
    if (d < into) {
      const before = this.blendOut(a.prev);
      return this.curvePose(a.prev, a.prevLane, a.edge, a.lane, before + d, before + into, a.shift, out);
    }
    return this.lanePose(a.edge, Math.min(d, e.length), a.lane, a.shift, out);
  }

  /**
   * The car's pose, as a bicycle: the front axle on the path half a wheelbase ahead of the
   * car's place on it, the rear axle dragged after it (a tractrix: it moves toward the
   * front axle, keeping the wheelbase). The body points from rear to front, so it turns
   * with the turning radius instead of spinning about its middle, and the front wheels'
   * angle is the way the front axle goes (the path's direction there, turned by a sideways
   * move) against the body's.
   */
  private place(a: Agent) {
    const f = this.pathAt(a, a.s + a.wb / 2, FRONT);
    let [dx, dy] = [f.x - a.rx, f.y - a.ry];
    const l = hypot2(dx, dy);
    if (l < 1e-6) [dx, dy] = [Math.cos(f.heading), Math.sin(f.heading)];
    else [dx, dy] = [dx / l, dy / l];
    a.rx = f.x - dx * a.wb;
    a.ry = f.y - dy * a.wb;
    a.heading = Math.atan2(dy, dx);
    a.x = f.x - (dx * a.wb) / 2;
    a.y = f.y - (dy * a.wb) / 2;
    a.pitch = f.pitch;
    a.z = f.z - Math.sin(f.pitch) * (a.wb / 2);
    // The front wheels point the way the front axle goes: along the lane, turned by a sideways move.
    a.steer = wrap(f.heading + Math.max(-TRAFFIC.steerMax, Math.min(TRAFFIC.steerMax, Math.atan(a.slope))) - a.heading);
    a.path = f.heading;
  }
}

interface Center {
  x: number;
  y: number;
  z: number;
  i: number;
}

/** Scratch space for the poses (no garbage each step). */
const [AT, BEHIND, AHEAD]: Center[] = [0, 1, 2].map(() => ({ x: 0, y: 0, z: 0, i: 0 }));
const [START, END, FRONT]: Pose[] = [0, 1, 2].map(() => ({ x: 0, y: 0, z: 0, heading: 0, pitch: 0 }));
/** An S-curve from 0 to 1 that starts and ends with no sideways speed or acceleration. */
const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const CURVE_LENGTHS = new Float64Array(13);
const NONE: Agent[] = [];
/** A key for an edge's lane (fewer than 16 lanes). */
const laneKey = (edge: number, lane: number) => edge * 16 + lane;

/**
 * One-way carriageways mapped wider than the gap to the other carriageway beside them
 * (a divided avenue whose halves overlap near a junction, 38th Street at 10th Avenue):
 * the room on the side toward oncoming traffic is cut to this carriageway's share of the
 * distance between the two center lines (by their widths), so cars going opposite ways
 * don't drive through each other. Never below what keeps the lanes `laneMin` wide.
 * Changes `room` (per edge, [left, right] in its direction of travel) in place.
 */
export function oncomingRoom(graph: RoadGraph, room: [number, number][]) {
  graph.edges.forEach((e, i) => {
    if (!e.oneway) return;
    let left = room[i][0];
    for (let k = 0; k + 1 < e.points.length; k++) {
      const [a, b] = [e.points[k], e.points[k + 1]];
      const len = hypot2(b[0] - a[0], b[1] - a[1]);
      if (len < 0.01) continue;
      const [ux, uy] = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
      for (let t = 0; t <= len; t += 4) {
        const p: Point = [a[0] + ux * Math.min(t, len), a[1] + uy * Math.min(t, len)];
        const reach = e.w / 2 + 12;
        for (const { item } of graph.grid.query([p[0] - reach, p[1] - reach], [p[0] + reach, p[1] + reach])) {
          const o = graph.edges[item.edge];
          if (o.road === e.road || Math.abs(o.z[item.i] - e.z[k]) > 1) continue;
          const [c, d] = [o.points[item.i], o.points[item.i + 1]];
          const ol = hypot2(d[0] - c[0], d[1] - c[1]);
          if (ol < 0.01) continue;
          // Running the other way (this grid holds each road's forward edge; a two-way road runs both ways).
          const dot = ((d[0] - c[0]) * ux + (d[1] - c[1]) * uy) / ol;
          if (dot > -0.8 && (o.oneway || dot < 0.8)) continue;
          const s = Math.max(0, Math.min(1, ((p[0] - c[0]) * (d[0] - c[0]) + (p[1] - c[1]) * (d[1] - c[1])) / (ol * ol)));
          const [qx, qy] = [c[0] + (d[0] - c[0]) * s, c[1] + (d[1] - c[1]) * s];
          // Left of the travel direction is (-uy, ux).
          const across = (qx - p[0]) * -uy + (qy - p[1]) * ux;
          // Only beside it (not off past an end of the segment), on the left, and overlapping.
          if (s <= 0 || s >= 1 || across <= 0 || across >= (e.w + o.w) / 2) continue;
          left = Math.min(left, (across * e.w) / (e.w + o.w));
        }
      }
    }
    const right = room[i][1];
    room[i][0] = Math.max(left, Math.min(room[i][0], TRAFFIC.laneMin * e.lanes - right));
  });
}

/**
 * How far each road is clear of parked cars either side of its center line (m, left and
 * right of the road's own direction): the gap to the nearest parked car's side. Only roads
 * with parked cars along them are in it.
 */
export function parkingRoom(roads: { points: Point[]; w: number; cls: string; z?: number[] }[], parked: { p: Point }[]): Map<number, [number, number]> {
  const out = new Map<number, [number, number]>();
  forParkedAlong(roads, parked, (ri, signed) => {
    const r = roads[ri];
    const room = out.get(ri) ?? [r.w / 2, r.w / 2];
    // Right of the road's direction is positive.
    if (signed > 0) room[1] = Math.max(0, Math.min(room[1], signed - TRAFFIC.parkedHalf - TRAFFIC.parkedRoom));
    else room[0] = Math.max(0, Math.min(room[0], -signed - TRAFFIC.parkedHalf - TRAFFIC.parkedRoom));
    out.set(ri, room);
  });
  // A ramp's side that reaches over a street beside it takes room too, where it's too low to drive under.
  const sides: { p: Point }[] = [];
  for (const r of roads) if (r.z) for (let i = 0; i + 1 < r.points.length; i++) {
    const [a, b] = [r.points[i], r.points[i + 1]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    for (let t = 0; t < len; t += 3) {
      const z = r.z[i] + ((r.z[i + 1] - r.z[i]) * t) / len;
      if (z < 0.4 || z > 2.8) continue;
      for (const o of [r.w / 2, -r.w / 2]) sides.push({ p: [a[0] + ((b[0] - a[0]) * t - (b[1] - a[1]) * o) / len, a[1] + ((b[1] - a[1]) * t + (b[0] - a[0]) * o) / len] });
    }
  }
  forParkedAlong(roads.map((r) => (r.z ? { ...r, cls: 'path' } : r)), sides, (ri, signed) => {
    const r = roads[ri];
    if (Math.abs(signed) > r.w / 2 - 0.2 || Math.abs(signed) < r.w * 0.12) return;
    const room = out.get(ri) ?? [r.w / 2, r.w / 2];
    if (signed > 0) room[1] = Math.min(room[1], signed - 0.2);
    else room[0] = Math.min(room[0], -signed - 0.2);
    out.set(ri, room);
  });
  return out;
}

/** Map road indices with parked cars along them (a parked car within its half width plus a bit of its center line). */
export function roadsWithParking(roads: { points: Point[]; w: number; cls: string }[], parked: { p: Point }[]): Set<number> {
  const out = new Set<number>();
  forParkedAlong(roads, parked, (ri) => out.add(ri));
  return out;
}

/** Each parked car along each road (within its half width plus a bit of the center line), with its signed distance from it (+ right of the road's direction). */
function forParkedAlong(roads: { points: Point[]; w: number; cls: string }[], parked: { p: Point }[], each: (road: number, signed: number) => void) {
  if (!parked.length) return;
  const cell = 40;
  const grid = new Map<string, number[]>();
  parked.forEach((c, i) => {
    const k = `${Math.floor(c.p[0] / cell)},${Math.floor(c.p[1] / cell)}`;
    grid.set(k, [...(grid.get(k) ?? []), i]);
  });
  roads.forEach((r, ri) => {
    if (r.cls === 'path') return;
    const seen = new Set<number>();
    for (let i = 0; i + 1 < r.points.length; i++) {
      const [a, b] = [r.points[i], r.points[i + 1]];
      const [x0, x1] = [Math.floor(Math.min(a[0], b[0]) / cell) - 1, Math.floor(Math.max(a[0], b[0]) / cell) + 1];
      const [y0, y1] = [Math.floor(Math.min(a[1], b[1]) / cell) - 1, Math.floor(Math.max(a[1], b[1]) / cell) + 1];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const len = hypot2(dx, dy) || 1;
      for (let gx = x0; gx <= x1; gx++)
        for (let gy = y0; gy <= y1; gy++)
          for (const ci of grid.get(`${gx},${gy}`) ?? []) {
            if (seen.has(ci)) continue;
            const p = parked[ci].p;
            const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (len * len);
            if (t < 0 || t > 1) continue;
            // Right of (dx, dy) is (dy, -dx).
            const signed = ((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / len;
            if (Math.abs(signed) < r.w / 2 + 0.5) {
              seen.add(ci);
              each(ri, signed);
            }
          }
    }
  });
}
