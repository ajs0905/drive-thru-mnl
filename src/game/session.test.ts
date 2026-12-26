/**
 * The game session on the real map, headless: every place and run resolves and routes,
 * and a whole delivery played by a fake car driving the route polyline pays into the
 * wallet.
 */
import { describe, expect, it } from 'vitest';
import bgcRaw from '../../public/data/bgc.json?raw';
import type { MapData } from '../map/types';
import { COOLDOWN, EVADE, FINES } from '../kamote/chase';
import { SLOW } from '../kamote/takedowns';
import { LAY_LOW } from '../kamote/layLow';
import { LATE_FAIL } from './cargo';
import { anchorPose } from '../routing/graph';
import { pointOnRoute } from '../routing/route';
import { CARGO_TYPES, EVENTS, parseEvents } from './events';
import { ARRIVE } from './run';
import { CARGO_HIT, GameSession, type CarState, type Pose } from './session';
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

  it('shows what a crash cost the cargo, for a moment', () => {
    const game = new GameSession(memory());
    game.setMap(map);
    const starts: Pose[] = [];
    game.teleport = (pose) => starts.push(pose);
    game.teleportStart(game.runs[0].id);
    const at = car(starts[0].p, starts[0].heading);
    game.tick(at, 0.1);
    game.begin();
    for (let t = 0; t <= ARRIVE.countdown + 0.1; t += 0.1) game.tick(at, 0.1);
    expect(game.cargoHit).toBeNull();
    const crash = { ...at, impacts: 1, impact: 8 };
    game.tick({ ...crash, crashing: true }, 0.1);
    game.tick(crash, 0.1);
    const lost = Math.round(100 - game.run!.integrity);
    expect(lost).toBeGreaterThan(0);
    expect(game.cargoHit).toMatchObject({ lost });
    for (let t = 0; t < CARGO_HIT.time + 0.2; t += 0.1) game.tick(crash, 0.1);
    expect(game.cargoHit).toBeNull();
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

describe("Kamote Mode's violations", () => {
  const speed = (game: GameSession, seconds: number) => {
    const plan = game.plan(game.runs[0].id)!;
    for (let t = 0; t < seconds; t += 0.05) {
      const at = pointOnRoute(plan.route, 50 + (t * 100) / 3.6);
      game.tick(car(at.p, at.heading, 100 / 3.6), 0.05);
    }
  };

  it('are watched, but with no cop to see them there are no toasts (all of them with ?debug)', () => {
    const game = new GameSession(memory());
    game.setMap(map);
    speed(game, 3);
    expect(game.violations.map((v) => v.kind)).toContain('speeding');
    expect(game.toasts).toEqual([]);
    expect(game.chase).toBeNull();
  });

  it('with ?debug, show as a toast for a moment', () => {
    const game = new GameSession(memory());
    game.setMap(map);
    game.allToasts = true;
    speed(game, 3);
    expect(game.toasts.map((t) => t.text)).toContain('OVERSPEEDING');
    // A few seconds later, gone (the car stopped where it was).
    const last = game.lastCarPosition!;
    for (let t = 0; t < 4; t += 0.1) game.tick(car(last, 0), 0.1);
    expect(game.toasts).toEqual([]);
  });

  it('start a chase when a cop on the road sees one, with that cop first', () => {
    const game = new GameSession(memory());
    game.setMap(map);
    const plan = game.plan(game.runs[0].id)!;
    // An idle unit right there, watching.
    const unit = game.units.list[0] ?? (game.tick(car(pointOnRoute(plan.route, 50).p, 0), 0.1), game.units.list[0]);
    for (let t = 0; t < 3; t += 0.05) {
      const at = pointOnRoute(plan.route, 50 + (t * 100) / 3.6);
      game.tick({ ...car(at.p, at.heading, 100 / 3.6), cops: [{ id: unit.id, p: at.p, seen: true, distance: 20 }] }, 0.05);
      if (game.chase) break;
    }
    expect(game.chase?.seenViolations.speeding).toBe(1);
    expect(game.units.get(unit.id)?.role).toBe('chase');
    expect(game.toasts.map((t) => t.text)).toContain('OVERSPEEDING');
  });
});

describe("Kamote Mode's chase", () => {
  const ready = () => {
    const game = new GameSession(memory());
    game.setMap(map);
    return game;
  };
  /** The chase's first cop on the road, seeing the player or not, this far. */
  const near = (game: GameSession, seen: boolean, distance: number, speed = 0): CarState => {
    const id = game.units.active[0]?.id ?? -1;
    return { ...car([0, 0], 0, speed), cops: [{ id, p: [distance, 0], seen, distance }] };
  };

  it('starts from KAMOTE, not during a run, and locks out runs and teleports while on', () => {
    const game = ready();
    const id = game.runs[0].id;
    expect(game.startChase()).toBe(true);
    expect(game.chasing).toBe(true);
    expect(game.locked).not.toBeNull();
    expect(game.startChase()).toBe(false);
    game.teleportStart(id);
    game.driveThere(id);
    expect(game.run).toBeNull();
    game.endChase();
    game.teleportStart(id);
    expect(game.run).not.toBeNull();
    expect(game.startChase()).toBe(false);
  });

  it('can start at a higher level, for testing', () => {
    const game = ready();
    game.startChase(5);
    expect(game.chase?.level).toBe(5);
    game.tick(near(game, true, 30, 20), 0.1);
    expect(game.chase?.level).toBe(5);
  });

  it('waits for its cop, then busts a player stopped beside it, fines them, and stops the game for the result', () => {
    const game = ready();
    game.updateSave((s) => ({ ...s, pesos: 2000 }));
    game.startChase();
    for (let t = 0; t < 10; t += 0.1) game.tick(car([0, 0], 0), 0.1); // no cop on the road yet
    expect(game.chase?.time).toBe(0);
    for (let t = 0; t < 7; t += 0.1) game.tick(near(game, true, 6), 0.1);
    expect(game.chase?.phase).toBe('busted');
    expect(game.chasing).toBe(false);
    expect(game.blocking).toBe(true);
    expect(game.chaseEnd).toMatchObject({ fine: FINES[0], before: 2000, after: 2000 - FINES[0], number: 1 });
    expect(game.save.pesos).toBe(2000 - FINES[0]);
    game.endChase();
    expect(game.chase).toBeNull();
    expect(game.blocking).toBe(false);
    expect(game.units.active).toEqual([]);
  });

  it('lets the player get away out of sight and pays out, and counts each chase', () => {
    const game = ready();
    game.startChase();
    const first = game.chaseId;
    for (let t = 0; t < EVADE.time[0] + COOLDOWN.time[0] + 1; t += 0.1) game.tick(near(game, false, 200, 20), 0.1);
    expect(game.chase?.phase).toBe('escaped');
    expect(game.chaseEnd?.payout?.total).toBeGreaterThan(0);
    expect(game.save.pesos).toBe(game.chaseEnd!.after);
    expect(game.save.bestGetaway).toBe(1);
    game.endChase();
    game.startChase();
    expect(game.chaseId).toBe(first + 1);
  });
});

describe("the manhunt's rammer", () => {
  const manhunt = () => {
    const game = new GameSession(memory());
    game.setMap(map);
    game.updateSave((s) => ({ ...s, pesos: 60_000 }));
    game.startChase();
    game.chase = { ...game.chase!, time: 1300, level: 5, disabled: 8 };
    return game;
  };

  it('shows the hit in slow motion before the result: the chase over, the fine paid, the car no longer the player\'s to drive', () => {
    const game = manhunt();
    expect(game.stepCrash(0.1)).toBe(1);
    game.wreckComing();
    expect(game.stepCrash(0.1)).toBe(SLOW.before);
    expect(game.holding).toBe(false); // still theirs to swerve with
    game.wreck();
    expect(game.chase?.phase).toBe('totaled');
    expect(game.chasing).toBe(false);
    expect(game.holding).toBe(true);
    expect(game.chaseEnd).toMatchObject({ fine: 25_000, before: 60_000, after: 35_000, number: 1 });
    expect(game.save.chases[0]).toMatchObject({ away: false, level: 5, totaled: true });
    let shown = 0;
    while (game.crash && shown < 10) {
      expect(game.stepCrash(0.1)).toBeLessThanOrEqual(1);
      shown += 0.1;
    }
    expect(shown).toBeCloseTo(SLOW.shown, 0);
    expect(game.stepCrash(0.1)).toBe(1);
    // The wreck counts once.
    game.wreck();
    expect(game.save.busted).toBe(1);
    game.endChase();
    expect([game.chase, game.crash, game.holding]).toEqual([null, null, false]);
  });

  it('goes back to full speed when it never comes to a hit, and never takes the wallet below zero', () => {
    const game = manhunt();
    game.wreckComing();
    for (let t = 0; t < SLOW.coming + 0.1; t += 0.1) game.stepCrash(0.1);
    expect(game.crash).toBeNull();
    expect(game.chasing).toBe(true);
    game.updateSave((s) => ({ ...s, pesos: 300 }));
    game.wreck();
    expect(game.save.pesos).toBe(0);
  });
});

describe('a chase on the road', () => {
  it('takes in a patrol that sees the player', () => {
    const game = new GameSession(memory());
    game.setMap(map);
    const plan = game.plan(game.runs[0].id)!;
    const at = pointOnRoute(plan.route, 50);
    for (let t = 0; t < 3; t += 0.1) game.tick(car(at.p, at.heading), 0.1);
    game.startChase();
    const patrol = game.units.list.find((u) => u.role === 'patrol')!;
    game.tick({ ...car(at.p, at.heading), cops: [{ id: patrol.id, p: at.p, seen: true, distance: 30 }] }, 0.1);
    expect(game.units.get(patrol.id)?.role).toBe('chase');
  });
});

describe('cops alerted after a run', () => {
  it('a delivery with too many violations leaves the cops alerted near the drop-off, locking runs until the LAY LOW bar runs out', () => {
    const game = new GameSession(memory());
    game.setMap(map);
    const def = game.runs[0];
    const teleports: Pose[] = [];
    game.teleport = (pose) => teleports.push(pose);
    game.teleportStart(def.id);
    const start = teleports[0];
    game.tick(car(start.p, start.heading), 1 / 60);
    game.begin();
    for (let t = 0; t <= ARRIVE.countdown + 0.1; t += 0.1) game.tick(car(start.p, start.heading), 0.1);
    // Speeding all the way (100 km/h), then stopped at the drop-off.
    const route = game.plan(def.id)!.route;
    for (let s = 0; s < route.length; s += 100 / 3.6 / 20) {
      const at = pointOnRoute(route, s);
      game.tick(car(at.p, at.heading, 100 / 3.6), 0.05);
    }
    expect(game.runViolations).toBeGreaterThan(0);
    game.runViolations = LAY_LOW.from;
    const end = game.place(def.to)!;
    for (let t = 0; t < 1; t += 0.1) game.tick(car(end.p, end.heading), 0.1);
    expect(game.run?.phase).toBe('done');
    expect(game.layLow).not.toBeNull();
    expect(game.layLow!.near).toBe(game.place(def.to)!.name);
    expect(game.locked).toContain('alerted');
    game.closeResult();
    game.teleportStart(def.id);
    expect(game.run).toBeNull();
    for (let t = 0; t < LAY_LOW.most + 1; t += 0.5) game.tick(car(end.p, end.heading), 0.5);
    expect(game.layLow).toBeNull();
    expect(game.locked).toBeNull();
  });

  it('a failed run can be tried again at once, whatever happened on the way', () => {
    const game = new GameSession(memory());
    game.setMap(map);
    const def = game.runs[0];
    const teleports: Pose[] = [];
    game.teleport = (pose) => teleports.push(pose);
    game.teleportStart(def.id);
    const start = teleports[0];
    game.tick(car(start.p, start.heading), 1 / 60);
    game.begin();
    for (let t = 0; t <= ARRIVE.countdown + 0.1; t += 0.1) game.tick(car(start.p, start.heading), 0.1);
    game.runViolations = 20;
    for (let t = 0; t < game.plan(def.id)!.target * LATE_FAIL + 2; t += 0.5) game.tick(car(start.p, start.heading), 0.5);
    expect(game.run?.phase).toBe('failed');
    expect(game.locked).toBeNull();
    game.closeResult();
    game.teleportStart(def.id);
    expect(game.run).not.toBeNull();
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

describe('the tablet', () => {
  it('sorts twelve runs into six packages and six food orders', () => {
    const game = new GameSession(memory());
    game.setMap(map);
    const modes = game.runs.map((r) => CARGO_TYPES[r.type].mode);
    expect([modes.filter((m) => m === 'package').length, modes.filter((m) => m === 'food').length]).toEqual([6, 6]);
    expect(new Set(game.runs.map((r) => r.type)).size).toBe(12);
    for (const r of game.runs) expect(game.plan(r.id)?.route.length, r.id).toBeGreaterThan(400);
  });

  it('puts the car at the garage, but not during a run', () => {
    const game = new GameSession(memory());
    game.setMap(map);
    const poses: unknown[] = [];
    game.setTeleport((p) => poses.push(p));
    expect(game.toGarage()).toBe(true);
    expect(poses).toHaveLength(1);
    game.teleportStart('morning-parcels');
    expect(game.toGarage()).toBe(false);
  });

  it('holds the car while a trip loads', () => {
    const game = new GameSession(memory());
    expect(game.holding).toBe(false);
    game.park(true);
    expect(game.holding).toBe(true);
  });

  it('lists the five hideouts nearest first, with a way to each', () => {
    const game = new GameSession(memory());
    game.setMap(map);
    const a = game.place('bay-26th')!;
    game.tick(car(a.p, a.heading), 1 / 60);
    const list = game.hideoutList();
    expect(list).toHaveLength(5);
    expect(list.every((h) => h.route !== null)).toBe(true);
    expect(list.map((h) => h.meters)).toEqual(list.map((h) => h.meters).sort((x, y) => x - y));
  });
});
