/**
 * What stands round a car, for the light it throws and the shade it's in: how far its
 * headlights get before a wall (buildings, fences, the playable edge), and whether the sun
 * reaches it at all. Found with a few rays against the city's walls several times a second,
 * and eased in between.
 */
import type { Collider, Ray } from '@dimforge/rapier3d-compat';
import type { RefObject } from 'react';
import { hillAt } from '../geometry/hills';
import { LIGHT_DIR, LOOK as SKY_LOOK } from './look';

/** Rapier, for its rays. */
interface Rapier {
  Ray: new (origin: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }) => Ray;
}

/** Between looks (s), how fast the beams and the sun follow (per second), and how far the sun's ray goes (m), a straight piece at a time. */
const LOOK = { every: 0.12, rate: 14, sun: [0, 50, 130, 300, 700] };
/** The three headlight rays: straight ahead, and this much to each side (m across for a meter ahead). */
export const BEAM_SIDE = 0.5;
/** From this far inside the front bumper, this high (m). */
const LAMP = { inset: 0.15, up: 0.45 };

const [from, dir] = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }];

export class CarSurroundings {
  /**
   * One over the distance ahead (m, along the car) to the wall on the left, in front and on the
   * right, 0 with none. Kept as one over it because that runs in a straight line across a flat
   * wall at any angle, so the shader can fill in between the three rays (lightMaterials.ts).
   */
  readonly walls: [number, number, number] = [0, 0, 0];
  /** How much of the sun reaches it (0 in a building's shade, 1 in the open). */
  sun = 1;
  private readonly found: [number, number, number] = [0, 0, 0];
  private inSun = 1;
  private wait: number;

  /** `turn` (0 to 1): which part of the wait it starts in, so cars don't all look in the same frame. */
  constructor(turn = 0) {
    this.wait = turn * LOOK.every;
  }

  /**
   * The car's middle on the ground, the way it points (unit) and half its length (m).
   * `beams`: its headlights are on; `shade`: buildings throw shadows here.
   */
  update(rapier: Rapier, walls: RefObject<Collider | null> | undefined, x: number, ground: number, z: number, fx: number, fz: number, half: number, beams: boolean, shade: boolean, dt: number) {
    this.wait -= dt;
    const wall = walls?.current;
    if (this.wait <= 0 && wall) {
      this.wait = LOOK.every;
      const reach = (dx: number, dy: number, dz: number, far: number) => {
        const n = Math.hypot(dx, dy, dz);
        Object.assign(dir, { x: dx / n, y: dy / n, z: dz / n });
        return wall.castRay(new rapier.Ray(from, dir), far, true) / n;
      };
      if (beams) {
        const out = half - LAMP.inset;
        Object.assign(from, { x: x + fx * out, y: ground + LAMP.up, z: z + fz * out });
        for (const i of [0, 1, 2]) {
          const side = (1 - i) * BEAM_SIDE; // +x of the car is its left: (fz, -fx)
          const ahead = reach(fx + fz * side, 0, fz - fx * side, 30);
          this.found[i] = ahead >= 0 ? 1 / Math.max(0.05, ahead - LAMP.inset) : 0;
        }
      }
      if (shade && SKY_LOOK.now.light.shadows) {
        // The walls stand on level ground here (geometry/hills.ts), so the ray bends the other way: lower where the ground is higher.
        const here = hillAt(x, -z);
        const spot = (t: number) => ({ x: x + LIGHT_DIR.x * t, y: ground + 0.5 + LIGHT_DIR.y * t + here - hillAt(x + LIGHT_DIR.x * t, -z - LIGHT_DIR.z * t), z: z + LIGHT_DIR.z * t });
        this.inSun = 1;
        for (let i = 1; i < LOOK.sun.length && this.inSun; i++) {
          const [a, b] = [spot(LOOK.sun[i - 1]), spot(LOOK.sun[i])];
          Object.assign(from, a);
          if (reach(b.x - a.x, b.y - a.y, b.z - a.z, Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)) >= 0) this.inSun = 0;
        }
      } else this.inSun = 1;
    }
    const k = Math.min(1, dt * LOOK.rate);
    for (const i of [0, 1, 2]) this.walls[i] += (this.found[i] - this.walls[i]) * k;
    this.sun += (this.inSun - this.sun) * k;
  }
}
