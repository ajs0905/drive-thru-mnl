import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import bgcRaw from '../../public/data/bgc.json?raw';
import { PARKED_MODELS, PARKED_PAINTS } from '../car/parked';
import { PLAYER_CARS } from '../car/playerCars';
import { yawForHeading } from '../car/spawn';
import { STREET_HANDLING } from '../physics/handling';
import { GameCar, playerHandling } from '../physics/playerCar';
import type { MapData } from '../map/types';
import { buildRoadGraph } from '../routing/graph';
import { parkingRoom, TrafficSim, type Agent } from '../traffic/sim';
import { READY, stepTraffic, trafficBodies } from './trafficBodies';

beforeAll(async () => {
  await RAPIER.init();
});

const map = JSON.parse(bgcRaw) as MapData;
const graph = buildRoadGraph(map);
const room = parkingRoom(map.roads, map.parked ?? []);
const GROUND = 0.2;

/**
 * A world with flat ground, the traffic around a spot on the map, and a box for the
 * player's car (the sedan's size and mass). Returns a traffic car on a long straight
 * stretch, moving, with the player parked well off to the side.
 */
function setup(seed: string, old = false, light = false) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.createCollider(RAPIER.ColliderDesc.cuboid(3000, 0.5, 3000).setTranslation(0, GROUND - 0.5, 0).setFriction(0.8));
  const player = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, GROUND + 0.1, 0).setCanSleep(false));
  world.createCollider(RAPIER.ColliderDesc.cuboid(0.95, 0.6, 2.2).setTranslation(0, 0.6, 0).setMass(1200).setFriction(0.5), player);
  const sim = new TrafficSim(graph, { count: 12, models: PARKED_MODELS.map((m) => ({ size: [m.size[0], m.size[1]], weight: m.weight })), paints: PARKED_PAINTS.map((p) => p.weight), room, seed });
  const bodies = trafficBodies(old);
  const step = () => {
    stepTraffic(sim, bodies, world, RAPIER, player);
    world.step();
  };
  // Let traffic fill in around a spot in the middle of BGC, the player out of the way.
  const spot: [number, number] = [0, 0];
  player.setTranslation({ x: spot[0], y: GROUND + 0.1, z: -spot[1] }, true);
  for (let i = 0; i < 240; i++) step();
  // `light`: a small car, not a van or a pickup. Whoever comes by first.
  const find = () => sim.agents.find((a) => {
    const e = graph.edges[a.edge];
    return !a.knocked && a.v > 4 && !e.roundabout && a.s > 25 && e.length - a.s > 50 && Math.abs(a.steer) < 0.03 && a.z < 0.1 && (!light || PARKED_MODELS[a.model].mass <= 700);
  });
  let target = find();
  for (let i = 0; i < 60 * 30 && !target; i++) { step(); target = find(); }
  return { world, player, sim, bodies, step, target };
}

/** Puts the player's box beside or behind a traffic car (`along` m ahead of its center, `right` m to its right) moving with it, plus a push (m/s, forward and to the left). */
function aim(player: RAPIER.RigidBody, a: Agent, along: number, right: number, forward: number, left: number) {
  const [c, s] = [Math.cos(a.heading), Math.sin(a.heading)];
  // Map: forward (c, s), right (s, -c). Three.js: x = map x, z = -map y.
  const [mx, my] = [a.x + c * along + s * right, a.y + s * along - c * right];
  const yaw = yawForHeading(a.heading);
  player.setTranslation({ x: mx, y: GROUND + 0.02, z: -my }, true);
  player.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
  const [vx, vy] = [c * (a.v + forward) - s * left, s * (a.v + forward) + c * left];
  player.setLinvel({ x: vx, y: 0, z: -vy }, true);
  player.setAngvel({ x: 0, y: 0, z: 0 }, true);
}

const turned = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

describe('bumping traffic on the old physics', () => {
  it('turns a car tapped on its rear quarter a little, the nose swinging away from the side it was hit', () => {
    const { player, bodies, step, target } = setup('pit', true);
    expect(target).toBeDefined();
    const a = target!;
    const heading = a.heading;
    // From its right, at the rear quarter, closing at 5 m/s sideways.
    aim(player, a, -1.6, 2.4, 0, 5);
    let spin = 0;
    for (let i = 0; i < 60 * 1.5; i++) {
      step();
      const b = bodies.map.get(a.id);
      if (a.knocked && b) spin = Math.max(spin, Math.abs(b.angvel().y));
    }
    expect(a.knocked).toBe(true);
    expect(spin).toBeGreaterThan(0.3);
    // Hit on the right at the back: the tail goes left, the nose turns right (clockwise on the map: heading goes down).
    // A weighted nudge, not a spin: turned a little, never a fishtail.
    const d = Math.atan2(Math.sin(a.heading - heading), Math.cos(a.heading - heading));
    expect(d).toBeLessThan(-0.08);
    expect(d).toBeGreaterThan(-0.4);
    expect(spin).toBeLessThanOrEqual(1.21);
  });

  it('shoves a car hit square from behind along the road, hardly turning it, and puts it back in the flow once it settles', () => {
    const { player, bodies, step, target } = setup('rear', true);
    const a = target!;
    const heading = a.heading;
    const speed = a.v;
    // Right behind it, 6 m/s faster.
    aim(player, a, -(a.len / 2 + 2.3), 0, 6, 0);
    let fastest = 0;
    for (let i = 0; i < 60; i++) {
      step();
      const b = bodies.map.get(a.id);
      if (a.knocked && b) fastest = Math.max(fastest, Math.hypot(b.linvel().x, b.linvel().z));
    }
    expect(a.knocked).toBe(true);
    expect(fastest).toBeGreaterThan(speed + 1.5);
    expect(turned(a.heading, heading)).toBeLessThan(0.12);
    // The player's car didn't bounce back off it as off a wall: still going forward.
    const pv = player.linvel();
    expect(pv.x * Math.cos(heading) - pv.z * Math.sin(heading)).toBeGreaterThan(0);
    // The player stops and backs off; the car rolls to a rest and drives on.
    player.setLinvel({ x: 0, y: 0, z: 0 }, true);
    const pt = player.translation();
    player.setTranslation({ x: pt.x - Math.cos(heading) * 15, y: pt.y, z: pt.z + Math.sin(heading) * 15 }, true);
    for (let i = 0; i < 60 * 12 && a.knocked; i++) {
      player.setLinvel({ x: 0, y: 0, z: 0 }, true);
      step();
    }
    expect(a.knocked).toBe(false);
    expect(bodies.map.get(a.id)?.isKinematic()).toBe(true);
    expect(bodies.loose.has(a.id)).toBe(false);
  });
});

/** The Hot Hatch on the new car model, in place of the box, coasting; and one traffic car alone on its road, held at `speed` m/s. */
function hatch(seed: string, speed: number, light = false) {
  const s = setup(seed, false, light);
  const a = s.target!;
  for (let i = s.player.numColliders() - 1; i >= 0; i--) s.world.removeCollider(s.player.collider(i), false);
  s.player.enableCcd(true);
  const car = new GameCar(RAPIER, s.world, s.player, playerHandling(PLAYER_CARS['hot-hatch'])!);
  for (let i = s.sim.agents.length - 1; i >= 0; i--) if (s.sim.agents[i] !== a) s.sim.agents.splice(i, 1);
  a.v = speed;
  const step = () => {
    a.v0 = Math.max(0.01, speed);
    car.step({ throttle: 0, brake: 0, steer: 0, handbrake: false }, s.world.timestep);
    s.step();
    // Only this one: no new cars in.
    for (let i = s.sim.agents.length - 1; i >= 0; i--) if (s.sim.agents[i] !== a) s.sim.agents.splice(i, 1);
  };
  /** The player's forward speed along the way the traffic car was going. */
  const h = a.heading;
  const forward = () => s.player.linvel().x * Math.cos(h) - s.player.linvel().z * Math.sin(h);
  return { ...s, a, car, step, forward };
}

const uprightness = (b: RAPIER.RigidBody) => 1 - 2 * (b.rotation().x ** 2 + b.rotation().z ** 2);

describe('traffic on the new car physics', () => {
  it('is kinematic far from anything that could hit it, a real body just before, and follows the simulation all the same', () => {
    const { player, bodies, step, a, sim } = hatch('ready', 8);
    aim(player, a, -30, 0, 0, 0);
    step();
    step();
    expect(bodies.map.get(a.id)?.isKinematic()).toBe(true);
    // Alongside at its speed, not touching.
    aim(player, a, 0, 3, 0, 0);
    for (let i = 0; i < 40; i++) {
      step();
      const t = bodies.map.get(a.id)!.translation();
      if (i < 2) continue;
      expect(bodies.map.get(a.id)!.isDynamic()).toBe(true);
      expect(Math.hypot(t.x - a.x, t.z + a.y)).toBeLessThan(0.02);
    }
    expect(a.knocked).toBe(false);
    // Left behind: kinematic again after a moment.
    aim(player, a, -60, 0, -6, 0);
    for (let i = 0; i < 60 * READY.calm + 5; i++) step();
    expect(sim.agents).toContain(a);
    expect(bodies.map.get(a.id)!.isKinematic()).toBe(true);
  });

  it('is hit like a car, not a wall: 80 km/h into 30 leaves both near 58, without a dip, sinking in or lifting off', () => {
    const { world, player, bodies, step, a, car, forward } = hatch('wall3', 30 / 3.6);
    aim(player, a, -(a.len / 2 + 2.6), 0, 50 / 3.6, 0);
    car.reset();
    let [slowest, deepest, highest] = [Infinity, 0, 0];
    for (let i = 0; i < 30; i++) {
      step();
      slowest = Math.min(slowest, forward());
      const b = bodies.map.get(a.id)!;
      highest = Math.max(highest, b.translation().y - GROUND);
      for (let j = 0; j < player.numColliders(); j++) for (let k = 0; k < b.numColliders(); k++) world.contactPair(player.collider(j), b.collider(k), (m) => { for (let n = 0; n < m.numContacts(); n++) deepest = Math.max(deepest, -m.contactDist(n)); });
    }
    expect(a.knocked).toBe(true);
    expect(slowest * 3.6).toBeGreaterThan(50);
    expect(slowest * 3.6).toBeLessThan(66);
    const v = bodies.map.get(a.id)!.linvel();
    expect(Math.hypot(v.x, v.z) * 3.6).toBeGreaterThan(50);
    expect(deepest).toBeLessThan(0.12);
    expect(highest).toBeLessThan(0.15);
  });

  it('rocks from a hit in its side at 50 km/h, and goes over from one at 100', () => {
    for (const [kmh, over] of [[50, false], [100, true]] as const) {
      const { player, bodies, step, a, car } = hatch('side', 0, true);
      aim(player, a, 0, 3.6, 0, kmh / 3.6);
      // Facing it.
      const yaw = yawForHeading(a.heading + Math.PI / 2);
      player.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
      car.reset();
      let least = 1;
      for (let i = 0; i < 180; i++) {
        step();
        least = Math.min(least, uprightness(bodies.map.get(a.id)!));
      }
      expect(a.knocked).toBe(true);
      if (over) expect(least).toBeLessThan(0.3);
      else expect(least).toBeGreaterThan(0.9);
    }
  });

  it.each([150, 300])('is not knocked through a thin wall at %i km/h', (kmh) => {
    const { world, player, bodies, step, a, car } = hatch('thin', 0);
    const [c, s] = [Math.cos(a.heading), Math.sin(a.heading)];
    const yaw = yawForHeading(a.heading);
    // A wall like the map's (triangles, no thickness) 4 m past its nose.
    const at = a.len / 2 + 4;
    const wall = [[-15, 0], [15, 0], [15, 6], [-15, 6]].flatMap(([x, y]) => [a.x + c * at - s * x, y, -(a.y + s * at + c * x)]);
    world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(wall), new Uint32Array([0, 1, 2, 0, 2, 3])));
    aim(player, a, -(a.len / 2 + 2.6), 0, kmh / 3.6, 0);
    player.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    car.reset();
    const from = [a.x, a.y];
    let furthest = 0;
    for (let i = 0; i < 90; i++) {
      step();
      const t = bodies.map.get(a.id)!.translation();
      furthest = Math.max(furthest, (t.x - from[0]) * c + (-t.z - from[1]) * s);
    }
    expect(a.knocked).toBe(true);
    expect(furthest).toBeGreaterThan(2);
    expect(furthest).toBeLessThan(at);
  });

  it('brakes to a stop after a hit, stands on its wheels asleep, and drives on once there is room', () => {
    const { player, bodies, step, a, car } = hatch('rest', 30 / 3.6);
    aim(player, a, -(a.len / 2 + 2.6), 0, 20 / 3.6, 0);
    car.reset();
    for (let i = 0; i < 30; i++) step();
    expect(a.knocked).toBe(true);
    const body = bodies.map.get(a.id)!;
    // The player stays by it: it can't leave yet.
    let slept = false;
    for (let i = 0; i < 60 * 8; i++) {
      const t = body.translation();
      const [c, s] = [Math.cos(a.heading), Math.sin(a.heading)];
      player.setTranslation({ x: t.x + s * 4, y: GROUND, z: t.z + c * 4 }, true);
      player.setLinvel({ x: 0, y: 0, z: 0 }, true);
      step();
      slept ||= body.isSleeping();
    }
    expect(slept).toBe(true);
    expect(a.knocked).toBe(true);
    expect(uprightness(body)).toBeGreaterThan(0.995);
    // Standing on the road: the wheels' centers a tire's radius over it.
    const model = bodies.cars.get(a.id)!.car;
    for (let i = 0; i < 4; i++) expect(body.translation().y + model.wheel(i).y - GROUND).toBeCloseTo(STREET_HANDLING[a.model].wheelRadius, 1);
    player.setTranslation({ x: player.translation().x + 25, y: GROUND, z: player.translation().z + 25 }, true);
    for (let i = 0; i < 60 * 3 && a.knocked; i++) step();
    expect(a.knocked).toBe(false);
  });
});
