import { describe, expect, it } from 'vitest';
import { PLAYER_CARS } from './playerCars';
import { Nitro, nitroFor, NitroView, NITRO, NITRO_KITS, NITRO_VIEW, PIPES, tankPart } from './nitro';

const DT = 1 / 60;
const run = (n: Nitro, seconds: number, held: boolean, speed = 30, blocked = false) => {
  for (let i = 0; i < Math.round(seconds / DT); i++) n.step(DT, held, speed, blocked);
  return n;
};

describe('who has nitro', () => {
  it('takes the level from the link, and nothing without it', () => {
    expect(nitroFor('sports-coupe', null)).toBeNull();
    expect(nitroFor('sports-coupe', '')).toBe(NITRO_KITS[0]);
    expect(nitroFor('sports-coupe', '2')).toBe(NITRO_KITS[1]);
    expect(nitroFor('sports-coupe', '9')).toBe(NITRO_KITS[2]);
    expect(nitroFor('sports-coupe', 'yes')).toBe(NITRO_KITS[0]);
  });

  it('leaves out the jeepney, the van and the cops', () => {
    const without = Object.keys(PLAYER_CARS).filter((id) => !nitroFor(id, ''));
    expect(without.sort()).toEqual(['fb-van', 'jeepney']);
    expect(nitroFor('patrol-sedan', '')).toBeNull();
    expect(Object.values(PIPES).every((p) => p.length === 2)).toBe(true);
  });

  it('gets stronger and longer with each level', () => {
    expect(NITRO_KITS.map((k) => k.seconds)).toEqual([3, 4, 5]);
    for (const key of ['pull', 'top', 'grip'] as const) for (let i = 1; i < NITRO_KITS.length; i++) expect(NITRO_KITS[i][key]).toBeGreaterThan(NITRO_KITS[i - 1][key]);
  });
});

describe('the tank', () => {
  it('burns for as long as its level says, then the push fades', () => {
    for (const kit of NITRO_KITS) {
      const n = run(new Nitro(kit), kit.seconds - 0.1, true);
      expect(n.burning).toBe(true);
      expect(n.boost().pull).toBeCloseTo(kit.pull, 2);
      run(n, 0.2, true);
      expect(n.burning).toBe(false);
      expect(n.tank).toBeLessThan(0.01);
      expect(n.push).toBeGreaterThan(0.5);
      expect(run(n, 6, true).boost()).toEqual({ pull: 0, top: 0, grip: 0 });
    }
  });

  it('fills up by driving, after a wait, and not standing still', () => {
    const n = run(new Nitro(NITRO_KITS[0]), 3.1, true);
    run(n, NITRO.wait - 0.2, false);
    expect(n.tank).toBeLessThan(0.01);
    run(n, 60, false, 0);
    expect(n.tank).toBeLessThan(0.01);
    run(n, NITRO.refill / 2, false);
    expect(n.tank).toBeCloseTo(0.5, 1);
    run(n, NITRO.refill, false);
    expect(n.tank).toBe(1);
  });

  it('needs one part full to start, but burns on to the end', () => {
    const n = run(new Nitro(NITRO_KITS[0]), 2.5, true);
    expect(n.tank).toBeLessThan(1 / NITRO.parts);
    expect(n.burning).toBe(true);
    run(n, 0.1, false);
    run(n, 0.1, true);
    expect(n.burning).toBe(false);
    expect(n.ready).toBe(false);
  });

  it('does nothing slow, braking or in a drift', () => {
    expect(run(new Nitro(NITRO_KITS[0]), 1, true, 8).burning).toBe(false);
    const n = run(new Nitro(NITRO_KITS[0]), 1, true, 30, true);
    expect([n.burning, n.tank, n.push]).toEqual([false, 1, 0]);
  });

  it('is full and off once put somewhere new', () => {
    const n = run(new Nitro(NITRO_KITS[0]), 2, true);
    n.fill();
    expect([n.tank, n.burning, n.push]).toEqual([1, false, 0]);
  });

  it('shows in three parts, the last one emptying first', () => {
    expect([0, 1, 2].map((p) => tankPart(0.5, p))).toEqual([1, 0.5, 0]);
    expect([0, 1, 2].map((p) => tankPart(1, p))).toEqual([1, 1, 1]);
  });
});

describe('the camera on nitro', () => {
  const burn = (seconds: number, view = new NitroView()) => {
    for (let i = 0; i < Math.round(seconds / DT); i++) view.step(DT, true, 1);
    return view;
  };

  it('leaves the camera alone without a burn', () => {
    const v = new NitroView();
    v.step(DT, false, 0);
    expect([v.fov, v.up, v.back(57)]).toEqual([0, 0, 0]);
  });

  it('widens the view and keeps the car close to its size', () => {
    const v = burn(2.5);
    expect(v.fov).toBeCloseTo(NITRO_VIEW.fov, 1);
    const half = (deg: number) => Math.tan((deg * Math.PI) / 360);
    const size = (NITRO_VIEW.distance * half(57)) / ((NITRO_VIEW.distance + v.back(57)) * half(57 + v.fov));
    expect(size).toBeGreaterThan(0.85);
    expect(size).toBeLessThan(0.95);
  });

  it('never jumps', () => {
    const v = new NitroView();
    let was = 0;
    for (let i = 0; i < 300; i++) {
      v.step(DT, i < 180, 1);
      const back = v.back(57);
      expect(Math.abs(back - was)).toBeLessThan(0.09);
      was = back;
    }
    expect(Math.abs(was)).toBeLessThan(0.05);
  });
});
