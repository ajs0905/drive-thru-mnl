import { Matrix4, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { normalBiasFor, shadowHalfSize, snapToMap } from './shadowFrame';

describe('shadowHalfSize', () => {
  it('grows with distance between sensible limits', () => {
    expect(shadowHalfSize(10)).toBe(120);
    expect(shadowHalfSize(500)).toBe(400);
    expect(shadowHalfSize(10000)).toBe(1400);
  });
});

describe('snapToMap', () => {
  it('moves the shadow square in whole texels as the light sees it, uphill too', () => {
    const texel = (2 * 100) / 1000; // 0.2 m
    const dir = new Vector3(-0.5, 0.4, 0.3).normalize();
    // As three.js turns the light's camera.
    const [right, up] = [new Vector3(), new Vector3()];
    new Matrix4().lookAt(dir, new Vector3(), new Vector3(0, 1, 0)).extractBasis(right, up, new Vector3());
    for (const at of [new Vector3(12.345, 0, -7), new Vector3(12.6, 3.21, -7.9)]) {
      const p = at.clone();
      const n = snapToMap(p, dir, 100, 1000);
      for (const [i, a] of [right, up].entries()) {
        expect(p.dot(a) / texel).toBeCloseTo(n[i], 4);
        expect(Math.abs(p.dot(a) - at.dot(a))).toBeLessThanOrEqual(texel / 2 + 1e-9);
      }
    }
  });
});

describe('normalBiasFor', () => {
  it('is under a texel up close, within 0.06 to 0.4 m', () => {
    // Driving: a 240 m square on a 2048 map is 0.117 m a texel.
    expect(normalBiasFor(120, 2048)).toBeCloseTo(0.088, 3);
    expect(normalBiasFor(120, 1024)).toBeCloseTo(0.176, 3);
    expect(normalBiasFor(1400, 2048)).toBe(0.4);
    expect(normalBiasFor(10, 4096)).toBe(0.06);
  });
});
