/** The ring round a stopped player: who takes which side, and the way there. */
import { describe, expect, it } from 'vitest';
import type { Moving } from '../pursuit';
import { assignRing, cutOff, RING, ringGap, ringShut, ringWay } from './ring';

const player: Moving = { p: [0, 0], heading: 0, speed: 0 };
const cop = (x: number, y: number, heading = 0): Moving => ({ p: [x, y], heading, speed: 0 });

describe('the ring', () => {
  it('sends cops waiting in a line in front round to every side', () => {
    const cops = [6, 12, 18, 24].map((x, id) => ({ id, p: [x, 0] as [number, number] }));
    expect(new Set(assignRing(cops, player, 5).values())).toEqual(new Set(['ahead', 'left', 'right', 'behind']));
  });

  it('counts a wall as a side, and never goes round through it', () => {
    const walls = [true, false];
    const cops = [0, 1, 2].map((id) => ({ id, p: [8 + id * 6, 0] as [number, number] }));
    const ring = assignRing(cops, player, 4, walls);
    expect(new Set(ring.values())).toEqual(new Set(['ahead', 'right', 'behind']));
    // From the front to the back by the right: the wall is on the left.
    const way = ringWay(cop(8, 0.5), player, 'behind', 4, walls, false);
    expect(way.aim[1]).toBeLessThan(0);
    expect(ringShut([cop(-5, 0)], player, walls)).toEqual(new Set(['left', 'behind']));
  });

  it('goes round first, straight in from its own side, and leans once it touches: harder with something across', () => {
    const round = ringWay(cop(8, 0), player, 'left', 4, [false, false], false);
    expect(round.in).toBe(false);
    expect(Math.hypot(...round.aim)).toBeGreaterThan(5);
    const nose = cop(0, 3.4, -Math.PI / 2);
    expect(ringGap(nose, player)).toBeLessThan(RING.there);
    const lean = ringWay(nose, player, 'left', 4, [false, false], false);
    const press = ringWay(nose, player, 'left', 4, [false, false], true);
    expect(lean.there && press.there).toBe(true);
    expect(press.want).toBeGreaterThan(lean.want);
  });

  it('keeps a cop that is there on its side, and leaves the ones far off out of it', () => {
    const cops = [{ id: 1, p: [0, 3] as [number, number], slot: 'left' as const }, { id: 2, p: [0, 5.5] as [number, number] }, { id: 3, p: [RING.near[4] + 5, 0] as [number, number] }];
    const ring = assignRing(cops, player, 5);
    expect(ring.get(1)).toBe('left');
    expect(ring.get(2)).not.toBe('left');
    expect(ring.has(3)).toBe(false);
  });

  it('cuts off a player breaking out: across their way from in front, and round them from behind, not into their bumper', () => {
    const off = { ...player, speed: 8 };
    // Standing, crawling and rocking back and forth, it goes for its side as usual; below the top levels always.
    expect(cutOff(cop(10, 0), { ...player, speed: 1 }, 4)).toBeNull();
    expect(cutOff(cop(10, 0), off, 4, 0.5)).toBeNull();
    expect(cutOff(cop(10, 0), off, 3)).toBeNull();
    // From the side: where they'll be, faster than them.
    const side = cutOff(cop(6, 9, -Math.PI / 2), off, 4)!;
    expect(side.aim[0]).toBeGreaterThan(3);
    expect(Math.abs(side.aim[1])).toBeLessThan(0.1);
    expect(side.want).toBeGreaterThan(8);
    // In front, going their way: across their line, a bit over it, braking.
    const front = cutOff({ ...cop(8, 3), speed: 10 }, off, 4)!;
    expect(front.stop).toBe(true);
    expect(front.aim[1]).toBeLessThan(0);
    expect(front.aim[1]).toBeGreaterThan(-2);
    expect(front.want).toBeLessThan(8);
    // Right behind: out to the side, and no push.
    const behind = cutOff({ ...cop(-4.8, 0.2), speed: 9 }, off, 4)!;
    expect(behind.want).toBeLessThanOrEqual(8);
    expect(Math.abs(behind.aim[1])).toBeGreaterThan(2);
    // Backing up, the other way about.
    expect(cutOff(cop(-10, 5, 0), { ...player, speed: -6 }, 4)!.aim[0]).toBeLessThan(-3);
  });

  it('sends the ones coming in to the open sides, and counts one that is there for the side it is really on', () => {
    // One up against the nose that was on its way to the back, and two more in front of it.
    const cops = [{ id: 1, p: [4.6, 0] as [number, number], slot: 'behind' as const }, { id: 2, p: [9, 3] as [number, number] }, { id: 3, p: [10, -4] as [number, number] }, { id: 4, p: [-9, 1] as [number, number] }];
    const ring = assignRing(cops, player, 5);
    expect(ring.get(1)).toBe('ahead');
    expect(new Set([ring.get(2), ring.get(3), ring.get(4)])).toEqual(new Set(['left', 'right', 'behind']));
  });
});
