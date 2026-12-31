/**
 * A cop car's body in the physics and what drives it, without the picture (CopCar.tsx draws
 * it): on the new car model (physics/playerCar.ts `GameCar`, at the chase's pace and its
 * job's weight), or on the old ray-cast vehicle with `oldPhysics` (`?oldphysics`); made where its unit comes in, stepped before every physics step by its unit's role
 * (kamote/units.ts), looking for the player a few times a second. No three.js or React, so
 * a whole chase also runs headless (tools/chaseSim.ts).
 */
import { hypot2, hypot3 } from '../map/hypot';
import { roadLevel } from '../car/roadLevel';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { DriveInput } from '../car/controls';
import { COPS, isSuv } from '../car/cops';
import { headingOfDirection, yawForHeading } from '../car/spawn';
import { wheelHardPoint, type CarSpec } from '../car/spec';
import { chassisCollider, newDriveState, poseLost, resetOnGround, setupWheels, stepVehicle, type FindReset, type ResetPose, type VehicleController } from '../car/vehicle';
import type { GameSession } from '../game/session';
import { CHASE, COOLDOWN } from '../kamote/chase';
import { pursue, OVERTAKE } from '../kamote/ai/brain';
import { DODGE, dodge, type Dodge, type Obstacle } from '../kamote/ai/dodge';
import { FEELER_ANGLE, FEELER_NEAR, feelerReach, newDriver, planFrom, setRoute, steerTo, takeRoute, wantsRoute, type Feelers } from '../kamote/ai/driver';
import { CROWD, type Neighbour } from '../kamote/ai/crowd';
import { endMove, PURSUIT_MOVES, type Tactic } from '../kamote/ai/moves';
import type { Part } from '../kamote/ai/director';
import { braking, catchingUp, catchUp, closeUp, catchUpDistance, crashedFor, PACE, pacedSpec, rushing, slung, surge, turnGrip } from '../kamote/ai/pace';
import { aheadSlot, huntTarget, PURSUIT, roadGuess, roadSlot, SEARCH, searchRing, spawnBehind, travelling, type Moving, type RoadSpot, type Spot } from '../kamote/pursuit';
import { RING, ringAt, sideOf } from '../kamote/ai/ring';
import { leanFor, pitSpin, ramRoll, ramShove, shuntSpin, swipeShove } from '../kamote/tactics';
import { COP_HP, copRoll, crashDamageStep, crashRollStep, TAKEDOWN, damageShare, disabledBy, newCrashRoll, newCrashTally, noseMeets, sideRoll, tiltStep, TOTAL, weighted, weightFor, WEIGHT, WRECKER, wrecks, type HitBy } from '../kamote/takedowns';
import { PATROL, type Unit } from '../kamote/units';
import { anchorPose, snap } from '../routing/graph';
import { drivePassing, openGaps, PASSING, passRoadblock, roadblockAhead, ROADBLOCKS, sampleAcross, type ChaseRoadblock, type Gap } from '../kamote/roadblocks';
import { copBody, notACar, separate, spotFree } from './clearSpot';
import type { CopReport, DriveSession } from './driveSession';
import { intoSide, landStrike, leanPit, playerHitsCop } from './copHits';
import { DRIVER, rubCar } from './hitCar';
import { holdRoll, rollPush, shove, spin, touchingBody } from './takedownBodies';
import { copHandling, copPace, GameCar, NEW_LIFT, pressedOn, steeringOf } from '../physics/playerCar';


/** A body or collider that may not be there (yet). */
interface Ref<T> {
  current: T | null;
}

/**
 * Seconds between looks for the player, and the heights (m) the rays go from (over the
 * cop's light bar) and to (the player's roof): high enough to see over guard rails,
 * hedges and most fences, which hid the player too often at body height.
 */
const SIGHT_EVERY = 0.2;
const EYE = 2.3;
const BODY = 1.5;
/** Where a chasing cop is put back when it's flipped or lost (m back along the road). */
const RESPAWN_BACK = 70;
/** Searching round where the player has likely got to (kamote/pursuit.ts SEARCH): a new spot on reaching one (`SEARCH_REACHED` m) or after `SEARCH_FOR` s. */
const SEARCH_REACHED = 15;
const SEARCH_FOR = 12;
/** A leaving cop's share of its top speed. */
const LEAVE_SHARE = 0.7;
/** Parked: the handbrake on, nothing else (the brake pedal reverses a stopped car). */
const PARKED: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };
/** Heights (m) this close count as the same level (the cop drives straight at the player only then). */
const SAME_LEVEL = 2;
/** A cop this near its spot (m) is in place for a play. */
const FORMED = 5;
/** Seconds between working out a cop's spot ahead along the road, and where to cut a player off. */
const SPOT_EVERY = 0.1;
/** Physics steps between a cop's feelers (and its look at the other cops): 15 times a second. */
const FEEL_EVERY = 4;
/** Further from the player than this (m) a cop thinks every other step (`from`), and stands on one ray a tire once it's off the screen (`coarse`) or too small on it to tell (`tiny`). In a long manhunt there are 25 cars about, most of them way back. */
const FAR = { from: 70, coarse: 20, tiny: 130 };
/** This near a road's middle (m) it's going by that road's way. */
const ROAD_REACH = 15;
/** Another cop going faster than this (m/s) is one to keep clear of (kamote/ai/crowd.ts); slower, the feelers find it like anything else in the way. */
const ON_THE_MOVE = 3;
/** Seconds upside down before it's put back (a chasing one is disabled instead; put back only if the game didn't take it, after `FLIPPED_CHASING`). */
const FLIPPED_FOR = 2;
const FLIPPED_CHASING = 6;
/** The player's crash counts as a hit on the cop when they're this close (m, center to center). */
const HIT_NEAR = 6.5;
/** A crash that takes this much of its speed (m/s) ends its catching up for a while. */
const CRASHED = 4;
/** A parked cop: the player's car touching it, moving over `TOUCH_SPEED` (m/s), is a bump; once per `TOUCH_REST` s. */
const TOUCH_SPEED = 1.5;
const TOUCH_REST = 1.5;
/** A disabled or parked cop's car slower than this (m/s, rad/s) for `after` s sleeps. */
const REST = { speed: 0.3, turn: 0.2, after: 0.6 };

/** What a cop's body needs to know about the drive it's in. */
export interface CopSurroundings {
  world: RAPIER.World;
  rapier: typeof RAPIER;
  game: GameSession;
  session: DriveSession;
  groundY: number;
  /** Drive's open-road search: a fallback start when the road behind can't be found. */
  findReset?: FindReset;
  /** The colliders that block the cop's view (buildings and walls, flyover structures, parking decks). */
  blockers: Ref<RAPIER.Collider>[];
  /** The player's car's body: what a PIT or a ram pushes. */
  player?: Ref<RAPIER.RigidBody>;
  /** The old ray-cast vehicle instead of the new car model (`?oldphysics`, or a headless comparison). */
  oldPhysics?: boolean;
}

const newSim = (unit: Unit, vc: VehicleController | null, car: GameCar | null, collider: RAPIER.Collider) => ({
  vc,
  /** On the new car model (else `vc`, the old ray-cast vehicle). */
  car,
  drive: newDriveState(),
  driver: newDriver(),
  input: { throttle: 0, brake: 0, steer: 0, handbrake: false } as DriveInput,
  feel: { left: Infinity, ahead: Infinity, right: Infinity } as Feelers,
  /** The cops near it on the move; and steps until it feels and looks round again (each cop on its own step, so they don't all do it at once). */
  others: [] as Neighbour[],
  feelIn: unit.id % FEEL_EVERY,
  /** Going on with its last input this step, and the car it last drove (`FAR`). */
  resting: false,
  driven: null as CarSpec | null,
  /** Searching round where the player was last seen: the spot it's heading for, and for how much longer. */
  search: null as Spot | null,
  searchFor: 0,
  /** A patrol's stop its route goes to. */
  patrolTo: null as Spot | null,
  /** Catching up (kamote/ai/pace.ts): how much more pace it has now; its spec at each pace and weight, by twentieths, and the player's car they were made for. */
  more: 0,
  pacedFor: null as CarSpec | null,
  specs: new Map<string, CarSpec>(),
  flipped: 0,
  impacts: -1,
  /** Seconds before a bump on a parked cop counts again. */
  touchRest: 0,
  sightIn: 0,
  /** Its spot ahead along the road (a slot ahead), worked out every `SPOT_EVERY` s. */
  roadSpot: null as RoadSpot | null,
  /** Where it cuts the player off, if it's going to. */
  cutoff: null as Moving | null,
  spotIn: 0,
  seen: false,
  /** Its chassis collider (for touching the player's car), its hard-crash roll, how far it is toward being disabled lying over (takedowns.ts `tiltStep`), and whether the game was told it's disabled. */
  collider,
  /** The open gaps through the roadblock it's coming up to (which one: its id, -1 none), looked at again in `gapsIn` s. */
  gaps: [] as Gap[],
  gapsOf: -1,
  gapsIn: 0,
  roll: newCrashRoll(),
  /** The player drove into its side: the roll it's kept at (rad/s), and for how many more physics steps. */
  sideRoll: 0,
  rollFor: 0,
  /** How it and the player's car were going at the end of the last step (three.js x, z): just before a hit. */
  was: { x: 0, z: 0 },
  playerWas: { x: 0, z: 0 },
  tiltedFor: 0,
  disabled: false,
  /** Disabled or parked: still for this long (s). */
  restFor: 0,
  /** HP left, and the crash going on's damage so far. */
  hp: COP_HP[unit.kind],
  tally: newCrashTally(),
  /** On its side or roof: its body scrapes instead of sliding (hitCar.ts `rubCar`). */
  tipped: false,
  /** The crash going on (its crash counter), and whether the player's car is in it. */
  crashId: -1,
  byPlayer: false,
  /** Its weight now (a share of its mass) and the one its body was last given; making a move (the director hears when it's over). */
  weight: 1,
  massAt: -1,
  moving: false,
  /** Its side swipe has landed, and it's leaning on the player now (kamote/tactics.ts `leanFor`). */
  leant: false,
  /** Just crashed into something: no catching up for this long (s). */
  crashed: 0,
  /** The way round what's in its way (kamote/ai/dodge.ts), or null. */
  round: null as Dodge | null,
  /** Its PIT: how hard it's leaning on the player's car so far (0 to 1, copHits.ts `leanPit`). */
  lean: 0,
  /** The Armored Truck charging: whether its nose would wreck the player's car as they were both going a moment ago, and how long ago that was (physics steps). */
  wrecking: false,
  wreckAge: 0,
});

export class CopBody {
  readonly unit: Unit;
  readonly body: RAPIER.RigidBody;
  readonly spec: CarSpec;
  readonly s: ReturnType<typeof newSim>;
  private readonly world: RAPIER.World;
  private readonly rapier: typeof RAPIER;
  private readonly game: GameSession;
  private readonly session: DriveSession;
  private readonly groundY: number;
  private readonly findReset?: FindReset;
  private readonly blockers: Ref<RAPIER.Collider>[];
  private readonly player?: Ref<RAPIER.RigidBody>;

  /** Puts `unit`'s car on `body` (already in the world) at `start`. */
  constructor(unit: Unit, body: RAPIER.RigidBody, start: ResetPose, around: CopSurroundings) {
    this.unit = unit;
    this.body = body;
    const { world, rapier, session, groundY } = around;
    const spec = COPS[unit.kind];
    [this.spec, this.world, this.rapier, this.game, this.session, this.groundY] = [spec, world, rapier, around.game, session, groundY];
    [this.findReset, this.blockers, this.player] = [around.findReset, around.blockers, around.player];
    // Made at its lightest; the rest of its weight is added mass (each step, for what it's doing).
    if (around.oldPhysics) {
      const collider = world.createCollider(chassisCollider(rapier, { ...spec, mass: spec.mass * WEIGHT.base }), body);
      session.copColliders.add(collider.handle);
      const vc = world.createVehicleController(body);
      setupWheels(vc, spec);
      resetOnGround(world, rapier, body, spec, groundY, start);
      this.s = newSim(unit, vc, null, collider);
    } else {
      const car = new GameCar(rapier, world, body, copHandling(unit.kind), WEIGHT.base);
      rubCar(rapier, car, false);
      for (const c of car.colliders) session.copColliders.add(c.handle);
      resetOnGround(world, rapier, body, spec, groundY, start, NEW_LIFT);
      this.s = newSim(unit, null, car, car.colliders[0]);
      this.s.drive = car.drive;
    }
    // Coming in already rolling (an ambusher): at its speed, the way it faces.
    // Backup comes in flat out.
    if (unit.startSpeed > 0 && unit.role === 'chase') this.s.more = PACE.far[(this.game.chase?.level ?? 1) - 1];
    if (unit.startSpeed > 0) body.setLinvel({ x: Math.sin(start.yaw) * unit.startSpeed, y: 0, z: Math.cos(start.yaw) * unit.startSpeed }, true);
  }

  /** Where its unit comes in (three.js space). */
  static start(unit: Unit, findReset: FindReset | undefined, groundY: number): ResetPose {
    return placeAt(unit.spot, unit.rough, findReset, groundY);
  }

  dispose() {
    const { s, session, unit, world, game } = this;
    endMoveOf(s, game, unit.id, false);
    if (s.car) {
      for (const c of s.car.colliders) session.copColliders.delete(c.handle);
      s.car.dispose(world);
    } else {
      session.copColliders.delete(s.collider.handle);
      if (s.vc) world.removeVehicleController(s.vc);
      world.removeCollider(s.collider, false);
    }
    session.cops.delete(unit.id);
  }

  /** Looks for the player, a few times a second (`dt` s since the last call; 0 while paused). Returns how far they are (m, center to center, up and down too: a player on a flyover over the cop isn't beside it). */
  look(dt: number): number {
    const { s, session } = this;
    const t = this.body.translation();
    const car = session.car;
    const distance = hypot3(car.x - t.x, car.y + t.z, car.height - t.y);
    s.sightIn -= dt;
    if (s.sightIn <= 0) {
      s.sightIn = SIGHT_EVERY;
      s.seen = distance < CHASE.sight && sees(this.world, this.rapier, this.body, this.blockers, { x: t.x, y: t.y + EYE, z: t.z }, car);
    }
    return distance;
  }

  /** Its report to the drive session, for the chase (game/session.ts) and the maps, and what it's doing and its route for the `?debug` minimap. `at` (three.js space) and `heading` as drawn; `distance` from `look`. */
  report(at: { x: number; y: number; z: number }, heading: number, distance: number, onScreen: boolean) {
    const { s, unit, session, game } = this;
    const { role } = unit;
    const mode = role === 'idle' || role === 'patrol' || role === 'disabled' ? role : role === 'block' ? 'roadblock' : role === 'lurk' ? 'side street' : role === 'leave' ? 'leaving' : `${role === 'ambush' ? 'ambush' : unit.part.slot} ${s.search ? 'search' : s.driver.mode}${unit.part.in ? ` (${game.director.play?.name ?? game.director.phase} ${game.director.phase})` : ''}`;
    const parked = role === 'idle' || role === 'block' || role === 'lurk' || role === 'disabled';
    const now: CopReport = {
      x: at.x,
      y: -at.z,
      heading,
      speed: this.speed(),
      seen: s.seen,
      distance,
      lights: this.lights,
      onScreen,
      mode: s.more > 0.005 && this.lights ? `${mode}, +${Math.round(s.more * 100)}%` : mode,
      route: parked ? null : (s.driver.route?.points ?? null),
      aim: parked || role === 'patrol' ? null : s.driver.aim,
    };
    const r = session.cops.get(unit.id);
    if (r) Object.assign(r, now);
    else session.cops.set(unit.id, now);
  }

  /** Its forward speed (m/s, negative backing up). */
  speed(): number {
    return this.s.car ? this.s.car.speed() : (this.s.vc?.currentVehicleSpeed() ?? 0);
  }

  /** Its wheel `i` to draw, car frame: its center's height, spin and steer (rad). */
  drawnWheel(i: number): { y: number; spin: number; steer: number } {
    const { s, spec } = this;
    if (s.car) return s.car.wheel(i);
    const vc = s.vc;
    return { y: wheelHardPoint(spec, spec.wheels[i]!)[1] - (vc?.wheelSuspensionLength(i) ?? spec.tuning.suspensionRest), spin: vc?.wheelRotation(i) ?? 0, steer: vc?.wheelSteering(i) ?? 0 };
  }

  /** The ground's height under the wheels that touch it (for its shadow), or null in the air. */
  wheelsGroundY(): number | null {
    const { s, spec } = this;
    if (s.car) return s.car.groundY();
    let y = 0;
    let n = 0;
    for (let i = 0; i < spec.wheels.length; i++) {
      if (!s.vc?.wheelIsInContact(i)) continue;
      y += s.vc.wheelContactPoint(i)?.y ?? 0;
      n++;
    }
    return n > 0 ? y / n : null;
  }

  /** One physics step of its car: on the new model at `driven`'s pace (a paced, weighted spec, kamote/ai/pace.ts), its weight now and, a Heavy SUV at `alert` 5, the chasers' tires; or the old vehicle on it. */
  private drive(driven: CarSpec, alert: number, input: DriveInput, dt: number) {
    const { s, spec, body } = this;
    if (s.car) {
      const m = s.car.model;
      m.h = copHandling(this.unit.kind, alert >= PACE.suvsFrom);
      m.weight = s.weight;
      const chasing = this.unit.role === 'chase' || this.unit.role === 'ambush';
      m.pace = { ...copPace(driven, spec, this.session.spec, s.car.handling, chasing ? surge(s.more) : 0), turn: chasing ? turnGrip(alert, s.more) : 1, brake: chasing ? braking(alert, s.driver.stopping) : 1 };
      // Closing in on a stopped player: nimbler, and off the mark harder.
      if (chasing && this.unit.part.ring && Math.abs(s.car.speed()) < RING.slow) {
        const pull = ringAt(RING.pull, alert);
        m.pace = { ...m.pace, lock: ringAt(RING.lock, alert), power: m.pace.power * pull, grip: m.pace.grip * pull };
      }
      m.planted = s.driver.dodging > 0 ? 1 : 0;
      s.car.step(input, dt);
    } else if (s.vc) stepVehicle(s.vc, body, driven, s.drive, input, dt, false);
  }

  /**
   * Still for `REST.after` s, a disabled or parked cop's car goes to sleep: it costs next to
   * nothing until something hits it or it drives off, which wakes it. (Awake it holds itself up
   * on its wheels like any car on the move, and a long chase leaves a road full of them.)
   */
  private asleep(dt: number): boolean {
    const { s, body } = this;
    if (body.isSleeping()) return true;
    const [v, w] = [body.linvel(), body.angvel()];
    s.restFor = hypot3(v.x, v.y, v.z) < REST.speed && hypot3(w.x, w.y, w.z) < REST.turn ? s.restFor + dt : 0;
    if (s.restFor < REST.after) return false;
    s.restFor = 0;
    body.sleep();
    return true;
  }

  /** Its light bar is on: in the chase (a cop waiting on a side street keeps it off until just before it charges out). */
  get lights(): boolean {
    const { role, warn } = this.unit;
    return role === 'chase' || role === 'ambush' || role === 'block' || (role === 'lurk' && warn);
  }

  /** Its car at the chase's pace (kamote/ai/pace.ts), `more` of it catching up, at its weight now: by twentieths, made once each. */
  private paced(level: number, more: number, rush = 0): CarSpec {
    const { s, spec, session } = this;
    const player = session.spec ?? spec;
    if (s.pacedFor !== player) {
      s.specs.clear();
      s.pacedFor = player;
    }
    const m = Math.round(more * 20);
    const w = Math.round(s.weight * 20);
    const x = Math.round(rush * 10);
    const key = `${level}:${m}:${w}:${x}`;
    let out = s.specs.get(key);
    if (!out) s.specs.set(key, (out = weighted(pacedSpec(spec, player, level, m / 20, x / 10), w / 20)));
    return out;
  }

  /**
   * Cutting the player off: where they'll be, along their road, about when this cop could be
   * there. Only if its own way there takes no longer (else it would chase a spot that keeps
   * moving off, and change streets for nothing: then it goes straight after them).
   */
  private planCutoff(cop: Moving, player: Moving, gap: number, alert: number, dt: number) {
    const { s, game, session } = this;
    const C = PURSUIT_MOVES.cutoff;
    const lead = clamp(gap / C.closing, C.lead[0], C.lead[1]);
    const z = roadLevel(session.car.height, 0.6);
    const to = roadGuess(game.graph, { ...player, z, speed: Math.max(C.pace, player.speed) }, lead);
    const route = game.copRoute({ ...planFrom(s.driver, cop), z: roadLevel(this.body.translation().y, 0.6) }, { p: to.p, heading: to.heading, z });
    // One already cutting them off gets a little more leeway, so it doesn't turn back halfway.
    if (route && route.length / (this.paced(alert, s.more).tuning.topSpeed * C.share) < lead + C.late * (s.cutoff ? 2 : 1)) {
      s.cutoff = to;
      takeRoute(s.driver, cop, route, to.p);
      s.driver.replanIn = PURSUIT.replan + dt;
    } else s.cutoff = null;
  }

  /** The other cops in the chase near `p` and on the move. */
  private lookRound(p: [number, number]) {
    const { s, session, unit } = this;
    s.others.length = 0;
    for (const [id, o] of session.cops) {
      if (id === unit.id || Math.abs(o.speed) < ON_THE_MOVE || Math.abs(o.x - p[0]) > CROWD.near || Math.abs(o.y - p[1]) > CROWD.near) continue;
      s.others.push({ p: [o.x, o.y], heading: o.heading, speed: o.speed });
    }
  }

  /**
   * The Armored Truck (takedowns.ts `TOTAL`): about to hit the player's car with its nose, the
   * slow motion starts; hitting it, the chase is over and the wreck goes flying.
   */
  private wreckPlayer(cop: Moving, player: Moving) {
    const { s, unit, game, body } = this;
    const pb = this.player?.current;
    // Whatever it's doing (one driving off after it missed wrecks them just the same), but not while they're still getting over a hit.
    if (!pb || unit.role === 'disabled' || game.director.sparing || !game.chasing) {
      s.wrecking = false;
      return;
    }
    if ((s.car?.colliders ?? [s.collider]).some((c) => touchingBody(this.world, c, pb))) {
      // By how they met, from just before the crash changed their speeds.
      if (!s.wrecking || s.wreckAge > 3) return;
      s.wrecking = false;
      const side = Math.sign(-(player.p[0] - cop.p[0]) * Math.sin(cop.heading) + (player.p[1] - cop.p[1]) * Math.cos(cop.heading)) || 1;
      const v = pb.linvel();
      pb.setLinvel({ x: v.x, y: v.y + TOTAL.lift, z: v.z }, true);
      spin(pb, TOTAL.spin * side);
      rollPush(pb, TOTAL.roll * side);
      game.wreck();
      return;
    }
    const [v, w] = [body.linvel(), pb.linvel()];
    const spec = this.session.spec ?? this.spec;
    const meet = noseMeets({ p: cop.p, heading: cop.heading, v: [v.x, -v.z], half: [this.spec.halfExtents[0], this.spec.halfExtents[2]] }, { p: player.p, heading: player.heading, v: [w.x, -w.z], half: [spec.halfExtents[0], spec.halfExtents[2]] });
    const would = wrecks(meet) && Math.abs(this.session.car.height - body.translation().y) < SAME_LEVEL;
    // The contact comes a step or two after the last look at how they'd meet.
    s.wreckAge = would ? 0 : s.wreckAge + 1;
    if (would) s.wrecking = true;
    if (would && meet.in < TOTAL.soon) game.wreckComing();
  }

  /** Which way the road it's on goes (rad), or null off the roads. */
  private roadWay(cop: Moving, y: number): number | null {
    const g = this.game.graph;
    const on = snap(g, cop.p, { heading: cop.heading, z: roadLevel(y, 0.6), reach: ROAD_REACH });
    return on && anchorPose(g, on).heading;
  }

  /** Is it coming the other way than the player (its rotation `r`)? */
  private headOn(r: { x: number; y: number; z: number; w: number }): boolean {
    const h = headingOfDirection(2 * (r.x * r.z + r.w * r.y), 1 - 2 * (r.x * r.x + r.y * r.y));
    return Math.cos(h - this.session.car.heading) < -0.5;
  }

  /** Before each physics step. */
  step() {
    const w = this.world;
    const s = this.s;
    const b = this.body;
    const { unit, game, session, groundY, findReset, blockers, player: playerBody, rapier, spec } = this;
    const dt = w.timestep;
    const t = b.translation();
    const r = b.rotation();
    const upY = 1 - 2 * (r.x * r.x + r.z * r.z);
    s.flipped = upY < 0.3 ? s.flipped + dt : 0;
    const chasing = unit.role === 'chase' || unit.role === 'ambush';
    const inChase = chasing || unit.role === 'block';
    const alert = game.chase?.level ?? 1;
    // Its weight for what it's doing, eased in (the body is made light; the rest is added mass).
    const doing = unit.role === 'disabled' ? 'disabled' : unit.role === 'block' ? 'roadblock' : chasing && s.driver.leaning ? 'ring' : s.driver.move || s.driver.stopping || s.driver.leaning || (chasing && unit.part.firm) || unit.role === 'ambush' || unit.charge > 0 ? (s.car && this.headOn(r) ? 'headOn' : 'attack') : 'cruise';
    if (s.car && upY < DRIVER.tipped !== s.tipped) rubCar(rapier, s.car, (s.tipped = !s.tipped));
    const target = weightFor(unit.kind, doing);
    s.weight += clamp(target - s.weight, -WEIGHT.ease * dt, WEIGHT.ease * dt);
    if (Math.abs(s.weight - s.massAt) > 0.02) {
      b.setAdditionalMass(spec.mass * Math.max(0, s.weight - WEIGHT.base), true);
      s.massAt = s.weight;
    }
    // Disabled: it lies where it is, handbrake on.
    if (unit.role === 'disabled') {
      if (!poseLost(t, r) && !this.asleep(dt)) this.drive(specFor(s.specs, spec, s.weight), alert, PARKED, dt);
      return;
    }
    if (poseLost(t, r) || s.flipped > (inChase ? FLIPPED_CHASING : FLIPPED_FOR)) {
      const free = spotFree(w, rapier, b);
      resetOnGround(w, rapier, b, spec, groundY, chasing ? behindPlayer(game, session, RESPAWN_BACK, findReset, groundY, free) : placeAt(unit.spot, unit.rough, findReset, groundY, free), s.car ? NEW_LIFT : undefined);
      endMoveOf(s, game, unit.id, false);
      s.car?.reset();
      Object.assign(s, { drive: s.car ? s.car.drive : newDriveState(), driver: newDriver(), flipped: 0, tiltedFor: 0, disabled: false, roll: newCrashRoll(), tally: newCrashTally() });
      return;
    }
    const heading = headingOfDirection(2 * (r.x * r.z + r.w * r.y), 1 - 2 * (r.x * r.x + r.y * r.y));
    const cop = { p: [t.x, -t.z] as [number, number], heading, speed: this.speed() };
    const car = session.car;
    // The way the player is going (backing up: turned round), kamote/pursuit.ts `travelling`.
    const player: Moving = travelling<Moving>({ p: [car.x, car.y], heading: car.heading, speed: car.speed, half: (session.spec ?? spec).halfExtents[2] });
    if (unit.kind === WRECKER) this.wreckPlayer(cop, player);
    let input: DriveInput = PARKED;
    /** Its car this step: its own off duty, at the chase's pace in one. */
    let driven = specFor(s.specs, spec, s.weight);
    if (unit.role === 'block' && unit.rolling && unit.does?.job === 'shut') {
      // Rolling into the roadblock's gap, to stand there.
      const { to } = unit.does;
      const left = (to[0] - cop.p[0]) * Math.cos(heading) + (to[1] - cop.p[1]) * Math.sin(heading);
      input = left > 0.6 ? steerTo(s.driver, cop, { mode: 'hold', aim: to, want: Math.min(ROADBLOCKS.shut, 1 + left), set: true }, spec.tuning.topSpeed, dt, s.input) : PARKED;
    }
    // Well off, and at nothing that needs quick hands: it thinks every other step, on the same input in between.
    const off = hypot2(player.p[0] - cop.p[0], player.p[1] - cop.p[1]);
    const calm = off > FAR.from && (unit.role === 'chase' || unit.role === 'leave' || unit.role === 'patrol') && unit.charge <= 0 && !s.driver.move && !s.drive.crashing && s.crashed <= 0;
    s.resting = calm && !s.resting && s.driven !== null;
    const tick = calm ? dt * 2 : dt;
    if (s.car) s.car.model.coarse = off > FAR.coarse && (off > FAR.tiny || session.cops.get(unit.id)?.onScreen === false);
    if (s.resting) {
      input = session.hold ? PARKED : s.input;
      driven = s.driven!;
    } else if (unit.role !== 'idle' && unit.role !== 'block' && unit.role !== 'lurk') {
      const chase = game.chase;
      const toward = (to: { p: [number, number]; heading: number; speed: number }, z: number) => {
        if (wantsRoute(s.driver, tick)) takeRoute(s.driver, cop, game.copRoute({ ...planFrom(s.driver, cop), z: roadLevel(t.y, 0.6) }, { p: to.p, heading: to.heading, z }), to.p);
      };
      // The feelers ignore the player's car, but for a cop getting past it to a spot ahead (it has to go round).
      const copAlong = (cop.p[0] - player.p[0]) * Math.cos(player.heading) + (cop.p[1] - player.p[1]) * Math.sin(player.heading);
      const passing = aheadSlot(unit.part.slot) && copAlong < OVERTAKE.past && unit.role === 'chase';
      if (--s.feelIn < 0) {
        s.feelIn = FEEL_EVERY - 1;
        this.lookRound(cop.p);
        feelAhead(w, rapier, b, blockers[0], blockers[2], spec.halfExtents, heading, cop.speed, s.driver.aim, s.feel);
        const things = thingsAhead(w, rapier, b, cop, passing ? null : (playerBody?.current ?? null), session.copColliders);
        // Beside the player: something in their way too? Then the lane round it is the one to shut.
        if (unit.role === 'chase' && (unit.part.slot === 'left' || unit.part.slot === 'right') && Math.abs(copAlong) < 8 && player.speed > 8 && inTheWay(player, things)) game.director.choke();
        s.round = dodge(cop, [spec.halfExtents[2], spec.halfExtents[0]], s.driver.aim, unit.part.wall ? things.filter((o) => !o.cop) : things, s.driver.dodgeSide, (to) => wallTo(w, rapier, b, to, blockers[0], blockers[2]), things.length ? this.roadWay(cop, t.y) : null, s.round?.side ? s.round.aim : null);
      }
      if (unit.role === 'leave') {
        const goal = unit.goal ?? unit.spot;
        toward({ ...goal, speed: 0 }, goal.z);
        pursue(s.driver, cop, { ...goal, speed: 0 }, false, spec.tuning.topSpeed * LEAVE_SHARE, tick, s.input, s.feel, undefined, undefined, undefined, undefined, undefined, s.round);
      } else if (unit.role === 'patrol') {
        // Cruising by the rules to its next stop, in the right-hand lane.
        const goal = unit.goal ?? unit.spot;
        if (wantsRoute(s.driver, tick) && (s.patrolTo !== goal || !s.driver.route)) {
          setRoute(s.driver, game.patrolRoute({ p: cop.p, heading, z: roadLevel(t.y, 0.6) }, goal));
          s.patrolTo = goal;
        }
        pursue(s.driver, cop, { ...goal, speed: 0 }, false, PATROL.speed, tick, s.input, s.feel, undefined, undefined, undefined, undefined, undefined, s.round);
      } else {
        // Its own eyes first. Another cop seeing the player: by the radio's last call (where,
        // and on the way they were going since), so it closes in a moment behind, not on the
        // spot like a hive mind. Nobody seeing them: where they were last seen and on, then
        // searching round there.
        let target = player;
        const suv = isSuv(unit.kind);
        // Its part says what it may do now; an ambusher charges in whatever the rest are doing (not at a player getting over a hit). One still catching up, too fast to strike fairly, doesn't.
        const { part } = unit;
        const charging = (unit.role === 'ambush' || unit.charge > 0) && !game.director.sparing;
        const tactic: Tactic = { level: alert, suv, move: catchingUp(s.more) ? null : part.move, ahead: part.ahead, charge: charging, more: s.more, place: part.slot === 'behind' ? part.queue : 0, calm: !part.in, trail: s.seen || chase?.seen ? game.director.trail : null, wall: part.wall, ring: Math.abs(car.height - t.y) < SAME_LEVEL ? part.ring : undefined, walls: game.director.walls, facing: game.director.facing, drift: game.director.drift, pile: part.pile, room: game.director.room };
        // (One leading a rolling block in goes by the radio, on its own road.)
        const gap = hypot2(player.p[0] - cop.p[0], player.p[1] - cop.p[1]);
        const leads = leading(cop, player, gap, part);
        if (s.seen || !chase?.lastSeen || (leads && chase.seen)) s.search = null;
        else if (chase.seen && chase.radio) {
          s.search = null;
          target = huntTarget(chase.radio, chase.time - chase.radioAt);
        } else {
          // Down the player's road the way they were going, then searching round the furthest guess (the ring growing).
          const hunt = roadGuess(game.graph, chase.lastSeen, chase.unseen);
          s.searchFor -= tick;
          const reached = (p: [number, number], m: number) => hypot2(p[0] - cop.p[0], p[1] - cop.p[1]) < m;
          if (chase.unseen > PURSUIT.guessFor && (s.search ? reached(s.search.p, SEARCH_REACHED) || s.searchFor <= 0 : reached(hunt.p, 25) || chase.unseen > PURSUIT.guessFor + 6)) {
            s.search = game.searchSpot(hunt.p, SEARCH.near, searchRing(COOLDOWN.ring, chase.unseen), hunt.heading);
            s.searchFor = SEARCH_FOR;
          }
          target = s.search ? { ...s.search, speed: 0 } : hunt;
        }
        // A cop for a spot ahead, still far off: for where the player will be (its route may well take a parallel street).
        // A spot ahead along the road (it bends with the road), worked out every so often.
        s.spotIn -= tick;
        if (s.spotIn <= 0) {
          s.spotIn = SPOT_EVERY;
          const at = { ...player, z: roadLevel(car.height, 0.6) };
          // (One for the ring round a stopped player comes straight for them.)
          s.roadSpot = aheadSlot(part.slot) && !part.ring ? roadSlot(game.graph, at, part.slot, part.fit, leads ? gap + LEADING.look : 0) : null;
        }
        // Still far off: for where the player will be, if it can be there in time (planned with its route).
        const C = PURSUIT_MOVES.cutoff;
        const cutting = target === player && alert >= C.from && gap > C.far && part.slot !== 'behind' && !leads && !part.ring;
        if (!cutting) s.cutoff = null;
        else if (s.driver.replanIn <= tick) this.planCutoff(cop, player, gap, alert, tick);
        if (target === player && s.cutoff) target = s.cutoff;
        else if (target === player && s.roadSpot) target = { p: s.roadSpot.p, heading: s.roadSpot.heading, speed: player.speed };
        if (!(s.cutoff && target === s.cutoff)) toward(target, chase?.lastSeen?.z ?? 0);
        else s.driver.replanIn -= tick;
        // Same level: a player on a flyover above (or below) isn't one to drive straight at, or to bust.
        const level = Math.abs(car.height - t.y) < SAME_LEVEL;
        // Its pace: the player's car's, by the level, and more of it while it's catching up.
        const toGo = catchUpDistance(cop.p, player, part.slot);
        // Between plays too it has more to get to a spot beside or ahead. A crash takes it all for a moment.
        s.crashed = Math.max(0, s.crashed - tick);
        // The play's spots come tight only once it's formed (a sudden brake check at once).
        const settled = part.fit === 'tight' && game.director.phase !== 'form';
        s.more = s.crashed > 0 ? 0 : part.sling && s.seen ? slung(s.more, tick) : catchUp(s.more, part.slot !== 'behind' && !settled && toGo > FORMED ? toGo + PACE.forming : toGo, s.seen, alert, tick);
        if (!part.sling) s.more = closeUp(s.more, gap, alert);
        // The player pulling away inside the ring: it goes with them, as hard as when it's catching up.
        if (part.ring && s.crashed <= 0 && Math.abs(game.director.drift) > RING.rolling) s.more = Math.max(s.more, ringAt(RING.surge, alert));
        const paced = this.paced(alert, s.more, part.sling ? 0 : rushing(alert, s.more, cop.speed));
        const was = s.driver.move;
        // Driving for the player (the slot's frame); the route goes to `target` (its spot ahead, or where the player will be).
        // Between strikes the spots round the player go by the road's way, so a player weaving doesn't swing them about.
        const steady = !s.driver.move && !charging && part.fit !== 'tight' ? { ...player, heading: game.director.way } : player;
        const frame = target === player || target.p === s.roadSpot?.p ? steady : target;
        pursue(s.driver, cop, frame, s.seen && level, paced.tuning.topSpeed, tick, s.input, s.feel, part.slot, part.fit, tactic, frame === steady ? s.roadSpot : null, s.others, s.round);
        driven = paced;
        if (!was && s.driver.move) [s.moving, s.leant] = [true, false];
        // One that leaned on them until its time was up has hit.
        else if (was && !s.driver.move) endMoveOf(s, game, unit.id, s.leant);
        // A move that reaches the player's car: a PIT spins it, a ram or a swipe shoves it (an SUV's ram rolls it too); a pin keeps pushing for as long as it lasts.
        const pb = playerBody?.current;
        const move = s.driver.move;
        if (s.car && move === 'pit' && pb && session.bigHits && !session.hold) {
          // A PIT: leaning on the rear corner until the tail goes.
          s.lean = leanPit(w, b, pb, s.driver.moveSide, alert, s.lean, steeringOf(pb), tick);
          if (s.lean >= 1) {
            endMove(s.driver);
            endMoveOf(s, game, unit.id, true);
          }
        } else if (move !== 'pit') s.lean = 0;
        if (move && move !== 'pin' && !(s.car && move === 'pit') && pb && s.collider && session.bigHits && !session.hold && !s.leant && touchingBody(w, s.collider, pb)) {
          // The side the cop is on (+1 its left): a PIT pushes the tail the other way, so the nose turns toward the cop; a ram or a swipe pushes the car away.
          const side = s.driver.moveSide;
          const landed = s.car ? landStrike(w, b, pb, move, side, alert) : true;
          if (s.car) {
            // Its own physics' push (copHits.ts).
          } else if (move === 'pit') spin(pb, pitSpin(alert) * side);
          else if (move === 'ram') {
            shove(pb, side, ramShove(alert));
            rollPush(pb, ramRoll(alert) * side);
          } else if (move === 'swipe') shove(pb, side, swipeShove(alert));
          else if (move === 'shunt') spin(pb, shuntSpin(alert) * side);
          const lean = move === 'swipe' || move === 'ram' ? leanFor(alert) : 0;
          // Beside them, it keeps on pushing, toward the wall or the curb.
          if (landed && s.car && lean > 0) [s.leant, s.driver.moveFor] = [true, lean];
          else if (landed) {
            endMove(s.driver);
            endMoveOf(s, game, unit.id, true);
          }
        }
      }
      // A roadblock between it and where it's going: through a gap its car fits, or it stops short (kamote/roadblocks.ts PASSING).
      const block = roadblockAhead(game.units.roadblocks, cop, s.driver.aim);
      if (block) {
        s.gapsIn -= tick;
        if (s.gapsIn <= 0 || s.gapsOf !== block.id) {
          s.gaps = gapsAt(w, rapier, block, t.y + 1.05, b, playerBody?.current ?? null, blockers[0].current, spec.halfExtents[0] * 2);
          [s.gapsIn, s.gapsOf] = [GAPS_EVERY, block.id];
        }
        drivePassing(passRoadblock(block, cop, s.gaps, spec.halfExtents[0] * 2), cop, s.input);
      } else s.gapsOf = -1;
      input = session.hold ? PARKED : s.input;
      s.driven = driven;
    }
    // Sunk into another car: pushed back out (the player's car does its own; each pair of cops once). Only cars: props are knocked aside by the solver.
    const mine = playerBody?.current;
    const isCop = copBody(session.copColliders);
    if (!s.resting) separate(w, b, (o) => o.handle === mine?.handle || (o.handle < b.handle && isCop(o)) || notACar(isCop)(o));
    // Waiting parked (not one about to charge): asleep until it's hit or off it goes.
    if (input !== PARKED || (unit.role !== 'idle' && unit.role !== 'lurk' && unit.role !== 'block') || !this.asleep(dt)) this.drive(driven, alert, input, dt);
    // Crashes: HP lost by what it hit; a hard one can roll it (a heavy car less).
    if (s.drive.impacts !== s.crashId) [s.crashId, s.byPlayer] = [s.drive.impacts, false];
    const pb0 = playerBody?.current;
    if (s.drive.crashing && s.collider) {
      const hit = hitShare(w, s.collider, playerBody?.current ?? null, session, cop, !!s.driver.move);
      // The player into its rear corner: it's turned round.
      if (hit.player && !s.byPlayer && s.car && pb0 && !s.driver.move && playerHit(player, cop, b.linvel(), hypot2(player.p[0] - cop.p[0], player.p[1] - cop.p[1]))) playerHitsCop(w, pb0, b);
      // And into its side, at any angle: it rolls by how fast they drove into it.
      if (hit.player && !s.byPlayer && s.car && pb0) {
        const roll = sideRoll(intoSide(w, b, pb0, s.was, s.playerWas), s.weight);
        // (With another cop right beside it, which would hold it up: harder and for longer, so it goes over that one.)
        const S = TAKEDOWN.bySide;
        const held = roll !== 0 && [...session.cops].some(([id, o]) => id !== unit.id && hypot2(o.x - cop.p[0], o.y - cop.p[1]) < S.beside);
        if (roll) [s.sideRoll, s.rollFor] = held ? [roll * S.harder, S.holdBeside] : [roll, S.hold];
      }
      s.byPlayer ||= hit.player;
      // Into traffic, a wall or another cop: it has to win its speed back.
      if (!hit.player && hit.share > 0 && s.drive.impact > CRASHED) s.crashed = crashedFor(hypot2(player.p[0] - cop.p[0], player.p[1] - cop.p[1]));
      s.hp -= crashDamageStep(s.tally, s.drive.impacts, s.drive.impact, hit.share, true);
    }
    if (s.rollFor > 0) {
      s.rollFor--;
      holdRoll(b, s.sideRoll);
    }
    if (s.car) {
      const [v, p] = [b.linvel(), pb0?.linvel()];
      [s.was.x, s.was.z] = [v.x, v.z];
      [s.playerWas.x, s.playerWas.z] = [p?.x ?? 0, p?.z ?? 0];
    }
    if (inChase || (unit.role === 'leave' && game.chasing)) {
      // Hit by the player, it rolls easily; crashing into anything else, much less.
      const roll = s.byPlayer ? crashRollStep(s.roll, s.drive.impacts, s.drive.impact, s.drive.impactSide, s.drive.crashing, TAKEDOWN.byPlayer) : crashRollStep(s.roll, s.drive.impacts, s.drive.impact, s.drive.impactSide, s.drive.crashing) * TAKEDOWN.otherRoll;
      if (!s.car || !s.byPlayer) rollPush(b, copRoll(roll, s.weight) * (s.car ? TAKEDOWN.copRoll : 1));
      // Out of HP, or lying on its side or roof (or stuck leaning, still) a moment: disabled.
      s.tiltedFor = tiltStep(s.tiltedFor, upY, cop.speed, dt);
      if (!s.disabled && disabledBy(s.hp, s.tiltedFor)) {
        s.disabled = true;
        endMoveOf(s, game, unit.id, false);
        session.copDisabled(unit.id);
      }
    }
    // The player crashed into the cop (their cars touching, not just close by): a hit on a cop. A parked one counts a bump too.
    const gap = hypot2(player.p[0] - cop.p[0], player.p[1] - cop.p[1]);
    s.touchRest = Math.max(0, s.touchRest - dt);
    const touching = gap < HIT_NEAR && !!mine && !!s.collider && touchingBody(w, s.collider, mine);
    if (touching && s.car && unit.role === 'chase' && ringAt(RING.pins, alert) > 0) {
      const [dx, dy, c, si] = [cop.p[0] - car.x, cop.p[1] - car.y, Math.cos(car.heading), Math.sin(car.heading)];
      const side = sideOf([dx * c + dy * si, dy * c - dx * si]);
      if (side) pressedOn(mine!, side === 'ahead' || side === 'behind' ? side : 'beside', ringAt(RING.pins, alert));
    }
    // Only when the player hit the cop: not a cop's move into them, or a cop driving into them.
    if (touching && s.impacts >= 0 && car.impacts > s.impacts && !s.driver.move && playerHit(player, cop, b.linvel(), gap)) countHit(session);
    else if (touching && unit.role === 'idle' && Math.abs(car.speed) > TOUCH_SPEED && s.touchRest <= 0) {
      countHit(session);
      s.touchRest = TOUCH_REST;
    }
    s.impacts = car.impacts;
  }
}

/** Still well ahead of the player, going their way, with a part in a play there (a rolling block): it keeps to the road in front of it, this far on (m), while they come up. */
const LEADING = { from: 45, look: 16 };
const leading = (cop: Moving, player: Moving, gap: number, part: Part) =>
  (part.in || part.fit === 'lead') && aheadSlot(part.slot) && gap > LEADING.from && Math.cos(cop.heading - player.heading) > 0.5 && (cop.p[0] - player.p[0]) * Math.cos(player.heading) + (cop.p[1] - player.p[1]) * Math.sin(player.heading) > gap * 0.7;

/** The feelers' rays: from this far in from the car's sides (m). */
const FEELER_IN = 0.15;

/** The feelers (kamote/ai/driver.ts `Feelers`): rays from the cop's nose, against buildings and walls (`walls`) and the parking decks' columns (`columns`). What can move is seen as it is (`thingsAhead`). */
function feelAhead(
  world: RAPIER.World,
  rapier: typeof RAPIER,
  own: RAPIER.RigidBody,
  walls: Ref<RAPIER.Collider>,
  columns: Ref<RAPIER.Collider> | undefined,
  half: readonly [number, number, number],
  heading: number,
  speed: number,
  aim: readonly [number, number],
  out: Feelers,
) {
  const t = own.translation();
  const reach = feelerReach(speed);
  const wall = walls.current?.handle;
  const column = columns?.current?.handle;
  const solid = (c: { handle: number }) => c.handle === wall || c.handle === column;
  // The nose (map heading to three.js: x = cos, z = -sin), at bumper height.
  const [fx, fz] = [Math.cos(heading), -Math.sin(heading)];
  const [lx, lz] = [-Math.sin(heading), -Math.cos(heading)];
  const cast = (turn: number, side = 0) => {
    const h = heading + turn;
    const w = side * (half[0] - FEELER_IN);
    const from = { x: t.x + fx * half[2] + lx * w, y: t.y + 0.7, z: t.z + fz * half[2] + lz * w };
    const hit = world.castRay(new rapier.Ray(from, { x: Math.cos(h), y: 0, z: -Math.sin(h) }), reach, true, undefined, undefined, undefined, own, solid);
    return hit ? hit.timeOfImpact : Infinity;
  };
  // Ahead: from both front corners and its middle, whichever meets something first (a pole fits between them).
  out.ahead = Math.min(cast(0, 1), cast(0), cast(0, -1));
  out.aheadSpeed = 0;
  out.left = cast(FEELER_ANGLE, 1);
  out.right = cast(-FEELER_ANGLE, -1);
  // The rest only once there's something ahead.
  if (out.ahead === Infinity) {
    out.nearLeft = out.nearRight = out.aim = Infinity;
    return;
  }
  out.nearLeft = cast(FEELER_NEAR, 1);
  out.nearRight = cast(-FEELER_NEAR, -1);
  const to = Math.atan2(aim[1] + t.z, aim[0] - t.x) - heading;
  const turn = Math.atan2(Math.sin(to), Math.cos(to));
  out.aim = Math.abs(turn) < 1.2 ? cast(turn, Math.sign(turn)) : 0;
}

/** Lighter than this (kg) it drives through (cones, light barricades); and this much higher or lower (m) it's on another level. */
const LIGHT = 12;
const LEVEL = 2.2;

/** Everything not fixed in place ahead of a cop, as it is and moves: traffic, parked cars, props, wrecks and standing cops. Not cops on the move (kamote/ai/crowd.ts), nor `player`, whom it's after. */
function thingsAhead(world: RAPIER.World, rapier: typeof RAPIER, own: RAPIER.RigidBody, cop: Moving, player: RAPIER.RigidBody | null, cops: ReadonlySet<number>): Obstacle[] {
  const t = own.translation();
  const reach = Math.min(DODGE.most, Math.max(DODGE.least, Math.abs(cop.speed) * DODGE.look));
  const [fx, fz] = [Math.cos(cop.heading), -Math.sin(cop.heading)];
  const found = new Map<number, Obstacle>();
  world.collidersWithAabbIntersectingAabb({ x: t.x + (fx * reach) / 2, y: t.y, z: t.z + (fz * reach) / 2 }, { x: Math.abs(fx) * reach * 0.5 + 9, y: LEVEL, z: Math.abs(fz) * reach * 0.5 + 9 }, (c) => {
    const b = c.parent();
    if (!b || c.isSensor() || b.isFixed() || b.handle === own.handle || b.handle === player?.handle) return true;
    const v = b.linvel();
    if (cops.has(c.handle) && hypot2(v.x, v.z) >= ON_THE_MOVE) return true;
    if (b.mass() < LIGHT || Math.abs(b.translation().y - t.y) > LEVEL) return true;
    const kind = c.shape.type;
    const h = kind === rapier.ShapeType.Cuboid || kind === rapier.ShapeType.RoundCuboid ? c.halfExtents() : null;
    const half: [number, number] = h ? [h.z, h.x] : [0.4, 0.4];
    const known = found.get(b.handle);
    if (known) known.half = [Math.max(known.half[0], half[0]), Math.max(known.half[1], half[1])];
    else {
      const p = b.translation();
      const r = b.rotation();
      found.set(b.handle, { p: [p.x, -p.z], heading: Math.atan2(-(1 - 2 * (r.x * r.x + r.y * r.y)), 2 * (r.x * r.z + r.w * r.y)), v: [v.x, -v.z], half, cop: cops.has(c.handle) });
    }
    return true;
  });
  return [...found.values()];
}

/** Is there something in the player's lane they'll be at within `CHOKE.within` s (slower than them; `half` m to each side of their line)? */
const CHOKE = { within: 2.4, half: 1.8, from: 4 };
function inTheWay(player: Moving, things: readonly Obstacle[]): boolean {
  const [fx, fy] = [Math.cos(player.heading), Math.sin(player.heading)];
  return things.some((o) => {
    const [dx, dy] = [o.p[0] - player.p[0], o.p[1] - player.p[1]];
    const along = dx * fx + dy * fy;
    const closing = player.speed - (o.v[0] * fx + o.v[1] * fy);
    return along > CHOKE.from && closing > 2 && along < closing * CHOKE.within && Math.abs(-dx * fy + dy * fx) < CHOKE.half;
  });
}

/** Is there a building, a wall or a column in the straight way to `to`? */
function wallTo(world: RAPIER.World, rapier: typeof RAPIER, own: RAPIER.RigidBody, to: readonly [number, number], walls: Ref<RAPIER.Collider>, columns: Ref<RAPIER.Collider> | undefined): boolean {
  const t = own.translation();
  const [dx, dz] = [to[0] - t.x, -to[1] - t.z];
  const d = hypot2(dx, dz);
  if (d < 0.5) return false;
  const [wall, column] = [walls.current?.handle, columns?.current?.handle];
  return world.castRay(new rapier.Ray({ x: t.x, y: t.y + 0.7, z: t.z }, { x: dx / d, y: 0, z: dz / d }), d, true, undefined, undefined, undefined, own, (c) => c.handle === wall || c.handle === column) !== null;
}

/** A car's spec at a weight, by twentieths, made once each. */
function specFor(cache: Map<string, CarSpec>, spec: CarSpec, weight: number): CarSpec {
  const w = Math.round(weight * 20);
  const k = `own:${w}`;
  let out = cache.get(k);
  if (!out) cache.set(k, (out = weighted(spec, w / 20)));
  return out;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The cop's move is over (or it never got to finish): the chase's director hears of it; a hit gives the player a breather. */
function endMoveOf(s: { moving: boolean }, game: GameSession, id: number, hit: boolean) {
  if (!s.moving) return;
  s.moving = false;
  game.director.end(id, hit);
}

/**
 * What a crash is worth against the cop, from what it's touching (the most of them): the
 * player's car (more into the cop's side), another cop, a wall or anything fixed, or
 * anything else that moves (traffic, parked cars, props). `braced`: it's making a move.
 */
function hitShare(world: RAPIER.World, own: RAPIER.Collider, player: RAPIER.RigidBody | null, session: DriveSession, cop: Moving, braced: boolean): { share: number; player: boolean } {
  let best = 0;
  let byPlayer = false;
  world.contactPairsWith(own, (other) => {
    let touching = false;
    world.contactPair(own, other, (m) => {
      if (m.numSolverContacts() > 0) touching = true;
    });
    if (!touching) return;
    const parent = other.parent();
    let by: HitBy;
    let side = false;
    if (player && parent?.handle === player.handle) {
      by = 'player';
      byPlayer = true;
      // Into its side: the player's car off to the side of the cop's nose-to-tail line.
      const p = player.translation();
      const [dx, dy] = [p.x - cop.p[0], -p.z - cop.p[1]];
      side = Math.abs(dx * Math.cos(cop.heading) + dy * Math.sin(cop.heading)) < 0.55 * hypot2(dx, dy);
    } else if (session.copColliders.has(other.handle)) by = 'cop';
    else if (!parent || parent.isFixed()) by = 'wall';
    else by = 'traffic';
    best = Math.max(best, damageShare(by, side, braced));
  });
  return { share: best, player: byPlayer };
}

/** Did the player's car hit the cop (rather than the cop hit the player)? The player was closing on the cop faster than the cop on the player. */
function playerHit(player: Moving, cop: Moving, copVel: { x: number; z: number }, gap: number): boolean {
  if (gap < 0.1) return true;
  const [ux, uy] = [(cop.p[0] - player.p[0]) / gap, (cop.p[1] - player.p[1]) / gap];
  const mine = player.speed * (Math.cos(player.heading) * ux + Math.sin(player.heading) * uy);
  const theirs = -(copVel.x * ux - copVel.z * uy);
  return mine > 2 && mine > theirs + 0.5;
}

/** Where a unit's spot is in three.js space; with `rough` (no road was found there), an open road nearby. */
function placeAt(spot: Spot, rough: boolean, findReset: FindReset | undefined, groundY: number, free?: (pose: ResetPose) => boolean): ResetPose {
  const pose = { x: spot.p[0], y: groundY + spot.z, z: -spot.p[1], yaw: yawForHeading(spot.heading) };
  // Put back on its spot only if nothing's there now; else the nearest open road.
  return ((rough || (free && !free(pose))) && findReset?.(pose.x, spot.z, pose.z, spot.heading, free)) || pose;
}

/** How often (s) a cop coming up to a roadblock looks again at its gaps. */
const GAPS_EVERY = 0.15;

/**
 * The gaps through roadblock `b` for a car `width` m wide: what's in the way across it
 * (kamote/roadblocks.ts `sampleAcross`), in a band along the road taking in every layout's
 * rows, at barricade and car height (`y`, three.js: cones are lower): anything that moves
 * but this cop and the player's car, and the walls.
 */
function gapsAt(world: RAPIER.World, rapier: typeof RAPIER, b: ChaseRoadblock, y: number, own: RAPIER.RigidBody, player: RAPIER.RigidBody | null, walls: RAPIER.Collider | null, width: number): Gap[] {
  const xs = sampleAcross(b.w);
  const [fx, fy] = [Math.cos(b.heading), Math.sin(b.heading)];
  const [lx, ly] = [-fy, fx];
  // The band's middle, along the road from the line (+ toward where the player comes from), and its half length.
  const mid = (PASSING.front - PASSING.back) / 2;
  const shape = new rapier.Cuboid(PASSING.step / 2, 0.45, (PASSING.front + PASSING.back) / 2);
  const yaw = yawForHeading(b.heading);
  const rot = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
  const taken = xs.map((x) => {
    const [mx, my] = [b.p[0] + lx * x + fx * mid, b.p[1] + ly * x + fy * mid];
    let hit = false;
    world.intersectionsWithShape({ x: mx, y, z: -my }, rot, shape, (c) => {
      const p = c.parent();
      if (c.isSensor()) return true;
      if (c.handle === walls?.handle || (p && !p.isFixed() && p.handle !== own.handle && p.handle !== player?.handle)) {
        hit = true;
        return false;
      }
      return true;
    });
    return hit;
  });
  return openGaps(xs, taken, width + PASSING.room);
}

/** A crash of the player's into the cop. */
function countHit(session: DriveSession) {
  session.car.copHits++;
}

/** Where to put a cop behind the player (three.js space): on the road it came along, or failing that an open road nearby. */
function behindPlayer(game: GameSession, session: DriveSession, back: number, findReset: FindReset | undefined, groundY: number, free?: (pose: ResetPose) => boolean): ResetPose {
  const car = session.car;
  const height = roadLevel(car.height, 0.6);
  const spot = spawnBehind(game.graph, { p: [car.x, car.y], heading: car.heading, z: height }, back);
  if (spot) return { x: spot.p[0], y: groundY + spot.z, z: -spot.p[1], yaw: yawForHeading(spot.heading) };
  const [bx, by] = [car.x - Math.cos(car.heading) * back, car.y - Math.sin(car.heading) * back];
  return findReset?.(bx, height, -by, car.heading, free) ?? { x: bx, y: groundY + height, z: -by, yaw: yawForHeading(car.heading) };
}

/** Whether a ray from `from` reaches the player's car (its middle, nose or tail) without a building, wall or structure in the way. */
function sees(
  world: RAPIER.World,
  rapier: typeof RAPIER,
  own: RAPIER.RigidBody,
  blockers: Ref<RAPIER.Collider>[],
  from: { x: number; y: number; z: number },
  car: DriveSession['car'],
): boolean {
  const handles = new Set(blockers.map((b) => b.current?.handle).filter((h): h is number => h !== undefined));
  const [fx, fz] = [Math.cos(car.heading), -Math.sin(car.heading)];
  for (const along of [0, 1.8, -1.8]) {
    const to = { x: car.x + fx * along, y: car.height + BODY, z: -car.y + fz * along };
    const d = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
    const len = hypot3(d.x, d.y, d.z);
    if (len < 0.5) return true;
    const dir = { x: d.x / len, y: d.y / len, z: d.z / len };
    const hit = world.castRay(new rapier.Ray(from, dir), len, true, undefined, undefined, undefined, own, (c) => handles.has(c.handle));
    if (!hit) return true;
  }
  return false;
}
