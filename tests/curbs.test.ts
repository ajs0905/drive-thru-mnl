/**
 * Curbs in the real physics on the real map: every player's car takes them at any speed and
 * angle without tipping over, without a crash counted and nearly without losing speed; it gets
 * up one from standing; and on its roof it lies on the sidewalk, not in it.
 */
import { readFileSync } from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { NO_KEYS } from '../src/car/controls';
import { PLAYER_CAR_IDS, PLAYER_CARS } from '../src/car/playerCars';
import { c5Works } from '../src/geometry/c5Works';
import { pointInRing } from '../src/geometry/polygon';
import { STREET_Y } from '../src/geometry/streets';
import { seeded } from '../src/map/hash';
import { unpack } from '../src/map/streets';
import type { MapData, Point } from '../src/map/types';
import { createSim, startAt, stepSim, type SimCar } from '../src/sim/headless';

const map = JSON.parse(readFileSync('public/data/bgc.json', 'utf8')) as MapData;

beforeAll(async () => {
  await RAPIER.init();
});

/** Spots on straight stretches of curb with room on both sides: the point and the curb's heading, asphalt on its left. */
function spots(car: SimCar, count: number, room: number): { p: Point; along: number }[] {
  const rand = seeded('curbs');
  const list: { a: Point; b: Point }[] = [];
  for (const l of map.streets!.curb) { const p = unpack(l); for (let i = 1; i < p.length; i++) if (Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]) > 6) list.push({ a: p[i - 1], b: p[i] }); }
  const out: { p: Point; along: number }[] = [];
  for (let n = 0; n < 5000 && out.length < count; n++) {
    const { a, b } = list[Math.floor(rand() * list.length)];
    const p: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (!pointInRing(p, map.playable!)) continue;
    let free = true;
    for (let k = 0; k < 120 && free; k++) for (const y of [0.65, 1.1]) {
      const t = (k / 120) * 2 * Math.PI;
      free &&= !car.world.castRay(new RAPIER.Ray({ x: p[0], y, z: -p[1] }, { x: Math.cos(t), y: 0, z: -Math.sin(t) }), room, true, undefined, undefined, undefined, car.body);
    }
    if (free) out.push({ p, along: Math.atan2(b[1] - a[1], b[0] - a[0]) });
  }
  return out;
}

const uprightOf = (car: SimCar) => { const r = car.body.rotation(); return 1 - 2 * (r.x * r.x + r.z * r.z); };

function put(car: SimCar, p: Point, heading: number, speed: number, height = 0) {
  const s = startAt(p, heading, car.spec, false, height);
  car.body.setTranslation({ x: s.x, y: s.y, z: s.z }, true);
  car.body.setRotation({ x: 0, y: Math.sin(s.yaw / 2), z: 0, w: Math.cos(s.yaw / 2) }, true);
  car.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
  car.body.setLinvel({ x: Math.cos(heading) * speed, y: 0, z: -Math.sin(heading) * speed }, true);
  car.car!.reset();
  car.stuck = 0;
}

describe('curbs', () => {
  for (const id of PLAYER_CAR_IDS) {
    it(`${id}: over a curb at 30 to 100 km/h, square on and at an angle, and up one from standing`, () => {
      const car = createSim(RAPIER, map, startAt([0, 0], 0, PLAYER_CARS[id]), PLAYER_CARS[id]);
      car.world.step();
      const at = spots(car, 4, 12);
      expect(at.length).toBe(4);
      for (const { p, along } of at) for (const kmh of [30, 60, 100]) for (const angle of [90, 35]) {
        const v = kmh / 3.6;
        const h = along - (angle * Math.PI) / 180;
        put(car, [p[0] - Math.cos(h) * 6, p[1] - Math.sin(h) * 6], h, v);
        const before = car.state.impacts;
        for (let t = 0; t < 14 / v; t += 1 / 60) {
          stepSim(RAPIER, car, { ...NO_KEYS, up: car.speed < v });
          expect(uprightOf(car)).toBeGreaterThan(0.94);
        }
        expect(car.state.impacts, `a crash at ${p} at ${kmh} km/h, ${angle} degrees`).toBe(before);
        expect(car.speed).toBeGreaterThan(v * 0.93);
      }
      for (const { p, along } of at) {
        const h = along - Math.PI / 2;
        const back = car.spec.halfExtents[2] + 0.05;
        put(car, [p[0] - Math.cos(h) * back, p[1] - Math.sin(h) * back], h, 0);
        for (let i = 0; i < 150; i++) stepSim(RAPIER, car, { ...NO_KEYS, up: true });
        expect(Math.hypot(car.x - p[0], car.y - p[1])).toBeGreaterThan(2);
      }
      car.world.free();
    }, 60_000);
  }

  it('C5\'s own curbs the same: the wheels take them, the car\'s body doesn\'t hit them', () => {
    const car = createSim(RAPIER, map, startAt([0, 0], 0, PLAYER_CARS.supercar), PLAYER_CARS.supercar);
    car.world.step();
    // Every sloped piece of them, with the way up it.
    const list = c5Works(map)!.civil.solids.curb;
    const slopes: { p: Point; y: number; up: number }[] = [];
    for (let i = 0; i < list.length; i += 9) {
      const [a, b, c] = [0, 3, 6].map((k) => [list[i + k], -list[i + k + 2], list[i + k + 1]]);
      const [u, v] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const flat = Math.hypot(n[0], n[1]) / (Math.abs(n[2]) || 1);
      const p: Point = [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3];
      if (flat > 0.3 && flat < 0.5 && pointInRing(p, map.playable!)) slopes.push({ p, y: Math.min(a[2], b[2], c[2]), up: Math.atan2(-n[1] * Math.sign(n[2]), -n[0] * Math.sign(n[2])) });
    }
    expect(slopes.length).toBeGreaterThan(200);
    const down = (x: number, y: number, from: number) => { const hit = car.world.castRay(new RAPIER.Ray({ x, y: from + 1, z: -y }, { x: 0, y: -1, z: 0 }), 4, true, undefined, undefined, undefined, car.body); return hit ? from + 1 - hit.timeOfImpact : -99; };
    const rand = seeded('c5 curbs');
    let tried = 0;
    for (let n = 0; n < 4000 && tried < 12; n++) {
      const { p, y, up } = slopes[Math.floor(rand() * slopes.length)];
      const free = Array.from({ length: 60 }, (_, k) => (k / 30) * Math.PI).every((t) => [0.55, 1].every((h) => !car.world.castRay(new RAPIER.Ray({ x: p[0], y: y + h, z: -p[1] }, { x: Math.cos(t), y: 0, z: -Math.sin(t) }), 9, true, undefined, undefined, undefined, car.body)));
      if (!free || [-6, -3, 3, 6].some((d) => Math.abs(down(p[0] + Math.cos(up) * d, p[1] + Math.sin(up) * d, y) - y) > 0.25)) continue;
      tried++;
      for (const kmh of [60, 110]) for (const angle of [90, 30]) {
        const v = kmh / 3.6;
        const h = up - ((90 - angle) * Math.PI) / 180;
        put(car, [p[0] - Math.cos(h) * 5, p[1] - Math.sin(h) * 5], h, v, down(p[0] - Math.cos(h) * 5, p[1] - Math.sin(h) * 5, y) - STREET_Y.road);
        const before = car.state.impacts;
        for (let t = 0; t < 9 / v; t += 1 / 60) stepSim(RAPIER, car, { ...NO_KEYS, up: car.speed < v });
        expect(car.state.impacts, `a crash at ${p} at ${kmh} km/h, ${angle} degrees`).toBe(before);
        expect(car.speed, `${p}`).toBeGreaterThan(v * 0.9);
        expect(uprightOf(car)).toBeGreaterThan(0.94);
      }
    }
    expect(tried).toBe(12);
    car.world.free();
  }, 60_000);

  it('over the painted triangles beside the ramps, onto the ramp and off it, both ways', () => {
    const spec = PLAYER_CARS[PLAYER_CAR_IDS[0]];
    const car = createSim(RAPIER, map, startAt([0, 0], 0, spec), spec);
    car.world.step();
    /** The height of what's under a spot. */
    const under = ([x, y]: Point) => 4 - (car.world.castRay(new RAPIER.Ray({ x, y: 4, z: -y }, { x: 0, y: -1, z: 0 }), 6, true, undefined, undefined, undefined, car.body)?.timeOfImpact ?? 3.8);
    const [back, on] = [8, 4];
    let runs = 0;
    for (const e of map.streets!.aprons!) {
      const [a, b] = [unpack(e.a), unpack(e.b)];
      // A point every half meter. Not right at the nose, where the ramp's wall ends.
      for (let k = 10; k < a.length - 1; k += 5) for (const kmh of [40, 90]) for (const way of [0, Math.PI]) for (const onto of [1, -1]) {
        // Towards the nose a car needs the length of its crossing, or it ends in the wall.
        if (way && k / 2 < back + on) continue;
        const v = kmh / 3.6;
        const along = Math.atan2(a[k + 1][1] - a[k][1], a[k + 1][0] - a[k][0]) + way;
        const h = along + onto * 0.3 * Math.sign(Math.sin(Math.atan2(b[k][1] - a[k][1], b[k][0] - a[k][0]) - along));
        const m: Point = [(a[k][0] + b[k][0]) / 2, (a[k][1] + b[k][1]) / 2];
        const p: Point = [m[0] - Math.cos(h) * back, m[1] - Math.sin(h) * back];
        const free = [-1.1, 0, 1.1].every((o) => {
          const q: Point = [p[0] - Math.sin(h) * o - Math.cos(h) * 2.6, p[1] + Math.cos(h) * o - Math.sin(h) * 2.6];
          return !car.world.castRay(new RAPIER.Ray({ x: q[0], y: Math.max(under(q), under(p)) + 0.5, z: -q[1] }, { x: Math.cos(h), y: 0, z: -Math.sin(h) }), back + on + 5, true, undefined, undefined, undefined, car.body);
        });
        // Nor from on a nose's island, beside the wall.
        if (!free || map.streets!.noses!.some((n) => unpack(n.p).some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 1.5))) continue;
        runs++;
        put(car, p, h, v, under(p) - 0.2);
        const before = car.state.impacts;
        for (let t = 0; t < (back + on) / v; t += 1 / 60) {
          stepSim(RAPIER, car, { ...NO_KEYS, up: car.speed < v });
          expect(uprightOf(car), `tipped at ${m} at ${kmh} km/h`).toBeGreaterThan(0.94);
        }
        expect(car.state.impacts, `a crash at ${m} at ${kmh} km/h, heading ${h}`).toBe(before);
      }
    }
    expect(runs).toBeGreaterThan(120);
  });

  it('a car on its roof lies on the sidewalk', () => {
    const car = createSim(RAPIER, map, startAt([0, 0], 0));
    car.world.step();
    let lay = 0;
    for (const { p, along } of spots(car, 20, 12)) {
      const h = along - Math.PI / 2;
      put(car, [p[0] + Math.cos(h) * 6, p[1] + Math.sin(h) * 6], h, 0);
      const t = car.body.translation();
      car.body.setTranslation({ x: t.x, y: 2.2, z: t.z }, true);
      car.body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true);
      for (let i = 0; i < 100; i++) stepSim(RAPIER, car, NO_KEYS);
      expect(uprightOf(car)).toBeLessThan(-0.8);
      const under = car.world.castRay(new RAPIER.Ray({ x: car.x, y: 3, z: -car.y }, { x: 0, y: -1, z: 0 }), 5, true, undefined, undefined, undefined, car.body)!;
      const ground = 3 - under.timeOfImpact;
      if (ground < STREET_Y.walk - 0.02) continue; // on a street again
      lay++;
      let low = Infinity;
      for (const c of car.car!.colliders) { const box = c.shape as unknown as { halfExtents: { x: number; y: number; z: number }; borderRadius: number }; low = Math.min(low, c.translation().y - box.halfExtents.y - box.borderRadius); }
      expect(low).toBeGreaterThan(ground - 0.05);
    }
    expect(lay).toBeGreaterThan(3);
    car.world.free();
  }, 60_000);
});
