/**
 * The game session on the real map, headless: every place and run resolves and routes,
 * and a whole delivery played by a fake car driving the route polyline pays into the
 * wallet.
 */
import { describe, expect, it } from 'vitest';
import bgcRaw from '../../public/data/bgc.json?raw';
import type { MapData } from '../map/types';
import { CHASE } from '../kamote/chase';
import { anchorPose } from '../routing/graph';
import { pointOnRoute } from '../routing/route';
import { EVENTS, parseEvents } from './events';
import { ARRIVE } from './run';
import { GameSession, type CarState, type Pose } from './session';
import type { SaveStorage } from './save';

const map = JSON.parse(bgcRaw) as MapData;
const memory = (): SaveStorage => {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};
const car = (p: [number, number], heading: number, speed = 0): CarState => ({ p, heading, height: 0, speed, accel: 0, drifting: false, impacts: 0, impact: 0, crashing: false });

describe('events', () => {
  it('rejects broken files', () => {
    expect(() => parseEvents(null)).toThrow();
    expect(() => parseEvents({ version: 1, places: [], runs: [{ id: 'x', name: 'X', kind: 'courier', cargo: 'c', from: 'a', to: 'b' }] })).toThrow();
    expect(() => parseEvents({ ...EVENTS, places: [...EVENTS.places, EVENTS.places[0]] })).toThrow();
  });

  it('puts every place at a clear curb and gives every run a route of a sensible length', () => {
    const game = new GameSession(memory());
    game.setMap(map);
    expect(game.runs.map((r) => r.id)).toEqual(EVENTS.runs.map((r) => r.id));
    for (const def of EVENTS.places) expect(game.place(def.id), def.id).toBeDefined();
    for (const r of game.runs) {
      const plan = game.plan(r.id)!;
      expect(plan, r.id).not.toBeNull();
      expect(plan.route.length, r.id).toBeGreaterThan(500);
      expect(plan.route.length, r.id).toBeLessThan(4000);
      expect(plan.target).toBeGreaterThan(plan.route.time);
    }
  });
});

describe('a delivery, start to finish', () => {
  it('teleports to the pickup, counts down, follows the route and pays out', () => {
    const game = new GameSession(memory());
    game.setMap(map);
    const teleports: Pose[] = [];
    game.teleport = (pose) => teleports.push(pose);
    const run = game.runs[0];
    game.teleportStart(run.id);
    expect(teleports).toHaveLength(1);
    expect(game.run?.phase).toBe('intro');
    expect(game.holding).toBe(true);
    expect(game.blocking).toBe(false);
    const start = teleports[0];
    game.tick(car(start.p, start.heading), 1 / 60);
    game.begin();
    expect(game.holding).toBe(true);
    for (let t = 0; t <= ARRIVE.countdown + 0.1; t += 0.1) game.tick(car(start.p, start.heading), 0.1);
    expect(game.run?.phase).toBe('running');
    expect(game.gps?.kind).toBe('dropoff');
    // Drive the planned route at 15 m/s.
    const route = game.plan(run.id)!.route;
    for (let s = 0; s < route.length; s += 15 / 10) {
      const at = pointOnRoute(route, s);
      game.tick(car(at.p, at.heading, 15), 0.1);
    }
    const end = game.place(run.to)!;
    for (let t = 0; t < 1; t += 0.1) game.tick(car(end.p, end.heading), 0.1);
    expect(game.run?.phase).toBe('done');
    const net = game.run!.result!.receipt!.net;
    expect(net).toBeGreaterThan(0);
    expect(game.save.pesos).toBe(net);
    expect(game.save.best[run.id].time).toBeCloseTo(game.run!.time);
    expect(game.run!.passed).toBe(game.run!.checkpoints.length);
    game.closeResult();
    expect(game.run).toBeNull();
  });

  it('routes to the pickup with DRIVE THERE, re-plans when the car strays, and abandons cleanly', () => {
    const game = new GameSession(memory());
    game.setMap(map);
    const run = game.runs[1];
    const away = game.place(game.runs[0].to)!;
    game.tick(car(away.p, away.heading), 1 / 60);
    game.driveThere(run.id);
    expect(game.run?.phase).toBe('to-pickup');
    expect(game.gps?.kind).toBe('pickup');
    const first = game.gps!.route;
    // Off the route for a while: a new one from where the car is.
    const stray = game.place(game.runs[2].to)!;
    for (let t = 0; t < 2; t += 0.1) game.tick(car(stray.p, stray.heading, 10), 0.1);
    expect(game.gps!.route).not.toBe(first);
    game.abandon();
    expect(game.run).toBeNull();
    expect(game.gps).toBeNull();
  });
});

describe("Kamote Mode's violation watch", () => {
  /** A fake car speeding along the first run's route at 100 km/h for `seconds`. */
  const speed = (game: GameSession, seconds: number) => {
    const plan = game.plan(game.runs[0].id)!;
    for (let t = 0; t < seconds; t += 0.05) {
      const at = pointOnRoute(plan.route, 50 + (t * 100) / 3.6);
      game.tick(car(at.p, at.heading, 100 / 3.6), 0.05);
    }
  };

  it('is off unless turned on (?debug for now)', () => {
    const game = new GameSession(memory());
    game.setMap(map);
    speed(game, 3);
    expect(game.violations).toEqual([]);
    expect(game.toasts).toEqual([]);
  });

  it('turned on, shows a violation as a toast for a moment', () => {
    const game = new GameSession(memory());
    game.setMap(map);
    game.watchViolations = true;
    speed(game, 3);
    expect(game.violations.map((v) => v.kind)).toContain('speeding');
    expect(game.toasts.map((t) => t.text)).toContain('OVERSPEEDING');
    // A few seconds later, gone (the car stopped where it was).
    const last = game.lastCarPosition!;
    for (let t = 0; t < 4; t += 0.1) game.tick(car(last, 0), 0.1);
    expect(game.toasts).toEqual([]);
  });
});

describe("Kamote Mode's chase", () => {
  const ready = () => {
    const game = new GameSession(memory());
    game.setMap(map);
    return game;
  };
  const near = (seen: boolean, distance: number, speed = 0): CarState => ({ ...car([0, 0], 0, speed), cop: { seen, distance } });

  it('starts from KAMOTE, not during a run, and locks out runs and teleports while on', () => {
    const game = ready();
    const id = game.runs[0].id;
    expect(game.startChase()).toBe(true);
    expect(game.chasing).toBe(true);
    expect(game.startChase()).toBe(false);
    game.teleportStart(id);
    game.driveThere(id);
    expect(game.run).toBeNull();
    game.endChase();
    game.teleportStart(id);
    expect(game.run).not.toBeNull();
    expect(game.startChase()).toBe(false);
  });

  it('waits for its cop, then busts a player stopped beside it, which stops the game for the result', () => {
    const game = ready();
    game.startChase();
    for (let t = 0; t < 10; t += 0.1) game.tick(car([0, 0], 0), 0.1); // no cop on the road yet
    expect(game.chase?.time).toBe(0);
    for (let t = 0; t < 7; t += 0.1) game.tick(near(true, 6), 0.1);
    expect(game.chase?.phase).toBe('busted');
    expect(game.chasing).toBe(false);
    expect(game.blocking).toBe(true);
    game.endChase();
    expect(game.chase).toBeNull();
    expect(game.blocking).toBe(false);
  });

  it('lets the player get away out of sight, and counts a fresh cop for each chase', () => {
    const game = ready();
    game.startChase();
    const first = game.chaseId;
    for (let t = 0; t < CHASE.lostTime + 1; t += 0.1) game.tick(near(false, 200, 20), 0.1);
    expect(game.chase?.phase).toBe('escaped');
    game.endChase();
    game.startChase();
    expect(game.chaseId).toBe(first + 1);
  });
});

describe("a cop's route to the player", () => {
  const game = new GameSession(memory());
  game.setMap(map);
  const g = game.graph;
  // A long two-way road on the main network.
  const e = g.edges.findIndex((x) => x.forward && x.twin >= 0 && x.main && x.length - x.trimStart - x.trimEnd > 120);
  const at = (s: number, back = false) => {
    const pose = anchorPose(g, { edge: e, s });
    const side = Math.min(g.edges[e].w / 4, 2) * (back ? 1 : -1); // the right-hand lane either way
    const h = pose.heading + (back ? Math.PI : 0);
    return { p: [pose.p[0] - Math.sin(pose.heading) * side, pose.p[1] + Math.cos(pose.heading) * side] as [number, number], heading: h, z: pose.z };
  };
  const s0 = g.edges[e].trimStart + 30;

  it('comes straight down the road to a player it faces, instead of round the block', () => {
    const r = game.copRoute(at(s0 + 40, true), at(s0))!;
    expect(r.length).toBeLessThan(60);
  });

  it('follows a player ahead of it, and turns round for one behind it', () => {
    expect(game.copRoute(at(s0), at(s0 + 40))!.length).toBeLessThan(60);
    expect(game.copRoute(at(s0 + 40), at(s0))!.length).toBeLessThan(60);
  });

  it('goes the wrong way down a one-way after a player who did, where the GPS would go round', () => {
    const oneway = g.edges.findIndex((x) => x.oneway && !x.roundabout && x.main && x.length - x.trimStart - x.trimEnd > 120);
    const x = g.edges[oneway];
    const pose = (s: number, heading: number) => ({ ...anchorPose(g, { edge: oneway, s }), heading });
    const back = anchorPose(g, { edge: oneway, s: x.trimStart + 30 }).heading + Math.PI;
    const cop = pose(x.trimStart + 90, back);
    const player = pose(x.trimStart + 30, back);
    expect(game.copRoute(cop, player)!.length).toBeLessThan(80);
  });
});
