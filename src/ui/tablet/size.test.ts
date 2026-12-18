import { describe, expect, it } from 'vitest';
import { dropFor, TABLET, tabletScale } from './size';

const SCREENS = [[568, 320], [640, 360], [915, 412], [1024, 768], [1920, 1080], [2560, 1080], [900, 900]];

describe('tabletScale', () => {
  it('matches the design on a phone and a PC', () => {
    expect(tabletScale(760, 340)).toBeCloseTo(1);
    expect(tabletScale(1280, 720)).toBeCloseTo(1.6);
    expect(tabletScale(1024, 768)).toBeCloseTo(1.6);
  });
  it('always fits the screen', () => {
    for (const [w, h] of SCREENS) {
      const s = tabletScale(w, h);
      expect(s * TABLET.w).toBeLessThanOrEqual(w - 64);
      expect(s * TABLET.h).toBeLessThanOrEqual(h - 24);
    }
  });
  it('starts and ends with all of it below the screen, its raised corner too', () => {
    const tilt = (14 * Math.PI) / 180;
    const up = (TABLET.w / 2) * Math.sin(tilt) + (TABLET.h / 2) * Math.cos(tilt);
    for (const [w, h] of SCREENS) {
      const s = tabletScale(w, h);
      expect(h / 2 + (dropFor(h, s) - up) * s).toBeGreaterThan(h);
    }
  });
});
