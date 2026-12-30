/**
 * Whole chases without a screen (tools/chaseSim.ts): the real map, physics and police force,
 * every cop on its real driving, the player on the autopilot. What has to hold whatever the
 * tuning: the cops keep up with a slow car and a fast one, don't sit stuck, don't wreck
 * themselves, and come round to bust a player who stops. `npm run bench:chase` has the numbers.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { PLAYER_CARS } from '../src/car/playerCars';
import type { MapData } from '../src/map/types';
import { runChase } from '../tools/chaseSim';

const map = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'public', 'data', 'bgc.json'), 'utf8')) as MapData;

beforeAll(async () => {
  await RAPIER.init();
});

describe('a whole chase', () => {
  it('keeps on a Hot Hatch at level 4, and none of the cops gets stuck', () => {
    let [near, time] = [0, 0];
    for (const seed of ['test', 'a', 'b']) {
      const s = runChase(RAPIER, map, { level: 4, car: PLAYER_CARS['hot-hatch'], seconds: 60, seed, pace: 24 });
      near += s.near1 * s.counted;
      time += s.counted;
      expect(s.stuck).toBeLessThan(0.08);
      expect(s.longestStuck).toBeLessThan(6);
      expect(s.copOnCop).toBeLessThan(0.2);
    }
    expect(near / time).toBeGreaterThan(0.55);
  }, 90_000);

  it('lets the player roll the chasing cops over, driving into their sides at an angle', () => {
    const tiltOf = (b: RAPIER.RigidBody) => {
      const r = b.rotation();
      return (Math.acos(Math.max(-1, Math.min(1, 1 - 2 * (r.x * r.x + r.z * r.z)))) * 180) / Math.PI;
    };
    const [speed, angle, ahead] = [90 / 3.6, (55 * Math.PI) / 180, 0.25];
    const hits: number[] = [];
    // (Six chases: how one goes, and so which cops are in reach, is a matter of luck.)
    for (const seed of ['sides', 'a', 'b', 'c', 'd', 'e']) {
      let now: { id: number; at: number; tilt: number; hit: boolean } | null = null;
      let next = 14;
      runChase(RAPIER, map, {
        level: 4,
        car: PLAYER_CARS['hot-hatch'],
        seconds: 70,
        seed,
        pace: 20,
        unbustable: true,
        watch: ({ time, id, gap, cop, body, hero }) => {
          const b = body.body;
          if (now) {
            if (now.id === id) {
              now.tilt = Math.max(now.tilt, tiltOf(b));
              now.hit ||= body.s.byPlayer;
            }
            if (time > now.at + 2.5) {
              if (now.hit) hits.push(now.tilt);
              now = null;
              next = time + 1;
            }
            return;
          }
          if (!hero || time < next || gap > 60 || cop.speed < 4 || tiltOf(b) > 8) return;
          // The player put down to the cop's left, `angle` off its way, to reach its door in `ahead` s.
          const [t, v, h] = [b.translation(), b.linvel(), cop.heading];
          const [lx, ly] = [-Math.sin(h), Math.cos(h)];
          const [dx, dy] = [Math.cos(h) * Math.cos(angle) - lx * Math.sin(angle), Math.sin(h) * Math.cos(angle) - ly * Math.sin(angle)];
          const back = 2.1 + speed * ahead;
          const yaw = Math.atan2(dx, -dy);
          hero.body.setTranslation({ x: t.x + v.x * ahead + lx * 0.95 - dx * back, y: t.y, z: t.z + v.z * ahead - ly * 0.95 + dy * back }, true);
          hero.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
          hero.body.setLinvel({ x: dx * speed, y: 0, z: -dy * speed }, true);
          hero.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
          hero.reset();
          now = { id, at: time, tilt: 0, hit: false };
        },
      });
    }
    expect(hits.length).toBeGreaterThan(20);
    // Most go over (a wall or another cop is in the way now and then, and on a slope some roll less).
    expect(hits.filter((tilt) => tilt > 75).length / hits.length).toBeGreaterThan(0.5);
  }, 120_000);

  it('keeps the cops apart behind a player on the move, only a few of them close', () => {
    const at = new Map<number, { time: number; p: [number, number]; heading: number; gap: number; v: number }>();
    let [all, over, frames, crowd] = [0, 0, 0, 0];
    let frame = -1;
    const count = () => {
      const now = [...at.values()].filter((c) => c.time === frame && c.gap < 70 && c.v > 12);
      if (now.length < 2) return;
      frames++;
      if (now.filter((c) => c.gap < 9).length > 4) crowd++;
      for (const a of now) {
        all++;
        const [c, s] = [Math.cos(a.heading), Math.sin(a.heading)];
        // Another's middle well inside where this car is (4.8 by 1.9 m).
        if (now.some((b) => b !== a && Math.abs((b.p[0] - a.p[0]) * c + (b.p[1] - a.p[1]) * s) < 4.4 && Math.abs(-(b.p[0] - a.p[0]) * s + (b.p[1] - a.p[1]) * c) < 1.7)) over++;
      }
    };
    // (Chases in which this player, who doesn't fight to get out, stays on the move.)
    for (const seed of ['m3', 'm5', 'm7'])
      runChase(RAPIER, map, {
        level: 4,
        car: PLAYER_CARS.supercar,
        seconds: 50,
        seed,
        pace: 30,
        street: true,
        unbustable: true,
        watch: ({ time, id, gap, cop, player }) => {
          if (time !== frame) count();
          frame = time;
          at.set(id, { time, p: [cop.p[0], cop.p[1]], heading: cop.heading, gap, v: Math.abs(player.speed) });
        },
      });
    expect(frames).toBeGreaterThan(300);
    expect(over / all).toBeLessThan(0.05);
    expect(crowd / frames).toBeLessThan(0.03);
  }, 120_000);

  it('keeps up with the Supercar at level 2, in Patrol Sedans', () => {
    const s = runChase(RAPIER, map, { level: 2, car: PLAYER_CARS.supercar, seconds: 60, seed: 'd', pace: 34 });
    expect(s.gap).toBeLessThan(300);
    expect(s.near1).toBeGreaterThan(0.2);
    expect(s.wrecked).toBeLessThan(3);
  }, 60_000);

  it('busts a player who stops, at level 1 already', () => {
    const s = runChase(RAPIER, map, { level: 1, car: PLAYER_CARS['hot-hatch'], seconds: 60, seed: 'stop', pace: 24, stopAt: 8 });
    expect(s.lasted).toBeLessThan(45);
  }, 60_000);

  it('drives sensibly through traffic, past parked cars and street furniture', () => {
    const s = runChase(RAPIER, map, { level: 4, car: PLAYER_CARS['hot-hatch'], seconds: 60, seed: '15', pace: 24, street: true, unbustable: true });
    expect(s.counted).toBeGreaterThan(20);
    expect(s.near1).toBeGreaterThan(0.4);
    expect(s.standing).toBeLessThan(0.06);
    expect(s.leaving).toBeLessThan(0.03);
    expect(s.swerving).toBeLessThan(0.04);
    expect(s.spinning).toBeLessThan(0.02);
    // No hit landing over and over while they touch.
    expect(s.hits).toBeLessThan(25);
  }, 60_000);

  it('plays out the same every time', () => {
    const run = () => ({ ...runChase(RAPIER, map, { level: 3, car: PLAYER_CARS['compact-coupe'], seconds: 25, seed: 'same', pace: 28, street: true }), ms: 0, trafficMs: 0, engineMs: 0 });
    expect(run()).toEqual(run());
  }, 60_000);
});
