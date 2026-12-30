/**
 * The flyovers of the real map: as wide as there's room for, lit, and a car that scrapes along their walls slides on
 * instead of being stopped by them.
 */
import { readFileSync } from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { NO_KEYS } from '../src/car/controls';
import { PLAYER_CAR_IDS, PLAYER_CARS } from '../src/car/playerCars';
import { Line } from '../src/geometry/line';
import { pointInRing } from '../src/geometry/polygon';
import { halfOf } from '../src/geometry/road';
import type { MapData, Point, Road } from '../src/map/types';
import { createSim, startAt, stepSim } from '../src/sim/headless';

const map = JSON.parse(readFileSync('public/data/bgc.json', 'utf8')) as MapData;
const up = map.roads.filter((r) => r.z && r.cls !== 'path' && !r.scenery && Math.max(...r.z) > 3);
const halfAt = (r: Road, p: Point) => { const h = halfOf(r); return typeof h === 'number' ? h : h(p); };
const zAt = (r: Road, line: Line, s: number) => { let i = 1; while (i < line.at.length - 1 && line.at[i] < s) i++; const t = (s - line.at[i - 1]) / (line.at[i] - line.at[i - 1] || 1); return r.z![i - 1] + (r.z![i] - r.z![i - 1]) * t; };
/** Well inside: no roadblock near. */
const deep = (p: Point) => Array.from({ length: 8 }, (_, k) => (k * Math.PI) / 4).every((a) => pointInRing([p[0] + Math.cos(a) * 45, p[1] + Math.sin(a) * 45], map.playable!));

beforeAll(async () => { await RAPIER.init(); });

describe('flyovers', () => {
  it('leave room beside the lanes up on the deck', () => {
    for (const r of up.filter((q) => !q.part && Math.max(...q.z!) > 6)) {
      const top = r.points[r.z!.indexOf(Math.max(...r.z!))];
      expect(2 * halfAt(r, top), r.id).toBeGreaterThan(r.lanes === 1 ? 5.5 : 9);
    }
  });

  it('change their width gently', () => {
    for (const r of up) if (r.ws) for (let i = 1; i < r.ws.length; i++) expect(Math.abs(r.ws[i] - r.ws[i - 1])).toBeLessThan(0.1 * Math.hypot(r.points[i][0] - r.points[i - 1][0], r.points[i][1] - r.points[i - 1][1]) + 0.06);
  });

  it('have street lights all along', () => {
    const lights = map.dressing!.filter((d) => d.k === 'streetlight' && (d.y ?? 0) > 0.5);
    let dark = 0;
    let all = 0;
    for (const r of up) {
      const line = new Line(r.points);
      for (let s = 10; s < line.long; s += 10) {
        const p = line.point(s);
        if (!deep(p) || zAt(r, line, s) < 3) continue;
        all++;
        if (!lights.some((d) => Math.hypot(d.p[0] - p[0], d.p[1] - p[1]) < 26 && Math.abs(d.y! - zAt(r, line, s)) < 2.5)) dark++;
      }
    }
    expect(all).toBeGreaterThan(100);
    expect(dark / all).toBeLessThan(0.08);
  });

  it('let a car slide along their walls: at a shallow angle none stops it', () => {
    const spec = PLAYER_CARS[PLAYER_CAR_IDS[0]];
    const car = createSim(RAPIER, map, startAt([0, 0], 0, spec), spec);
    car.world.step();
    let runs = 0;
    for (const r of up) {
      const line = new Line(r.points);
      for (let s = 8; s < line.long - 40; s += 53) for (const side of [1, -1]) for (const kmh of [50, 100]) {
        // On a fairly straight bit: nobody steers here.
        const turn = Math.abs(Math.sin(line.heading(s + 28) - line.heading(s)));
        if (zAt(r, line, s) < 1.6 || zAt(r, line, s + 30) < 1.6 || !deep(line.point(s)) || turn > 0.2) continue;
        const v = kmh / 3.6;
        const h = line.heading(s) + side * 0.07;
        const at = startAt(line.point(s, side * (halfAt(r, line.point(s)) - 1.5)), h, spec, false, zAt(r, line, s));
        car.body.setTranslation({ x: at.x, y: at.y + 0.03, z: at.z }, true);
        car.body.setRotation({ x: 0, y: Math.sin(at.yaw / 2), z: 0, w: Math.cos(at.yaw / 2) }, true);
        car.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        car.body.setLinvel({ x: Math.cos(h) * v, y: 0, z: -Math.sin(h) * v }, true);
        car.car!.reset();
        car.stuck = 0;
        runs++;
        let low = v;
        for (let t = 0; t < 28 / v; t += 1 / 60) { stepSim(RAPIER, car, { ...NO_KEYS, up: car.speed < v }); low = Math.min(low, car.speed); }
        expect(low, `${r.id} at ${Math.round(s)} m, ${kmh} km/h, side ${side}`).toBeGreaterThan(v * 0.7);
        expect(car.body.translation().y).toBeGreaterThan(at.y - 3);
      }
    }
    expect(runs).toBeGreaterThan(60);
  });
});
