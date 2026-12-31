import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MapData } from '../src/map/types';
import { NEAR, nearness, worksNear } from '../src/scene/worksNear';

const map = JSON.parse(readFileSync('public/data/bgc.json', 'utf8')) as MapData;

describe('C5\'s asphalt going over into the city\'s', () => {
  const { map: t, box } = worksNear(map)!;
  const { data, width, height } = t.image as unknown as { data: Uint8Array; width: number; height: number };
  /** As the graphics chip reads it: between the four dots round a spot. */
  const at = (x: number, y: number) => {
    const [u, v] = [((x - box.x) / box.z) * width - 0.5, ((y - box.y) / box.w) * height - 0.5];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const g = (a: number, b: number) => data[Math.min(height - 1, Math.max(0, b)) * width + Math.min(width - 1, Math.max(0, a))] / 255;
    return (g(i, j) * (1 - u + i) + g(i + 1, j) * (u - i)) * (1 - v + j) + (g(i, j + 1) * (1 - u + i) + g(i + 1, j + 1) * (u - i)) * (v - j);
  };

  it('is all C5\'s where the two touch, along the road and at its ends', () => {
    // Past the car park, both ends at 26th Street and the south service road.
    for (const [x, y] of [[880, -200], [915, -160], [930, -150], [410.5, -983], [525, -468]]) expect(at(x, y), `${x}, ${y}`).toBeGreaterThan(0.95);
  });

  it('is the city\'s own farther off, and never changes fast', () => {
    expect(at(300, -300)).toBeLessThan(0.02);
    expect(nearness(NEAR.none)).toBe(0);
    let most = 0;
    for (let j = 0; j < height; j++) for (let i = 1; i < width; i++) most = Math.max(most, Math.abs(data[j * width + i] - data[j * width + i - 1]));
    // Less than a fifth from one dot to the next, `NEAR.cell` m on.
    expect(most / 255).toBeLessThan(0.2);
  });
});
