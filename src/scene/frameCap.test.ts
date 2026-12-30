import { describe, expect, it } from 'vitest';
import { capFrames, FramePacer } from './frameCap';

/** Frames let through in 3 s of a screen at `hz`, its frames up to `jitter` ms off. */
const through = (hz: number, jitter = 0) => {
  const pacer = new FramePacer();
  let n = 0;
  for (let i = 0; i < hz * 3; i++) if (pacer.take((i * 1000) / hz + (i % 3) * (jitter / 2))) n++;
  return n / 3;
};

describe('the frame cap', () => {
  it('holds fast screens to about 60 a second and leaves 60 Hz ones alone', () => {
    for (const hz of [90, 120, 144]) {
      expect(through(hz)).toBeGreaterThan(57);
      expect(through(hz)).toBeLessThan(63);
    }
    expect(through(60)).toBeGreaterThan(59.5);
    expect(through(60, 2)).toBeGreaterThan(59);
    expect(through(30)).toBe(30);
  });

  it("doesn't hurry to catch up after a slow frame", () => {
    const pacer = new FramePacer();
    for (let t = 0; t < 500; t += 1000 / 120) pacer.take(t);
    expect(pacer.take(900)).toBe(true);
    expect(pacer.take(900 + 1000 / 120)).toBe(true);
    let n = 0;
    for (let t = 920; t < 1920; t += 1000 / 120) if (pacer.take(t)) n++;
    expect(n).toBeLessThan(63);
  });

  it('runs what was asked for together, once, and forgets what was cancelled', () => {
    const screen: ((t: number) => void)[] = [];
    const w = { requestAnimationFrame: (f: (t: number) => void) => screen.push(f), cancelAnimationFrame: () => {} } as unknown as Window;
    capFrames(w);
    const ran: string[] = [];
    w.requestAnimationFrame(() => ran.push('a'));
    w.cancelAnimationFrame(w.requestAnimationFrame(() => ran.push('b')));
    w.requestAnimationFrame(() => {
      ran.push('c');
      w.requestAnimationFrame(() => ran.push('next'));
    });
    let t = 0;
    const tick = () => screen.splice(0).forEach((f) => f((t += 1000 / 120)));
    tick();
    expect(ran).toEqual(['a', 'c']);
    for (let i = 0; i < 4; i++) tick();
    expect(ran).toEqual(['a', 'c', 'next']);
  });
});
