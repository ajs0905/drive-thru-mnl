/**
 * The traffic's models (public/models/parked-cars.glb) against how they're driven once hit
 * (physics/handling.ts `STREET_HANDLING`): wheels where the physics has them, whole ones
 * (rim and tire), and a body for collisions about the size of the drawn one.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { carParts } from '../src/car/carParts';
import { PARKED_MODELS } from '../src/car/parked';
import { STREET_HANDLING } from '../src/physics/handling';
import { parkedGeometries } from '../src/scene/carPaint';

const buf = readFileSync(join(import.meta.dirname, '..', 'public', 'models', 'parked-cars.glb'));
const scene = await new Promise<Object3D>((resolve, reject) => new GLTFLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', (g) => resolve(g.scene), reject));

describe('the traffic models and their handling', () => {
  parkedGeometries(scene).forEach((g, i) => {
    const h = STREET_HANDLING[i];
    const position = g.getAttribute('position').array;
    const parts = carParts(position, g.getAttribute('color').array, g.getAttribute('shine').array);
    it(PARKED_MODELS[i].name, () => {
      expect(parts.wheelRadius).toBeCloseTo(h.wheelRadius, 2);
      parts.wheels.forEach((w, k) => {
        expect(Math.abs(w[0] - h.wheels[k].x)).toBeLessThan(0.05);
        expect(Math.abs(w[1] - h.wheelY)).toBeLessThan(0.01);
        expect(Math.abs(w[2] - h.wheels[k].z)).toBeLessThan(0.02);
      });
      // Nothing of the wheels left on the body: no body triangle reaches down to the road.
      let [lowest, highest, nose] = [Infinity, 0, 0];
      for (let v = 0; v < position.length / 3; v++) {
        if (parts.triangle[Math.floor(v / 3)] >= 0) continue;
        lowest = Math.min(lowest, position[v * 3 + 1]);
        highest = Math.max(highest, position[v * 3 + 1]);
        nose = Math.max(nose, position[v * 3 + 2]);
      }
      expect(lowest).toBeGreaterThan(0.1);
      expect(Math.abs(nose - h.body.halfLength)).toBeLessThan(0.2);
      // (A taxi's sign sticks out over its roof.)
      expect(highest - h.body.cabin!.top).toBeGreaterThan(-0.05);
      expect(highest - h.body.cabin!.top).toBeLessThan(0.3);
      expect(h.mass).toBe(PARKED_MODELS[i].mass);
    });
  });
});
