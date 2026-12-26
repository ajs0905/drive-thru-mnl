import { describe, expect, it } from 'vitest';
import { HIDE } from './hideouts';
import { LAY_LOW, newLayLow, stepLayLow, unseenViolation } from './layLow';

describe('lay low', () => {
  it('has no bar under six violations, and a longer one with more of them, up to the most', () => {
    expect(newLayLow(0, 'x')).toBeNull();
    expect(newLayLow(5, 'x')).toBeNull();
    expect(newLayLow(6, 'x')!.left).toBe(30);
    expect(newLayLow(10, 'x')!.left).toBe(50);
    expect(newLayLow(50, 'x')!.left).toBe(LAY_LOW.most);
  });

  it('drains to nothing, and an unseen violation puts time back', () => {
    let l = newLayLow(6, 'x');
    l = stepLayLow(l!, 10);
    expect(l!.left).toBeCloseTo(LAY_LOW.base - 10);
    const back = unseenViolation(l!);
    expect(back.left).toBeCloseTo(l!.left + LAY_LOW.unseen);
    expect(back.total).toBeGreaterThanOrEqual(back.left);
    expect(stepLayLow(back, 1000)).toBeNull();
  });

  it('drains faster parked in a hiding bay', () => {
    const l = newLayLow(7, 'x')!;
    expect(stepLayLow(l, 4, true)!.left).toBeCloseTo(l.left - 4 * HIDE.layLow);
    expect(stepLayLow(l, 4, false)!.left).toBeCloseTo(l.left - 4);
  });
});
