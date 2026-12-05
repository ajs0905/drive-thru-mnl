import { describe, expect, it } from 'vitest';
import { LAY_LOW, newLayLow, stepLayLow, unseenViolation } from './layLow';

describe('lay low', () => {
  it('has no bar after a clean run, and a longer one with more violations, up to the most', () => {
    expect(newLayLow(0, 'x')).toBeNull();
    expect(newLayLow(1, 'x')!.left).toBe(LAY_LOW.base + LAY_LOW.perViolation);
    expect(newLayLow(3, 'x')!.left).toBeGreaterThan(newLayLow(1, 'x')!.left);
    expect(newLayLow(50, 'x')!.left).toBe(LAY_LOW.most);
  });

  it('drains to nothing, and an unseen violation puts time back', () => {
    let l = newLayLow(1, 'x');
    l = stepLayLow(l!, 10);
    expect(l!.left).toBeCloseTo(LAY_LOW.base + LAY_LOW.perViolation - 10);
    const back = unseenViolation(l!);
    expect(back.left).toBeCloseTo(l!.left + LAY_LOW.unseen);
    expect(back.total).toBeGreaterThanOrEqual(back.left);
    expect(stepLayLow(back, 1000)).toBeNull();
  });
});
