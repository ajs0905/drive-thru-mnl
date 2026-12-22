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
    const s = runChase(RAPIER, map, { level: 4, car: PLAYER_CARS['hot-hatch'], seconds: 60, seed: 'test', pace: 24 });
    expect(s.near1).toBeGreaterThan(0.5);
    expect(s.stuck).toBeLessThan(0.08);
    expect(s.longestStuck).toBeLessThan(6);
    expect(s.copOnCop).toBeLessThan(0.2);
  }, 60_000);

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
    const s = runChase(RAPIER, map, { level: 4, car: PLAYER_CARS['hot-hatch'], seconds: 60, seed: '15', pace: 24, street: true });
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
