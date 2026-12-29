/**
 * The game around the driving: the saved wallet and progress, the run in play, and the
 * GPS route on the minimap. Plain TypeScript (no rendering): the HUD and menus subscribe
 * to it, the drive steps it once per frame with what the car is doing (`tick`), and it
 * asks the drive to move the car through `teleport`.
 *
 * The road graph, its landmarks and the places are built on first use (about 100 ms on
 * a desktop), when the tablet opens or a route is first asked for.
 */
import { curbFinder } from '../car/curbSpot';
import type { MapData, Point } from '../map/types';
import { anchorPose, buildRoadGraph, snap, type Anchor, type RoadGraph } from '../routing/graph';
import { pointOnRoute, progressOnRoute, Router, type Route } from '../routing/route';

/** How far right of a road's middle a patrol drives (m): about a lane. */
const PATROL_LANE = 1.8;

/** A route moved `off` m to the right of the way it goes (the right-hand lane). */
function keepRight(route: Route, off: number): Route {
  const pts = route.points;
  const points: Point[] = pts.map((p, i) => {
    const [a, b] = [pts[Math.max(0, i - 1)], pts[Math.min(pts.length - 1, i + 1)]];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const l = Math.hypot(dx, dy) || 1;
    return [p[0] + (dy / l) * off, p[1] - (dx / l) * off];
  });
  const acc = [0];
  for (let i = 1; i < points.length; i++) acc.push(acc[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  return { ...route, points, acc, length: acc[acc.length - 1] };
}
import { targetTime } from './cargo';
import { playableRuns, resolvePlaces, type Place, type RunDef } from './events';
import { lastCheckpoint, newRun, startCountdown, stepRun, type CarSignals, type Checkpoint, type RunState } from './run';
import { buyCar, creditGetaway, creditRun, loadSave, payFine, recordChase, writeSave, type Save, type SaveStorage } from './save';
import { Signals } from '../traffic/signals';
import { streetNameLookup } from '../geometry/mapView';
import { stopSignEdges, ViolationWatch, VIOLATIONS, type Violation, type ViolationKind } from '../kamote/violations';
import { addDisabled, addViolation, atLevel, caught, CHASE, fineFor, newChase, payoutFor, stepChase, total, violationCount, type ChaseEvent, type ChaseState, type PlayerSpot } from '../kamote/chase';
import { newLayLow, stepLayLow, unseenViolation, LAY_LOW, type LayLow } from '../kamote/layLow';
import { PURSUIT, roadGuess, travelling, type Spot } from '../kamote/pursuit';
import { searchSpot, Units, type UnitReport } from '../kamote/units';
import { SLOW, slowMotion } from '../kamote/takedowns';
import { Hideouts } from '../kamote/hideouts';
import { SightLines } from '../kamote/sightLines';
import type { Director } from '../kamote/ai/director';
import { decksOf, deckRoads } from '../geometry/parkingDecks';

/** Where to put the car: map position, heading (radians counter-clockwise from east), height of the road (m). */
export interface Pose {
  p: Point;
  heading: number;
  z: number;
}

export interface Gps {
  route: Route;
  /** How far along the route the car is (m). */
  s: number;
  target: Point;
  kind: 'pickup' | 'dropoff';
}

export const GPS = {
  /** Re-plan once the car has been this far (m) off the route for `offFor` seconds. */
  off: 25,
  offFor: 1.2,
  /** Checkpoints every this many meters along a run's route, none in its last `checkpointEnd` m. */
  checkpointEvery: 400,
  checkpointEnd: 150,
};

/** A cop car the drive has on the road (kamote/units.ts): where it is, whether it sees the player, how close it is (m, center to center). */
export interface CopSighting {
  id: number;
  p: Point;
  seen: boolean;
  distance: number;
  /** In the camera's view, buildings aside (left out: it may be). */
  onScreen?: boolean;
}

/**
 * What the car reports each frame: the run's signals plus where it points and how high it
 * is, street furniture knocked over and hits on cops and other cars so far, and the cop cars on the road.
 */
export interface CarState extends CarSignals {
  heading: number;
  height: number;
  damage?: number;
  copHits?: number;
  /** Hits on traffic and parked cars so far, the player's doing (kamote/violations.ts reckless driving). */
  carHits?: number;
  /** The camera is turned to look back. */
  looksBack?: boolean;
  cops?: CopSighting[];
  /** Cop cars the drive found disabled since the last frame (unit ids): flipped over, or slammed into something (kamote/takedowns.ts). */
  disabled?: number[];
}

/** Seconds a violation's toast stays up, and the most shown at once. */
export const TOAST = { time: 2.5, most: 3 };

/** Seconds a crash's "-12% CARGO" shows, and the least lost at once (percent points) that does. */
export const CARGO_HIT = { time: 1, least: 1 };

/** Seconds the ALERT LEVEL warning, the AMBUSH AHEAD warning and the UNIT DISABLED banner stay up; idle units waiting near a drop-off once the cops are alerted. */
export const KAMOTE_HUD = { alertUp: 2.6, ambush: 3, disabled: 2.5, nearDropoff: 3 };

/** The garage's place in events.json. */
const GARAGE = 'garage';

/** A parking deck hideout for KamoteCam: its name, floors, an entrance, and the way there by road. */
export interface HideoutWay {
  name: string;
  floors: number;
  p: Point;
  route: Route | null;
  meters: number;
}

/** How a chase ended, for its result: the fine or the payout, the wallet before and after, where, the citation number, a new best getaway. */
export interface ChaseEnd {
  fine: number | null;
  payout: ReturnType<typeof payoutFor> | null;
  before: number;
  after: number;
  where: string;
  number: number;
  best: boolean;
}

export class GameSession {
  save: Save;
  run: RunState | null = null;
  gps: Gps | null = null;
  /** A short banner ("GO!", "CHECKPOINT") and until when (game clock, s). */
  flash: { text: string; until: number } | null = null;
  /** Cargo lost at once to a crash (percent points), for a moment on the HUD: until when (game clock). */
  cargoHit: { key: number; lost: number; until: number } | null = null;
  /** Bumped on every change the UI shows. */
  version = 0;
  /** Seconds of driving so far (paused time doesn't count). */
  clock = 0;
  /** Moves the car (set by the drive, `setTeleport`). */
  teleport: (pose: Pose) => void = () => {};
  /**
   * Kamote Mode's violation watch (kamote/violations.ts): on, as the cops watch the roads.
   * Toasts show for the violations that count (a cop saw it, during a run, while alerted);
   * `allToasts` (`?debug`) shows every one.
   */
  watchViolations = true;
  allToasts = false;
  /** The violations seen this session, and the toasts showing (text, what it adds to the alert level, a note, until when on the game clock). */
  readonly violations: Violation[] = [];
  toasts: { key: number; text: string; points: number; note?: string; until: number }[] = [];
  /** Kamote Mode's chase (kamote/chase.ts), if one is on or just ended; `chaseId` counts them. */
  chase: ChaseState | null = null;
  chaseId = 0;
  /** How the last chase ended (set when it does, for its result). */
  chaseEnd: ChaseEnd | null = null;
  /** The ALERT LEVEL warning (the level, until when on the game clock), and the AMBUSH AHEAD warning (until when). */
  alertUp: { level: number; until: number } | null = null;
  ambushUntil = 0;
  /** Level 5's rammer about to hit the player, or it just has: shown in slow motion, for how long so far (s, real time), before the chase's result. */
  crash: { hit: boolean; time: number } | null = null;
  /** The UNIT DISABLED note: until when (game clock). */
  disabledUntil = 0;
  /** What the cops do together in a chase (kamote/ai/director.ts): the drive tells it when a cop's move starts and lands. */
  get director(): Director {
    return this.units.director;
  }
  /** The chase's roadblocks as last drawn (kamote/units.ts `roadblockVersion`). */
  private roadblockVersion = 0;
  /** The chase's units count went up (1) or down (-1) last, for the HUD's pop; 0 at a chase's start. */
  unitsChange = 0;
  /** COPS ALERTED after a run with violations: the LAY LOW bar. */
  layLow: LayLow | null = null;

  setTeleport(fn: (pose: Pose) => void) {
    this.teleport = fn;
  }

  private map: MapData | null = null;
  private built: { graph: RoadGraph; router: Router; places: Map<string, Place>; runs: RunDef[] } | null = null;
  private lights: Signals | null = null;
  private copRoads: Router | null = null;
  private plans = new Map<string, { route: Route; target: number } | null>();
  private readonly listeners = new Set<() => void>();
  private readonly storage: SaveStorage | null | undefined;
  private offRoute = 0;
  private lastCar: CarState | null = null;
  private watch: ViolationWatch | null = null;
  private toastKey = 0;
  private force: Units | null = null;
  private hide: Hideouts | null = null;
  private forceVersion = -1;
  private unitsShown = 0;
  private streets: ((p: Point, raised?: boolean, heading?: number) => string | undefined) | null = null;
  /** Violations so far during the run in play (cops are off then; they count once it's delivered). */
  runViolations = 0;

  constructor(storage?: SaveStorage | null) {
    this.storage = storage;
    this.save = storage === undefined ? loadSave() : loadSave(storage);
  }

  setMap(map: MapData) {
    if (map === this.map) return;
    this.map = map;
    this.built = null;
    this.lights = null;
    this.copRoads = null;
    this.watch = null;
    this.force = null;
    this.hide = null;
    this.streets = null;
    this.plans.clear();
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };

  getVersion = () => this.version;

  private changed() {
    this.version++;
    for (const fn of this.listeners) fn();
  }

  private get world() {
    if (!this.built) {
      if (!this.map) throw new Error('GameSession: no map yet');
      const graph = buildRoadGraph(this.map);
      const router = new Router(graph);
      const places = resolvePlaces(this.map, graph, undefined, curbFinder(this.map));
      this.built = { graph, router, places, runs: playableRuns(places) };
    }
    return this.built;
  }

  /** Where the car was last seen (map space), or null before the first frame. */
  get lastCarPosition(): Point | null {
    return this.lastCar ? [this.lastCar.p[0], this.lastCar.p[1]] : null;
  }

  get ready(): boolean {
    return this.map !== null;
  }

  /** The road graph (built on first use): routes, and the traffic. */
  get graph(): RoadGraph {
    return this.world.graph;
  }

  /** The intersections' traffic signals (built on first use with the road graph): the traffic obeys them, the lights show them. */
  get signals(): Signals {
    this.lights ??= new Signals(this.graph, this.map?.dressing ?? []);
    return this.lights;
  }

  get runs(): RunDef[] {
    return this.world.runs;
  }

  place(id: string): Place | undefined {
    return this.world.places.get(id);
  }

  updateSave(change: (s: Save) => Save) {
    const next = change(this.save);
    if (next === this.save) return;
    this.save = next;
    if (this.storage === undefined) writeSave(next);
    else writeSave(next, this.storage);
    this.changed();
  }

  buy(carId: string) {
    this.updateSave((s) => buyCar(s, carId));
  }

  /** A run's planned route (pickup to drop-off) and target time, or null if there's no way. */
  plan(runId: string): { route: Route; target: number } | null {
    if (!this.plans.has(runId)) {
      const def = this.runs.find((r) => r.id === runId);
      const [a, b] = def ? [this.place(def.from), this.place(def.to)] : [];
      const route = a && b ? this.world.router.route(a.anchor, b.anchor) : null;
      this.plans.set(runId, route && { route, target: targetTime(route.time) });
    }
    return this.plans.get(runId) ?? null;
  }

  /** A route from the car (or wherever it last was) to an anchor. */
  private routeFromCar(to: Anchor): Route | null {
    const car = this.lastCar;
    if (!car) return null;
    const from = snap(this.world.graph, car.p, { heading: car.heading, z: car.height, reach: 120 });
    return from ? this.world.router.route(from, to) : null;
  }

  /** The route from where the car is to a run's pickup (for the menu's preview), if known. */
  routeToPickup(runId: string): Route | null {
    const def = this.runs.find((r) => r.id === runId);
    const pickup = def && this.place(def.from);
    return pickup ? this.routeFromCar(pickup.anchor) : null;
  }

  private startRun(runId: string, atPickup: boolean): boolean {
    const def = this.runs.find((r) => r.id === runId);
    const plan = this.plan(runId);
    const [a, b] = def ? [this.place(def.from), this.place(def.to)] : [];
    if (!def || !plan || !a || !b) return false;
    const checkpoints: Checkpoint[] = [];
    for (let s = GPS.checkpointEvery; s < plan.route.length - GPS.checkpointEnd; s += GPS.checkpointEvery) checkpoints.push(pointOnRoute(plan.route, s));
    this.run = newRun(def, { pickup: a.p, dropoff: b.p, pickupHeading: a.heading, dropoffHeading: b.heading, meters: plan.route.length, target: plan.target, checkpoints, atPickup });
    return true;
  }

  /** Builds what the first chase needs (the cops' roads and force), while the drive is still loading: left to the moment a cop sees the player, it stopped the game for up to a second on a phone. */
  prepareChase() {
    if (this.map) void [this.copRouter, this.units, this.hideouts];
  }

  /**
   * The cops' roads (built on first use, `prepareChase`): one-ways both ways, the wrong way costing
   * `PURSUIT.againstOneWay` times as long; and into the parking decks, up their ramps.
   */
  private get copRouter(): Router {
    if (!this.copRoads) {
      const map = this.map!;
      const inside = decksOf(map).flatMap((d) => deckRoads(d, map.roads));
      this.copRoads = new Router(buildRoadGraph({ ...map, roads: [...map.roads, ...inside] }, { againstOneWay: PURSUIT.againstOneWay }));
    }
    return this.copRoads;
  }

  /**
   * The parking decks' hiding bays show (and hiding in one counts) only while it helps:
   * during a chase's COOLDOWN (the cops searching) and while the cops are alerted (LAY LOW).
   */
  get baysShown(): boolean {
    return (this.chasing && (this.chase?.cooling ?? false)) || this.layLow !== null;
  }

  /** Parked in a lit bay while the bays show: COOLDOWN and LAY LOW run faster, the car's lights go off. */
  get hiding(): boolean {
    return this.baysShown && (this.hide?.hiding ?? false);
  }

  /** The parking decks' hiding bays (kamote/hideouts.ts): which are lit, and whether the player is in one. Null before the map. */
  get hideouts(): Hideouts | null {
    if (!this.map) return null;
    this.hide ??= new Hideouts(decksOf(this.map));
    return this.hide;
  }

  /**
   * A cop's route to where it's going (the player, or where it last saw the player), or
   * null if either is off the network or there's no way. On the cops' roads, which go
   * against one-ways like a kamote does. To that spot either way along its road,
   * whichever the cop reaches first (heading for the player's direction only had it drive
   * round the block to come up behind a player it was facing), and turning round where it
   * is if that's quicker: a cop's U-turn costs `PURSUIT.uturn` s, not the routes' 30.
   */
  copRoute(cop: Pose, target: Pose): Route | null {
    const router = this.copRouter;
    const g = router.graph;
    const a = snap(g, cop.p, { heading: cop.heading, z: cop.z, reach: 60 });
    const b = snap(g, target.p, { heading: target.heading, z: target.z, reach: 60 });
    if (!a || !b) return null;
    const flip = (x: Anchor): Anchor | null => (g.edges[x.edge].twin >= 0 ? { edge: g.edges[x.edge].twin, s: g.edges[x.edge].length - x.s } : null);
    const froms: { at: Anchor; extra: number }[] = [{ at: a, extra: 0 }];
    const back = flip(a);
    if (back) froms.push({ at: back, extra: PURSUIT.uturn });
    const tos = [b, flip(b)].filter((x): x is Anchor => x !== null);
    let best: Route | null = null;
    let bestTime = Infinity;
    for (const f of froms) {
      for (const t of tos) {
        const r = router.route(f.at, t);
        if (r && r.time + f.extra < bestTime) [best, bestTime] = [r, r.time + f.extra];
      }
    }
    return best;
  }

  /**
   * The cops (kamote/units.ts), made on first use with the road graph: the drive draws a
   * cop car for each live unit (scene/Cops.tsx).
   */
  get units(): Units {
    this.force ??= new Units(this.graph, Math.random, (this.map?.parked ?? []).map((c) => c.p), this.map ? new SightLines(this.map.buildings) : null);
    return this.force;
  }

  /**
   * A patrol's route to its next stop: by the rules (the GPS's roads, one-ways kept),
   * moved over to the right-hand lane. Null if there's no way.
   */
  patrolRoute(from: Pose, to: Pose): Route | null {
    const g = this.world.graph;
    const a = snap(g, from.p, { heading: from.heading, z: from.z, reach: 60 });
    const b = snap(g, to.p, { heading: to.heading, z: to.z, reach: 60 });
    const route = a && b ? this.world.router.route(a, b) : null;
    return route && keepRight(route, PATROL_LANE);
  }

  /** Where the cops look for a player they've lost (backup comes in round it): on down the road from where they were last seen (kamote/pursuit.ts `roadGuess`). */
  private searchCenter(): Point | null {
    const c = this.chase;
    if (!c?.lastSeen || !this.map) return null;
    return c.seen ? c.lastSeen.p : roadGuess(this.graph, c.lastSeen, c.unseen).p;
  }

  /** A spot on the roads round where the player was last seen, for a searching cop. */
  searchSpot(center: Point, near: number, far: number, heading?: number): Spot | null {
    return searchSpot(this.graph, center, near, far, Math.random, heading);
  }

  /** A chase is on: no runs or teleports until it ends (busted or escaped). */
  get chasing(): boolean {
    return this.chase?.phase === 'chasing';
  }

  /** Why runs and teleports wait now (a chase, or the cops alerted), or null. */
  get locked(): string | null {
    if (this.chasing) return 'Lose the cops first.';
    if (this.layLow) return 'Lay low first: the cops are alerted.';
    return null;
  }

  /** Where the player is, as the chase and the cops take it. */
  /** The player for the cops: where they are and the way they're going (backing up, turned round: kamote/pursuit.ts `travelling`). */
  private get player(): PlayerSpot {
    const c = this.lastCar;
    return c ? travelling({ p: [c.p[0], c.p[1]], heading: c.heading, speed: c.speed, z: c.height, looksBack: c.looksBack }) : { p: [0, 0], heading: 0, speed: 0, z: 0 };
  }

  /** A chase begins: with the unit that saw it (or a new one behind the player), and the violations that started it. */
  private beginChase(from?: number, started: ViolationKind[] = []) {
    const player = this.player;
    this.layLow = null;
    this.chase = newChase(player, started);
    this.chaseId++;
    this.chaseEnd = null;
    this.alertUp = null;
    this.ambushUntil = 0;
    this.crash = null;
    this.disabledUntil = 0;
    this.unitsChange = 0;
    this.units.startChase(player, from);
    this.unitsShown = this.units.active.length;
    this.changed();
  }

  /** Go live in KamoteCam: a cop starts right behind the player. Not during a run. `level`: for testing, where the alert level starts. */
  startChase(level = 1): boolean {
    if (this.run || this.chase) return false;
    this.beginChase();
    if (level > 1) this.chase = atLevel(this.chase!, level);
    return true;
  }

  /** Back to free roam after a chase's result (or when leaving the drive). */
  endChase() {
    if (!this.chase) return;
    this.chase = null;
    this.chaseEnd = null;
    this.alertUp = null;
    this.crash = null;
    this.force?.endChase();
    this.changed();
  }

  /** Level 5's rammer is a moment from hitting the player head on (scene/copBody.ts): the slow motion starts. */
  wreckComing() {
    if (!this.chasing || this.crash) return;
    this.crash = { hit: false, time: 0 };
    this.changed();
  }

  /** It hit: the player's car is wrecked and the chase is over, its result shown once the slow motion is. */
  wreck() {
    if (!this.chase || !this.chasing) return;
    const { state, events } = total(this.chase);
    this.chase = state;
    this.crash = { hit: true, time: 0 };
    this.chaseEvents(events);
    this.changed();
  }

  /** One frame of the slow motion (`dt`: real time). Returns how fast the game's time runs now (1: as usual). */
  stepCrash(dt: number): number {
    const c = this.crash;
    if (!c) return 1;
    c.time += dt;
    // Over; or it never came to a hit.
    if (c.time >= (c.hit ? SLOW.shown : SLOW.coming)) {
      this.crash = null;
      this.changed();
      return 1;
    }
    return slowMotion(c.hit, c.time);
  }

  /** The street at a point, for a result ("5th Avenue, BGC"). */
  private whereIs(p: Point): string {
    if (!this.map) return 'BGC';
    this.streets ??= streetNameLookup(this.map);
    const name = this.streets(p);
    return name ? `${name}, BGC` : 'BGC';
  }

  /** A chase just ended: the fine paid or the payout credited, and what the result shows. */
  private settleChase(c: ChaseState) {
    const before = this.save.pesos;
    const record = (pesos: number) => (s: Save) => recordChase(s, { away: c.phase === 'escaped', level: c.level, time: c.time, violations: violationCount(c), disabled: c.disabled ?? 0, pesos, ...(c.phase === 'totaled' && { totaled: true }) });
    const where = this.whereIs(this.player.p);
    if (caught(c)) {
      const fine = fineFor(c.level);
      this.updateSave((s) => record(fine)(payFine(s, fine)));
      this.chaseEnd = { fine, payout: null, before, after: this.save.pesos, where, number: this.save.busted, best: false };
    } else {
      const payout = payoutFor(c);
      const best = c.level > this.save.bestGetaway;
      this.updateSave((s) => record(payout.total)(creditGetaway(s, payout.total, c.level)));
      this.chaseEnd = { fine: null, payout, before, after: this.save.pesos, where, number: this.save.escaped, best };
    }
  }

  /** A violation: in a chase a cop saw, it heats things up; in free roam or while alerted, a cop that sees it starts a chase; during a run, it counts for after. */
  private onViolation(v: Violation, reports: Map<number, UnitReport>): boolean {
    this.violations.push(v);
    const { label, points } = VIOLATIONS[v.kind];
    const toast = (note?: string) => {
      this.toasts = [...this.toasts, { key: ++this.toastKey, text: label, points, note, until: this.clock + TOAST.time }].slice(-TOAST.most);
    };
    if (this.chase) {
      if (this.chasing && this.chase.seen) {
        const r = addViolation(this.chase, v.kind);
        this.chase = r.state;
        this.chaseEvents(r.events);
        toast();
      } else if (this.allToasts) toast();
      return true;
    }
    if (this.run) {
      if (this.run.phase === 'running' || this.run.phase === 'countdown') {
        this.runViolations++;
        toast();
      } else if (this.allToasts) toast();
      return true;
    }
    const watching = this.units.watching(reports, v.p);
    if (watching.length) {
      toast();
      this.beginChase(watching[0].id, [v.kind]);
    } else if (this.layLow) {
      this.layLow = unseenViolation(this.layLow);
      toast(`+0:${String(LAY_LOW.unseen).padStart(2, '0')} unseen`);
    } else if (this.allToasts) toast();
    return true;
  }

  /** What a chase's events show: the ALERT LEVEL warning; and at the end, the fine or the payout. */
  private chaseEvents(events: ChaseEvent[]) {
    const c = this.chase;
    if (!c) return;
    for (const e of events) {
      if (e === 'level') this.alertUp = { level: c.level, until: this.clock + KAMOTE_HUD.alertUp };
      if (e === 'busted' || e === 'totaled' || e === 'escaped') this.settleChase(c);
    }
  }

  /** The car put at a run's pickup, held there (the intro) until `begin`. */
  teleportStart(runId: string) {
    if (this.locked || this.chase || !this.startRun(runId, true)) return;
    const a = this.place(this.run!.def.from)!;
    this.teleport({ p: a.p, heading: a.heading, z: 0 });
    this.gps = null;
    this.changed();
  }

  /** How far the garage is by road (m), or null if there's no way from here. */
  get garageDistance(): number | null {
    const g = this.place(GARAGE);
    return (g && this.routeFromCar(g.anchor)?.length) ?? null;
  }

  /** Go to garage: the car put at the garage's curb. Not during a run, a chase or while the cops are alerted. */
  toGarage(): boolean {
    const g = this.place(GARAGE);
    if (!g || this.run || this.chase || this.locked) return false;
    this.teleport({ p: g.p, heading: g.heading, z: 0 });
    this.gps = null;
    this.changed();
    return true;
  }

  /** The parking deck hideouts, nearest by road first, with the way there from the car. */
  hideoutList(): HideoutWay[] {
    const car = this.lastCarPosition;
    const list = (this.hideouts?.decks ?? []).map((d) => {
      const ways = d.doors.flatMap((door) => {
        // Just outside the entrance: the nearest road to it.
        const to = snap(this.world.graph, [door.p[0] - door.n[0] * 8, door.p[1] - door.n[1] * 8], { reach: 60 });
        const route = to && this.routeFromCar(to);
        return route ? [route] : [];
      });
      const route = ways.sort((a, b) => a.length - b.length)[0] ?? null;
      const door = d.doors[0].p;
      return { name: d.site.name, floors: d.site.decks, p: door, route, meters: route?.length ?? (car ? Math.hypot(door[0] - car[0], door[1] - car[1]) : 0) };
    });
    return list.sort((a, b) => a.meters - b.meters);
  }

  /** DRIVE THERE: a GPS route to the pickup; the intro opens once the car stops there. */
  driveThere(runId: string) {
    if (this.locked || this.chase || !this.startRun(runId, false)) return;
    const a = this.place(this.run!.def.from)!;
    const route = this.routeFromCar(a.anchor);
    this.gps = route && { route, s: 0, target: a.p, kind: 'pickup' };
    this.offRoute = 0;
    this.changed();
  }

  /** The countdown (the car is held), then the run. */
  begin() {
    if (!this.run || this.run.phase !== 'intro') return;
    this.run = startCountdown(this.run, { impacts: this.lastCar?.impacts ?? 0 });
    this.runViolations = 0;
    this.cargoHit = null;
    const plan = this.plan(this.run.def.id);
    const b = this.place(this.run.def.to);
    this.gps = plan && b ? { route: plan.route, s: 0, target: b.p, kind: 'dropoff' } : null;
    this.offRoute = 0;
    this.changed();
  }

  /** A trip's loading screen is up (Go to garage): the car stands still under it. */
  private parked = false;

  /** Holds the car under a trip's loading screen, or lets it go. */
  park(on: boolean) {
    this.parked = on;
  }

  /** The car is held still (the intro, so a teleport there settles, the countdown, and a trip's loading screen), or wrecked. */
  get holding(): boolean {
    const p = this.run?.phase;
    return this.parked || p === 'intro' || p === 'countdown' || (this.crash?.hit ?? false);
  }

  /** An overlay is up that stops the game (the results, a chase's end). */
  get blocking(): boolean {
    const p = this.run?.phase;
    return p === 'done' || p === 'failed' || (this.chase !== null && this.chase.phase !== 'chasing');
  }

  /** Back to free roam. */
  abandon() {
    this.run = null;
    this.gps = null;
    this.flash = null;
    this.cargoHit = null;
    this.changed();
  }

  /** Back to the last checkpoint passed (or the pickup); the clock keeps running. */
  toCheckpoint() {
    const r = this.run;
    if (!r || r.phase !== 'running') return;
    const c = lastCheckpoint(r);
    if (c) {
      // The checkpoint is on the road's centerline: keep right on two-way roads.
      const at = snap(this.world.graph, c.p, { heading: c.heading, reach: 10 });
      const e = at && this.world.graph.edges[at.edge];
      const off = e && !e.oneway ? Math.min(e.w / 4, 2) : 0;
      this.teleport({ p: [c.p[0] + Math.sin(c.heading) * off, c.p[1] - Math.cos(c.heading) * off], heading: c.heading, z: at ? anchorPose(this.world.graph, at).z : 0 });
    } else this.teleport({ p: r.pickup, heading: this.place(r.def.from)?.heading ?? 0, z: 0 });
    this.offRoute = GPS.offFor; // re-plan from the new spot right away
  }

  /** One frame of driving (not called while paused). */
  tick(car: CarState, dt: number) {
    this.lastCar = car;
    this.clock += dt;
    let changed = false;
    if (this.flash && this.clock > this.flash.until) {
      this.flash = null;
      changed = true;
    }
    const reports = new Map<number, UnitReport>();
    for (const c of car.cops ?? []) reports.set(c.id, { p: c.p, seen: c.seen, onScreen: c.onScreen });
    if (this.watchViolations && this.map) {
      this.watch ??= new ViolationWatch({ graph: this.graph, roads: this.map.roads, signals: this.signals, stopEdges: stopSignEdges(this.graph, this.map.dressing ?? []) });
      // While alerted, speeding goes by the posted limits.
      this.watch.alerted = this.layLow !== null;
      for (const v of this.watch.step({ p: car.p, heading: car.heading, height: car.height, speed: car.speed, damage: car.damage ?? 0, copHits: car.copHits ?? 0, carHits: car.carHits ?? 0 }, dt)) changed = this.onViolation(v, reports) || changed;
    }
    // Cop cars disabled in the chase: out of it, counted for the payout, UNIT DISABLED.
    for (const id of car.disabled ?? []) {
      if (this.chase?.phase !== 'chasing' || !this.units.disable(id)) continue;
      this.chase = addDisabled(this.chase);
      this.disabledUntil = this.clock + KAMOTE_HUD.disabled;
      changed = true;
    }
    if (this.chase?.phase === 'chasing') {
      // The chasing cops on the road (none yet: the chase waits for its first).
      const active = new Set(this.units.active.map((u) => u.id));
      // A patrol or a parked unit that sees the player joins in.
      for (const u of this.units.watching(reports, car.p)) this.units.spotted(u.id);
      const on = (car.cops ?? []).filter((c) => active.has(c.id) || this.units.get(c.id)?.role === 'chase');
      // Waiting for its first cop to be on the road; after that it goes on even with none
      // (all dropped out, backup on its way).
      if (on.length || this.chase.time > 0) {
        const before = this.chase;
        const seer = on.find((c) => c.seen);
        const near = on.filter((c) => c.distance < CHASE.bustNear).length;
        const { state, events } = stepChase(before, { seen: seer !== undefined, copDistance: on.length ? Math.min(...on.map((c) => c.distance)) : Infinity, copsNear: near, shut: near > 0 ? this.units.shutIn(this.player, on.flatMap((c) => (c.distance < CHASE.bustNear ? [reports.get(c.id)?.p ?? this.player.p] : []))) : 0, speed: car.speed, player: this.player, hiding: this.hiding }, dt);
        this.chase = state;
        this.chaseEvents(events);
        // The HUD shows the bars: a few updates a second.
        if (events.length || Math.floor(state.time * 4) !== Math.floor(before.time * 4)) changed = true;
      }
    }
    if (this.map) {
      const running = this.run !== null;
      for (const e of this.units.step({ player: this.player, mode: running ? 'run' : this.layLow ? 'alerted' : 'free', level: this.chasing ? this.chase!.level : null, reports, seen: this.chase?.seen ?? false, lastSeen: this.searchCenter() }, dt)) {
        if (e.type === 'ambush') this.ambushUntil = this.clock + KAMOTE_HUD.ambush;
      }
      if (this.units.roadblockVersion !== this.roadblockVersion) {
        this.roadblockVersion = this.units.roadblockVersion;
        changed = true;
      }
      if (this.units.version !== this.forceVersion) {
        this.forceVersion = this.units.version;
        const n = this.chasing ? this.units.active.length : 0;
        if (this.chasing && n !== this.unitsShown) this.unitsChange = Math.sign(n - this.unitsShown);
        this.unitsShown = n;
        changed = true;
      }
    }
    if (this.alertUp && this.clock > this.alertUp.until) {
      this.alertUp = null;
      changed = true;
    }
    // Hiding in a parking deck's bay (after the chase's step, which used last frame's).
    if (this.hideouts?.step(car.p, car.height, car.speed, this.chase?.seen ?? false, this.chasing, dt)) changed = true;
    if (this.layLow) {
      const before = this.layLow.left;
      this.layLow = stepLayLow(this.layLow, dt, this.hiding);
      if (!this.layLow || Math.floor(before) !== Math.floor(this.layLow.left)) changed = true;
    }
    if (this.toasts.some((t) => t.until < this.clock)) {
      this.toasts = this.toasts.filter((t) => t.until >= this.clock);
      changed = true;
    }
    if (this.cargoHit && this.clock > this.cargoHit.until) {
      this.cargoHit = null;
      changed = true;
    }
    if (this.run) {
      const { phase: before, integrity } = this.run;
      const { state, events } = stepRun(this.run, car, dt);
      this.run = state;
      if (integrity - state.integrity >= CARGO_HIT.least) {
        this.cargoHit = { key: (this.cargoHit?.key ?? 0) + 1, lost: Math.round(integrity - state.integrity), until: this.clock + CARGO_HIT.time };
        changed = true;
      }
      for (const e of events) {
        if (e === 'go') this.flash = { text: 'GO!', until: this.clock + 1.2 };
        if (e === 'checkpoint') this.flash = { text: 'CHECKPOINT', until: this.clock + 1.5 };
        if (e === 'arrived') this.gps = null;
        if (e === 'done' && state.result?.receipt) {
          const net = state.result.receipt.net;
          this.updateSave((s) => creditRun(s, state.def.id, net, state.time));
          this.gps = null;
        }
        if (e === 'failed') this.gps = null;
        // Too many violations on the way: the cops are alerted near the drop-off. Not after a failed run: it can be tried again at once.
        if (e === 'done') this.alertAfterRun(state.def.to);
      }
      // The running HUD shows the clock and integrity: a few updates a second are plenty for React.
      if (events.length || state.phase !== before || Math.floor(state.time * 4) !== Math.floor((state.time - dt) * 4) || (state.phase === 'countdown' && Math.ceil(state.countdown) !== Math.ceil(state.countdown + dt))) changed = true;
    }
    if (this.gps) {
      // The distance left on the HUD: a few updates a second.
      if (Math.floor(this.clock * 4) !== Math.floor((this.clock - dt) * 4)) changed = true;
      const at = progressOnRoute(this.gps.route, car.p, this.gps.s);
      this.gps.s = at.s;
      this.offRoute = at.off > GPS.off ? this.offRoute + dt : 0;
      if (this.offRoute >= GPS.offFor) {
        this.offRoute = 0;
        const to = this.gps.route.to;
        const route = this.routeFromCar(to);
        if (route) {
          this.gps = { ...this.gps, route, s: 0 };
          changed = true;
        }
      }
    }
    if (changed) this.changed();
  }

  /** After a delivery: with too many violations during it (`LAY_LOW.from`), COPS ALERTED near the drop-off, and a few units waiting there. */
  private alertAfterRun(to: string) {
    const n = this.runViolations;
    this.runViolations = 0;
    const place = this.place(to);
    this.layLow = newLayLow(n, place?.name ?? 'the drop-off');
    if (this.layLow && place) this.units.placeNear(place.p, KAMOTE_HUD.nearDropoff);
  }

  /** Free roam again after a result. */
  closeResult() {
    if (this.run?.phase === 'done' || this.run?.phase === 'failed') this.abandon();
  }
}
