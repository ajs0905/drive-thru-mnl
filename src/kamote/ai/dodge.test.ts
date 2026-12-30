import { describe, expect, it } from 'vitest';
import type { Point } from '../../map/types';
import type { Moving } from '../pursuit';
import { DODGE, dodge, laneTime, type Obstacle } from './dodge';

const HALF: [number, number] = [2.3, 0.95];
const cop = (speed: number, p: Point = [0, 0]): Moving => ({ p, heading: 0, speed });
const car = (p: Point, v: Point = [0, 0], heading = 0): Obstacle => ({ p, heading, v, half: [2.2, 0.9] });
/** Straight on down the road. */
const ON: Point = [18, 0];

describe('getting round what is in the way', () => {
  it('has nothing to do with a clear way, or things off to the side of it', () => {
    expect(dodge(cop(25), HALF, ON, [])).toBeNull();
    expect(dodge(cop(25), HALF, ON, [car([30, 5]), car([40, -5])])).toBeNull();
    // Further than it looks.
    expect(dodge(cop(20), HALF, ON, [car([20 * DODGE.look + 20, 0])])).toBeNull();
  });

  it('goes round a car standing in its lane, on the nearer side, at speed', () => {
    const left = dodge(cop(25), HALF, ON, [car([45, -0.5])])!;
    expect(left.side).toBe(1);
    expect(left.aim[1]).toBeGreaterThan(1);
    expect(left.most).toBe(Infinity);
    expect(dodge(cop(25), HALF, ON, [car([45, 0.5])])!.side).toBe(-1);
    expect(left.gap).toBeCloseTo(45 - 2.2 - HALF[0], 0);
  });

  it('goes by where things will be: not round a car as quick as it is, or one that will have crossed', () => {
    expect(dodge(cop(20), HALF, ON, [car([25, 0], [21, 0])])).toBeNull();
    expect(dodge(cop(20), HALF, ON, [car([50, -1], [0, 9], Math.PI / 2)])).toBeNull();
    // One that is crossing just then.
    expect(dodge(cop(20), HALF, ON, [car([50, -22], [0, 9], Math.PI / 2)])).not.toBeNull();
  });

  it('takes the other side with that one closed, and brakes with both', () => {
    const wallLeft = (to: Point) => to[1] > 0.5;
    expect(dodge(cop(25), HALF, ON, [car([45, -0.5])], 0, wallLeft)!.side).toBe(-1);
    const row = [-6, -3, 0, 3, 6].map((y) => car([40, y]));
    const shut = dodge(cop(30), HALF, ON, row)!;
    expect(shut.most).toBeLessThan(30);
    // Slower the nearer it is.
    expect(dodge(cop(15), HALF, ON, row.map((o) => ({ ...o, p: [15, o.p[1]] as Point })))!.most).toBeLessThan(shut.most);
  });

  it('keeps to the side it picked while that is still a way round', () => {
    const middle = [car([45, 0.1])];
    expect(dodge(cop(25), HALF, ON, middle, 1)!.side).toBe(1);
    expect(dodge(cop(25), HALF, ON, middle, -1)!.side).toBe(-1);
  });

  it("can't get round what it sees too late", () => {
    // A lane change takes the time it takes: something cutting in this close is hit.
    const late = 25 * laneTime(2.2) * 0.3 + 2 * HALF[0];
    expect(dodge(cop(25), HALF, ON, [car([late, 0])])!.most).toBeLessThan(25);
  });

  it('moves off from right beside something', () => {
    expect(dodge(cop(1), HALF, ON, [car([0.5, 2])])).toBeNull();
  });

  it('turns as hard as the way round needs, harder the nearer it is, the way it goes', () => {
    const far = dodge(cop(25), HALF, ON, [car([60, -0.5])])!;
    expect(far.turn!).toBeGreaterThan(0);
    expect(dodge(cop(25), HALF, ON, [car([60, 0.5])])!.turn!).toBeLessThan(0);
    // Moving over already, it needs less, and in the end it straightens up.
    const turned = { ...cop(25), heading: 0.14 };
    expect(dodge(turned, HALF, [18, 2], [car([40, -0.9])], 1, undefined, 0)?.turn ?? 0).toBeLessThan(far.turn!);
  });

  it('measures from the road, not from its own nose, halfway through a change of lane', () => {
    // Pointing off to the left, on its way past one standing in its lane; the next lane has another further on, along the road.
    const mid: Moving = { p: [0, 1.6], heading: 0.12, speed: 25 };
    const things = [car([22, -1])];
    const by = dodge(mid, HALF, [25, 3], things, 1, undefined, 0);
    // It's past it as it is.
    expect(by === null || by.most === Infinity).toBe(true);
    // The road's way counts either way round.
    expect(dodge(mid, HALF, [25, 3], things, 1, undefined, Math.PI)).toEqual(by);
  });

  it('goes by on the left of traffic that pulls over to the right for its siren', () => {
    const ahead = car([40, 0], [8, 0]);
    expect(dodge(cop(25), HALF, ON, [ahead], 0, undefined, 0)!.side).toBe(1);
    // With no way there, on the other side after all.
    expect(dodge(cop(25), HALF, ON, [ahead], 0, (to) => to[1] > 0.5, 0)!.side).toBe(-1);
  });

  it('finds a second change of lane past the first car, for one behind it', () => {
    // Left of the first there's another one 25 m on, and nothing to the right of that one.
    const things = [car([30, -0.3]), car([30, -3.4]), car([66, 2.4]), car([66, 5.4])];
    const way = dodge(cop(22), HALF, ON, things, 0, (to) => Math.abs(to[1]) > 7, 0)!;
    expect(way.side).toBe(1);
    expect(way.most).toBe(Infinity);
  });

  it('does not change its mind over nothing', () => {
    const things = [car([45, 0.05])];
    const a = dodge(cop(25), HALF, ON, things, 0, undefined, 0)!;
    const b = dodge(cop(25), HALF, ON, [car([44, -0.05])], 0, undefined, 0, [a.aim[0], a.aim[1]])!;
    expect(b.side).toBe(a.side);
  });
});
