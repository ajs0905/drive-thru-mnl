import { describe, expect, it } from 'vitest';
import type { Point, Road } from '../map/types';
import { easeMerge, findMerges, Line, MERGE } from './merges';

const road = (id: string, points: Point[], w = 12): Road => ({ id, highway: 'primary', cls: 'major', w, oneway: true, points });
/** A lane leaving a straight road at about 20 degrees, then running beside it. */
const split = () => [road('in', [[-200, 0], [-100, 0], [0, 0]]), road('on', [[0, 0], [150, 0], [300, 0]]), road('lane', [[0, 0], [40, -14], [80, -18], [200, -18], [300, -18]], 4)];

describe('merges', () => {
  it('finds a lane that splits off, and the same lane joining', () => {
    const [m] = findMerges(split());
    expect([m.before.id, m.after.id, m.branch.id, m.splits]).toEqual(['in', 'on', 'lane', true]);
    const back = split().map((r) => ({ ...r, points: [...r.points].reverse() }));
    const [n] = findMerges(back);
    expect([n.before.id, n.after.id, n.branch.id, n.splits]).toEqual(['on', 'in', 'lane', false]);
  });

  it('leaves corners, two-way streets and plain crossings alone', () => {
    const [a, b] = split();
    expect(findMerges([a, b, road('turn', [[0, 0], [0, -100]])])).toEqual([]);
    expect(findMerges([a, b, { ...road('lane', [[0, 0], [100, -20]]), oneway: undefined }])).toEqual([]);
  });

  it('slides the split back and eases the lane over, no steeper than a car changes lanes', () => {
    const [m] = findMerges(split());
    const eased = easeMerge(m)!;
    const [before, after, lane] = [m.before, m.after, m.branch].map((r) => eased.get(r)!);
    // All three still meet in one point, farther back.
    expect(before[before.length - 1]).toEqual(after[0]);
    expect(lane[0]).toEqual(after[0]);
    expect(after[0][0]).toBeLessThan(-20);
    expect(after[0][0]).toBeGreaterThanOrEqual(-MERGE.slide);
    const l = new Line(lane);
    let steepest = 0;
    let last = l.point(0);
    for (let d = 4; d < 150; d += 4) {
      const p = l.point(d);
      steepest = Math.max(steepest, Math.abs((p[1] - last[1]) / (p[0] - last[0])));
      last = p;
    }
    expect(steepest).toBeLessThan(0.25);
    // Its far end is where it was.
    expect(lane[lane.length - 1]).toEqual([300, -18]);
  });

  it('gives up where the lane never gets clear', () => {
    const [a, b] = split();
    const [m] = findMerges([a, b, road('stub', [[0, 0], [3, -0.5]], 4)]);
    expect(m && easeMerge(m)).toBeFalsy();
  });
});
