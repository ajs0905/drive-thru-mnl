/**
 * A whole chase without a screen: the real map's collision, the real police force and game
 * session, every cop on its real body and driving (scene/copBody.ts), and a player driven by
 * the autopilot from one far place to the next. What the cops did is counted, so a change to
 * how they drive can be measured before it's played (`npm run bench:chase`, and
 * tests/chaseSim.test.ts).
 *
 * With `street`, the traffic, parked cars, street furniture and roadblock pieces are there
 * too (tools/street.ts), and the odd things a player notices are counted: cops standing on
 * an open road, driving away, spinning round, swerving, or driving into what's in the way.
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import { inputFromKeys, NO_KEYS } from '../src/car/controls';
import { COPS } from '../src/car/cops';
import { yawForHeading } from '../src/car/spawn';
import { caught } from '../src/kamote/chase';
import { spawnBehind } from '../src/kamote/pursuit';
import { isCarBody } from '../src/car/parked';
import type { CarSpec } from '../src/car/spec';
import { restLift } from '../src/car/spec';
import { resetOnGround, stepVehicle } from '../src/car/vehicle';
import { GameCar, NEW_LIFT, playerHandling } from '../src/physics/playerCar';
import { GameSession, type CarState } from '../src/game/session';
import { seeded } from '../src/map/hash';
import type { MapData } from '../src/map/types';
import { crashRollStep, newCrashRoll, TAKEDOWN } from '../src/kamote/takedowns';
import { anchorPose } from '../src/routing/graph';
import { CopBody } from '../src/scene/copBody';
import { DriveSession } from '../src/scene/driveSession';
import { rollPush, touchingBody } from '../src/scene/takedownBodies';
import { AUTOPILOT, drive, newPilot, type Pilot } from '../src/sim/autopilot';
import { createSim, GROUND_Y, startAt, stepSimRead } from '../src/sim/headless';
import { Street } from './street';

export interface ChaseRun {
  level: number;
  car: CarSpec;
  seconds: number;
  seed: string;
  /** The player's top speed on straights (m/s). */
  pace: number;
  /** The player stops for good after this long (s): how the cops box in a stopped car. */
  stopAt?: number;
  /** With traffic, parked cars, street furniture and roadblock pieces (slower to run). */
  street?: boolean;
  /** The player, the cops and the traffic on the old ray-cast vehicle instead of the new car model (to compare). */
  oldPhysics?: boolean;
  /** Never busted: the player is put on another road nearby instead, and the chase goes on to the end of its time (to see more of what the cops do). */
  unbustable?: boolean;
  /** Told once a frame, before the cops' turn. */
  tick?: (time: number, game: GameSession, session: DriveSession, speed: number) => void;
  /** Told what every chasing cop is doing, each frame (to trace a chase). */
  watch?: (now: CopNow) => void;
}

/** A chasing cop in a frame, for `ChaseRun.watch`; `odd`, what's wrong with its driving now. */
export interface CopNow {
  time: number;
  id: number;
  slot: string;
  mode: string;
  odd: Odd | null;
  gap: number;
  cop: { p: [number, number]; heading: number; speed: number };
  player: { p: [number, number]; heading: number; speed: number };
  body: CopBody;
}

/** Driving that looks wrong: standing still while the chase drives on, going away from a player it sees, turning round and round, swerving from side to side. */
export type Odd = 'standing' | 'leaving' | 'spinning' | 'swerving';
const ODD = {
  /** Over this long (s), on a road of its own this far from the player (m), the player faster than `moving` (m/s). */
  over: 2,
  gap: 15,
  moving: 4,
  /** Standing: moved less than this (m). Leaving: further off by this (m), by its own driving. Spinning: turned this much in all (rad). Swerving: this many changes of side with the wheels over `lock` of full lock, at `fast` m/s or more. */
  still: 2,
  away: 22,
  turned: 5,
  sides: 4,
  lock: 0.5,
  fast: 8,
};

/** What the cops did in a run. Shares are of the chasing cops' time, or of the chase's (`seconds` left after `SETTLE`). */
export interface ChaseStats {
  /** Chasing cops on the road at once, and the median of how far each is from the player (m). */
  cops: number;
  gap: number;
  /** How long the chase lasted (s), whether it ended in a bust (1) or not (0: got away, or the time ran out), and how much of it was counted (s). */
  lasted: number;
  busted: number;
  counted: number;
  /** Share of the chase with at least one cop, and with three, within 25 m. */
  near1: number;
  near3: number;
  /** Cops touching each other, and scraping or crashing into walls: shares of their time; crashes into walls a minute, per cop. */
  copOnCop: number;
  onWall: number;
  wallCrashes: number;
  /** Wanting to drive but getting nowhere (under 3 m in 3 s, over 12 m from the player): a share of their time, and how long the longest took (s). */
  stuck: number;
  longestStuck: number;
  /** Cops wrecked by their own driving, and cops the chase dropped. */
  wrecked: number;
  dropped: number;
  /** Hits that landed on the player a minute, and the player's average speed (m/s). */
  hits: number;
  speed: number;
  /** Hits a minute that landed less than `AGAIN` s after another (before the player has the car back); hard knocks a minute from cops that weren't striking; and the share of the chase with two or more striking. */
  again: number;
  knocks: number;
  several: number;
  /** Times a minute level 5's rammer wrecked the player's car. */
  totaled: number;
  /** Shares of the cops' time spent driving oddly (`Odd`). */
  standing: number;
  leaving: number;
  spinning: number;
  swerving: number;
  /** Cars (traffic and parked) and street furniture each cop drives into a minute. */
  carHits: number;
  propHits: number;
  /** Time a physics step takes for the cops' own driving (ms), all of them together; for the traffic; and for the engine itself. */
  ms: number;
  trafficMs: number;
  engineMs: number;
  /** Traffic cars lying or standing about after a hit, on average. */
  hitCars: number;
}

/** A hit this soon (s) after the last one came too soon. */
const AGAIN = 3;
/** A knock: a crash with a cop that changes the player's speed by more than this (m/s). */
const KNOCK = 3;

/** The first seconds aren't counted: the force is still coming in. */
const SETTLE = 12;

export function runChase(rapier: typeof RAPIER, map: MapData, run: ChaseRun): ChaseStats {
  const random = Math.random;
  const rand = seeded(`chase-${run.seed}`);
  Math.random = rand;
  const { top, slowest } = AUTOPILOT;
  // Someone being chased takes the bends faster than someone delivering.
  Object.assign(AUTOPILOT, { top: run.pace, slowest: 10 });
  try {
    return chase(rapier, map, run, rand);
  } finally {
    Math.random = random;
    Object.assign(AUTOPILOT, { top, slowest });
  }
}

function chase(rapier: typeof RAPIER, map: MapData, run: ChaseRun, rand: () => number): ChaseStats {
  const game = new GameSession(null);
  game.setMap(map);
  const graph = game.graph;
  const main = graph.edges.map((e, i) => (e.main && e.length > 60 && Math.max(...e.z) < 0.3 ? i : -1)).filter((i) => i >= 0);
  const place = () => anchorPose(graph, { edge: main[Math.floor(rand() * main.length)], s: 30 });
  const from = place();
  const sim = createSim(rapier, map, startAt([from.p[0], from.p[1]], from.heading, run.car), run.car);
  const { world } = sim;
  // The player on the new car model, as Car.tsx has it: its own colliders and wheels.
  const handling = run.oldPhysics ? null : playerHandling(run.car);
  const car = handling ? new GameCar(rapier, world, sim.body, handling) : null;
  if (car) {
    for (let i = sim.body.numColliders() - 1; i >= 0; i--) {
      const c = sim.body.collider(i);
      if (!car.colliders.includes(c)) world.removeCollider(c, false);
    }
    world.removeVehicleController(sim.vc);
    sim.state = car.drive;
    sim.speedOf = () => car.speed();
    const t = sim.body.translation();
    sim.body.setTranslation({ x: t.x, y: t.y - restLift(run.car) + NEW_LIFT, z: t.z }, true);
  }
  /** Puts the player somewhere (where it is by default), on the ground. */
  const putDown = (at?: Parameters<typeof resetOnGround>[5]) => {
    resetOnGround(world, rapier, sim.body, sim.spec, GROUND_Y, at, car ? NEW_LIFT : undefined);
    car?.reset();
  };
  const session = new DriveSession();
  session.spec = run.car;
  const player = { current: sim.body };
  const blockers = [{ current: sim.walls }, { current: sim.structures }, { current: null }];
  const bodies = new Map<number, { cop: CopBody; body: RAPIER.RigidBody; track: { p: [number, number]; t: number; trying: boolean; heading: number; side: number; gap: number; toward: number; free: boolean }[]; nowhere: number; onWall: boolean; hit: Map<number, number> }>();

  const street = run.street ? new Street(rapier, world, map, game, [from.p[0], from.p[1]], run.oldPhysics) : null;
  let aside = 0;
  const keys = { ...NO_KEYS };
  const roll = newCrashRoll();
  let pilot: Pilot | null = null;
  const still = { for: 0, back: 0, round: 0, side: 4 };
  const steer = () => {
    const c = sim;
    if (run.stopAt !== undefined && c.time > run.stopAt) return Object.assign(keys, NO_KEYS, { handbrake: true, down: c.speed > 1 });
    if (!pilot || pilot.done || pilot.s > pilot.route.length - 25) {
      for (let k = 0; k < 12; k++) {
        const to = place();
        const route = game.patrolRoute({ p: [c.x, c.y], heading: c.heading, z: Math.max(0, c.height - 0.6) }, to);
        if (route && route.length > 500) {
          pilot = newPilot(route);
          break;
        }
      }
    }
    if (!pilot) return keys;
    // Round the traffic: the route followed that much to the side.
    const side = still.round > 0 ? still.side : (street?.dodge({ p: [c.x, c.y], heading: c.heading }, c.speed, session.cops.values()) ?? 0);
    still.round -= world.timestep;
    aside += Math.max(-0.14, Math.min(0.14, side - aside));
    drive(pilot, [c.x + Math.sin(c.heading) * aside, c.y - Math.cos(c.heading) * aside], c.heading, c.speed, keys);
    // Held up: back off a moment, then on (by another way if it lost its route).
    still.for = Math.abs(c.speed) < 1.2 ? still.for + world.timestep : 0;
    // Then round it, one side and the next time the other.
    if (still.for > 0.7) Object.assign(still, { back: 1.5, for: 0, round: 4, side: -still.side });
    if (still.back > 0) {
      still.back -= world.timestep;
      [keys.up, keys.down] = [false, true];
      [keys.left, keys.right] = [keys.right, keys.left];
      if (still.back <= 0) pilot = null;
    }
    return keys;
  };

  const state: CarState = { p: [0, 0], heading: 0, height: 0, speed: 0, accel: 0, drifting: false, impacts: 0, impact: 0, crashing: false, damage: 0 };
  let endedAt: number | null = null;
  let busted = false;
  const gaps: number[] = [];
  const sum = { cops: 0, copTime: 0, near1: 0, near3: 0, copOnCop: 0, onWall: 0, wallCrashes: 0, stuck: 0, longestStuck: 0, wrecked: 0, dropped: 0, hits: 0, again: 0, knocks: 0, several: 0, totaled: 0, standing: 0, leaving: 0, spinning: 0, swerving: 0, carHits: 0, propHits: 0, speed: 0, time: 0, ms: 0, trafficMs: 0, engineMs: 0, hitCars: 0, steps: 0 };
  const chasingWas = new Set<number>();
  let lastHit = -99;
  let knockOf = -1;
  const end = game.director.end.bind(game.director);
  game.director.end = (id, hit) => {
    if (hit && sim.time > SETTLE) {
      sum.hits++;
      if (sim.time - lastHit < AGAIN) sum.again++;
    }
    if (hit) lastHit = sim.time;
    end(id, hit);
  };
  const dt = world.timestep;

  for (let i = 0; i < run.seconds / dt; i++) {
    // The player, as Car.tsx reports it.
    if (car) car.step(inputFromKeys(steer()), dt);
    else stepVehicle(sim.vc, sim.body, sim.spec, sim.state, inputFromKeys(steer()), dt);
    const push = crashRollStep(roll, sim.state.impacts, sim.state.impact, sim.state.impactSide, sim.state.crashing);
    if (session.bigHits) rollPush(sim.body, push * (car ? TAKEDOWN.newRoll : 1));
    const t0 = performance.now();
    for (const b of bodies.values()) b.cop.step();
    sum.ms += performance.now() - t0;
    sum.steps++;
    const t1 = performance.now();
    street?.step(sim.body, session);
    const t2 = performance.now();
    world.step();
    sum.trafficMs += t2 - t1;
    sum.engineMs += performance.now() - t2;
    sum.hitCars += street?.hit ?? 0;
    stepSimRead(sim, dt);
    if (sim.stuck > 2) {
      putDown();
      sim.stuck = 0;
    }
    Object.assign(session.car, { x: sim.x, y: sim.y, height: sim.height, heading: sim.heading, speed: sim.speed, placed: true, impacts: sim.state.impacts, impact: sim.state.impact, crashing: sim.state.crashing });
    if (i % 2) continue;

    // A frame, 30 a second: the reports, the game, the cars in and out.
    const frame = dt * 2;
    street?.frame({ p: [sim.x, sim.y], heading: sim.heading }, frame);
    for (const b of bodies.values()) {
      const t = b.body.translation();
      const r = b.body.rotation();
      const distance = b.cop.look(frame);
      const heading = Math.atan2(-(1 - 2 * (r.x * r.x + r.y * r.y)), 2 * (r.x * r.z + r.w * r.y));
      const bearing = Math.atan2(-t.z - sim.y, t.x - sim.x) - sim.heading;
      b.cop.report(t, heading, distance, Math.cos(bearing) > 0.7);
    }
    Object.assign(state, { p: [sim.x, sim.y], heading: sim.heading, height: Math.max(0, sim.height - 0.6), speed: sim.speed, impacts: sim.state.impacts, impact: sim.state.impact, crashing: sim.state.crashing, disabled: session.takeDisabled() });
    state.cops = [...session.cops].map(([id, c]) => ({ id, p: [c.x, c.y], seen: c.seen, distance: c.distance, onScreen: c.onScreen }));
    if (!game.chase && sim.time > 0.5) game.startChase();
    game.watchViolations = false;
    game.tick(state, frame);
    session.bigHits = game.chasing;
    // Held at the level: it's the driving that's measured.
    if (game.chase) game.chase = { ...game.chase, level: run.level, heat: [0, 30, 70, 120, 120][run.level - 1] };
    // Wrecked by level 5's rammer: counted (with nothing in slow motion here).
    game.stepCrash(frame);
    if (game.chase?.phase === 'totaled') {
      sum.totaled++;
      game.crash = null;
      if (run.unbustable) game.chase = { ...game.chase, phase: 'chasing', bust: 1 };
    }
    if (run.unbustable && game.chase && game.chase.bust > 0.9) {
      game.chase = { ...game.chase, bust: 0 };
      const at = spawnBehind(graph, { p: [sim.x, sim.y], heading: sim.heading, z: 0 }, 90) ?? { ...place(), z: 0 };
      putDown({ x: at.p[0], y: GROUND_Y, z: -at.p[1], yaw: yawForHeading(at.heading) });
      pilot = null;
    }
    run.tick?.(sim.time, game, session, sim.speed);
    // Busted, or got away: that's the end of it.
    if (game.chase && game.chase.phase !== 'chasing') {
      endedAt = sim.time;
      busted = caught(game.chase);
      break;
    }
    const live = new Set(game.units.list.filter((u) => u.live).map((u) => u.id));
    for (const [id, b] of bodies) {
      if (live.has(id)) continue;
      b.cop.dispose();
      world.removeRigidBody(b.body);
      bodies.delete(id);
    }
    for (const u of game.units.list) {
      if (!u.live || bodies.has(u.id)) continue;
      const start = CopBody.start(u, undefined, GROUND_Y);
      const { tuning } = COPS[u.kind];
      const body = world.createRigidBody(rapier.RigidBodyDesc.dynamic().setTranslation(start.x, start.y + 0.3, start.z).setAngularDamping(tuning.angularDamping).setLinearDamping(tuning.linearDamping).setCcdEnabled(true).setCanSleep(false));
      bodies.set(u.id, { cop: new CopBody(u, body, start, { world, rapier, game, session, groundY: GROUND_Y, blockers, player, oldPhysics: run.oldPhysics }), body, track: [], nowhere: 0, onWall: false, hit: new Map() });
    }

    // What they did.
    if (sim.time < SETTLE) continue;
    sum.time += frame;
    sum.speed += Math.abs(sim.speed) * frame;
    let close = 0;
    const now = new Set<number>();
    const striking = [...bodies.values()].filter((b) => b.cop.s.driver.move && b.cop.s.driver.move !== 'pin').length;
    if (striking >= 2) sum.several += frame;
    // A hard knock from a cop that isn't striking (and didn't just).
    const { impacts, impact, crashing } = sim.state;
    if (crashing && impact > KNOCK && impacts !== knockOf && sim.time - lastHit > 0.5) {
      for (const b of bodies.values()) {
        if (b.cop.s.driver.move || !touchingBody(world, b.cop.s.collider, sim.body)) continue;
        knockOf = impacts;
        sum.knocks++;
        break;
      }
    }
    for (const u of game.units.list) {
      const b = bodies.get(u.id);
      if (chasingWas.has(u.id) && u.role === 'disabled') sum.wrecked++;
      if (chasingWas.has(u.id) && u.role === 'leave') sum.dropped++;
      if (!b || u.role !== 'chase') continue;
      now.add(u.id);
      const t = b.body.translation();
      const gap = Math.hypot(t.x - sim.x, -t.z - sim.y);
      sum.copTime += frame;
      gaps.push(gap);
      if (gap < 25) close++;
      let [cop, wall] = [false, false];
      world.contactPairsWith(b.cop.s.collider, (o) => {
        let touching = false;
        world.contactPair(b.cop.s.collider, o, (m) => {
          if (m.numSolverContacts() > 0) touching = true;
        });
        // Parked against something isn't a crash: one of them has to be moving.
        const v = o.parent()?.linvel();
        if (!touching || Math.max(Math.abs(b.cop.speed()), Math.hypot(v?.x ?? 0, v?.z ?? 0)) < 1.5) return;
        if (session.copColliders.has(o.handle)) cop = true;
        else if (o.handle === sim.walls?.handle || o.handle === sim.structures?.handle) wall = true;
        else if (street && o.parent() && o.parent()?.handle !== sim.body.handle && !o.parent()?.isFixed()) {
          // Once for each thing (its body: a car has several colliders), unless it's a while later.
          const thing = o.parent()!.handle;
          if (sim.time - (b.hit.get(thing) ?? -9) > 2) sum[isCarBody(o.parent()?.userData) ? 'carHits' : 'propHits']++;
          b.hit.set(thing, sim.time);
        }
      });
      if (cop) sum.copOnCop += frame;
      if (wall) sum.onWall += frame;
      if (wall && !b.onWall && b.cop.s.drive.impact > 3) sum.wallCrashes++;
      b.onWall = wall;
      // Getting nowhere: its track over the last 3 s.
      // (A cop waiting its turn behind the others isn't stuck: it has to be trying to move.)
      const { input, driver } = b.cop.s;
      const report = session.cops.get(u.id);
      const heading = report?.heading ?? 0;
      const speed = b.cop.speed();
      const toward = speed * Math.cos(Math.atan2(sim.y + t.z, sim.x - t.x) - heading);
      // Left to itself: not striking, and not just hit.
      const free = !driver.move && !b.cop.s.drive.crashing;
      b.track.push({ p: [t.x, t.z], t: sim.time, trying: input.throttle > 0.25 || driver.mode === 'back' || driver.mode === 'turn', heading, side: speed > ODD.fast && Math.abs(input.steer) > ODD.lock ? Math.sign(input.steer) : 0, gap, toward: toward * frame, free });
      while (b.track[0].t < sim.time - 3) b.track.shift();
      const moved = Math.max(...b.track.map((q) => Math.hypot(q.p[0] - t.x, q.p[1] - t.z)));
      if (sim.time - b.track[0].t > 2.8 && moved < 3 && gap > 12 && b.track.filter((q) => q.trying).length > b.track.length * 0.6) {
        b.nowhere += frame;
        sum.stuck += frame;
        sum.longestStuck = Math.max(sum.longestStuck, b.nowhere);
      } else b.nowhere = 0;
      const odd = oddity(b.track, sim.time, Math.abs(sim.speed), report?.seen ?? false);
      if (odd) sum[odd] += frame;
      run.watch?.({ time: sim.time, id: u.id, slot: u.part.slot, mode: report?.mode ?? '', odd, gap, cop: { p: [t.x, -t.z], heading, speed }, player: { p: [sim.x, sim.y], heading: sim.heading, speed: sim.speed }, body: b.cop });
    }
    if (close >= 1) sum.near1 += frame;
    if (close >= 3) sum.near3 += frame;
    chasingWas.clear();
    for (const id of now) chasingWas.add(id);
  }
  world.free();
  sum.time = Math.max(sum.time, 1e-6);
  sum.copTime = Math.max(sum.copTime, 1e-6);
  gaps.sort((a, b) => a - b);
  const minutes = sum.time / 60;
  return {
    cops: sum.copTime / sum.time,
    lasted: endedAt ?? run.seconds,
    busted: busted ? 1 : 0,
    counted: sum.time,
    gap: gaps[gaps.length >> 1] ?? 0,
    near1: sum.near1 / sum.time,
    near3: sum.near3 / sum.time,
    copOnCop: sum.copOnCop / sum.copTime,
    onWall: sum.onWall / sum.copTime,
    wallCrashes: sum.wallCrashes / (sum.copTime / 60),
    stuck: sum.stuck / sum.copTime,
    longestStuck: sum.longestStuck,
    wrecked: sum.wrecked / minutes,
    dropped: sum.dropped / minutes,
    hits: sum.hits / minutes,
    again: sum.again / minutes,
    knocks: sum.knocks / minutes,
    totaled: sum.totaled / minutes,
    several: sum.several / sum.time,
    standing: sum.standing / sum.copTime,
    leaving: sum.leaving / sum.copTime,
    spinning: sum.spinning / sum.copTime,
    swerving: sum.swerving / sum.copTime,
    carHits: sum.carHits / (sum.copTime / 60),
    propHits: sum.propHits / (sum.copTime / 60),
    speed: sum.speed / sum.time,
    ms: sum.ms / sum.steps,
    trafficMs: sum.trafficMs / sum.steps,
    engineMs: sum.engineMs / sum.steps,
    hitCars: sum.hitCars / sum.steps,
  };
}

/** What's odd about a cop's last few seconds (`ODD`), if anything. */
function oddity(track: { p: [number, number]; t: number; heading: number; side: number; gap: number; toward: number; free: boolean }[], time: number, playerSpeed: number, seen: boolean): Odd | null {
  const last = track.filter((q) => q.t >= time - ODD.over);
  const [a, z] = [last[0], last[last.length - 1]];
  if (z.t - a.t < ODD.over * 0.9 || last.some((q) => !q.free)) return null;
  let [turned, sides, side] = [0, 0, 0];
  for (let i = 1; i < last.length; i++) {
    const d = last[i].heading - last[i - 1].heading;
    turned += Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
    if (last[i].side && last[i].side !== side) [sides, side] = [sides + 1, last[i].side];
  }
  if (turned > ODD.turned) return 'spinning';
  if (sides >= ODD.sides) return 'swerving';
  if (last.some((q) => q.gap < ODD.gap) || playerSpeed < ODD.moving) return null;
  if (Math.hypot(z.p[0] - a.p[0], z.p[1] - a.p[1]) < ODD.still) return 'standing';
  return seen && -last.reduce((n, q) => n + q.toward, 0) > ODD.away ? 'leaving' : null;
}
