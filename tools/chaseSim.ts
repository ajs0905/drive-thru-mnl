/**
 * A whole chase without a screen: the real map's collision, the real police force and game
 * session, every cop on its real body and driving (scene/copBody.ts), and a player driven by
 * the autopilot from one far place to the next. What the cops did is counted, so a change to
 * how they drive can be measured before it's played (`npm run bench:chase`, and
 * tests/chaseSim.test.ts).
 *
 * Left out: traffic, parked cars, props and the roadblocks' pieces (the cops' cars are there).
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import { inputFromKeys, NO_KEYS } from '../src/car/controls';
import { COPS } from '../src/car/cops';
import type { CarSpec } from '../src/car/spec';
import { resetOnGround, stepVehicle } from '../src/car/vehicle';
import { GameSession, type CarState } from '../src/game/session';
import { seeded } from '../src/map/hash';
import type { MapData } from '../src/map/types';
import { crashRollStep, newCrashRoll } from '../src/kamote/takedowns';
import { anchorPose } from '../src/routing/graph';
import { CopBody } from '../src/scene/copBody';
import { DriveSession } from '../src/scene/driveSession';
import { rollPush } from '../src/scene/takedownBodies';
import { AUTOPILOT, drive, newPilot, type Pilot } from '../src/sim/autopilot';
import { createSim, GROUND_Y, startAt, stepSimRead } from '../src/sim/headless';

export interface ChaseRun {
  level: number;
  car: CarSpec;
  seconds: number;
  seed: string;
  /** The player's top speed on straights (m/s). */
  pace: number;
  /** The player stops for good after this long (s): how the cops box in a stopped car. */
  stopAt?: number;
}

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
  /** Time a physics step takes for the cops' own driving (ms), all of them together. */
  ms: number;
}

/** The first seconds aren't counted: the force is still coming in. */
const SETTLE = 12;

export function runChase(rapier: typeof RAPIER, map: MapData, run: ChaseRun): ChaseStats {
  const random = Math.random;
  const rand = seeded(`chase-${run.seed}`);
  Math.random = rand;
  const top = AUTOPILOT.top;
  AUTOPILOT.top = run.pace;
  try {
    return chase(rapier, map, run, rand);
  } finally {
    Math.random = random;
    AUTOPILOT.top = top;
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
  const session = new DriveSession();
  session.spec = run.car;
  const player = { current: sim.body };
  const blockers = [{ current: sim.walls }, { current: sim.structures }, { current: null }];
  const bodies = new Map<number, { cop: CopBody; body: RAPIER.RigidBody; track: { p: [number, number]; t: number; trying: boolean }[]; nowhere: number; onWall: boolean }>();

  const keys = { ...NO_KEYS };
  const roll = newCrashRoll();
  let pilot: Pilot | null = null;
  const still = { for: 0, back: 0 };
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
    drive(pilot, [c.x, c.y], c.heading, c.speed, keys);
    // Held up: back off a moment, then on (by another way if it lost its route).
    still.for = Math.abs(c.speed) < 1.2 ? still.for + world.timestep : 0;
    if (still.for > 1.2) [still.back, still.for] = [1.4, 0];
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
  const sum = { cops: 0, copTime: 0, near1: 0, near3: 0, copOnCop: 0, onWall: 0, wallCrashes: 0, stuck: 0, longestStuck: 0, wrecked: 0, dropped: 0, hits: 0, speed: 0, time: 0, ms: 0, steps: 0 };
  const chasingWas = new Set<number>();
  const end = game.moves.end.bind(game.moves);
  game.moves.end = (id, hit, now, level) => {
    if (hit && sim.time > SETTLE) sum.hits++;
    end(id, hit, now, level);
  };
  const dt = world.timestep;

  for (let i = 0; i < run.seconds / dt; i++) {
    // The player, as Car.tsx reports it.
    stepVehicle(sim.vc, sim.body, sim.spec, sim.state, inputFromKeys(steer()), dt);
    const push = crashRollStep(roll, sim.state.impacts, sim.state.impact, sim.state.impactSide, sim.state.crashing);
    if (session.bigHits) rollPush(sim.body, push);
    const t0 = performance.now();
    for (const b of bodies.values()) b.cop.step();
    sum.ms += performance.now() - t0;
    sum.steps++;
    world.step();
    stepSimRead(sim, dt);
    if (sim.stuck > 2) {
      resetOnGround(world, rapier, sim.body, sim.spec, GROUND_Y);
      sim.stuck = 0;
    }
    Object.assign(session.car, { x: sim.x, y: sim.y, height: sim.height, heading: sim.heading, speed: sim.speed, placed: true, impacts: sim.state.impacts, impact: sim.state.impact, crashing: sim.state.crashing });
    if (i % 2) continue;

    // A frame, 30 a second: the reports, the game, the cars in and out.
    const frame = dt * 2;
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
    if (game.chase) game.chase = { ...game.chase, level: run.level, heat: [0, 30, 70, 120][run.level - 1]};
    // Busted, or got away: that's the end of it.
    if (game.chase && game.chase.phase !== 'chasing') {
      endedAt = sim.time;
      busted = game.chase.phase === 'busted';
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
      bodies.set(u.id, { cop: new CopBody(u, body, start, { world, rapier, game, session, groundY: GROUND_Y, blockers, player }), body, track: [], nowhere: 0, onWall: false });
    }

    // What they did.
    if (sim.time < SETTLE) continue;
    sum.time += frame;
    sum.speed += Math.abs(sim.speed) * frame;
    let close = 0;
    const now = new Set<number>();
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
        if (!touching || Math.max(Math.abs(b.cop.s.vc.currentVehicleSpeed()), Math.hypot(v?.x ?? 0, v?.z ?? 0)) < 1.5) return;
        if (session.copColliders.has(o.handle)) cop = true;
        else if (o.handle === sim.walls?.handle || o.handle === sim.structures?.handle) wall = true;
      });
      if (cop) sum.copOnCop += frame;
      if (wall) sum.onWall += frame;
      if (wall && !b.onWall && b.cop.s.drive.impact > 3) sum.wallCrashes++;
      b.onWall = wall;
      // Getting nowhere: its track over the last 3 s.
      // (A cop waiting its turn behind the others isn't stuck: it has to be trying to move.)
      const { input, driver } = b.cop.s;
      b.track.push({ p: [t.x, t.z], t: sim.time, trying: input.throttle > 0.25 || driver.mode === 'back' || driver.mode === 'turn' });
      while (b.track[0].t < sim.time - 3) b.track.shift();
      const moved = Math.max(...b.track.map((q) => Math.hypot(q.p[0] - t.x, q.p[1] - t.z)));
      if (sim.time - b.track[0].t > 2.8 && moved < 3 && gap > 12 && b.track.filter((q) => q.trying).length > b.track.length * 0.6) {
        b.nowhere += frame;
        sum.stuck += frame;
        sum.longestStuck = Math.max(sum.longestStuck, b.nowhere);
      } else b.nowhere = 0;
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
    speed: sum.speed / sum.time,
    ms: sum.ms / sum.steps,
  };
}
