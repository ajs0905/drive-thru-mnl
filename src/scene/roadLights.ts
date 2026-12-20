/**
 * What the player's and the cops' lamps throw on the road: headlight beams, the tail lamps'
 * red behind the bumper, and a light bar's red and blue. Every car's are instances of the
 * same three meshes, so a full chase costs three draws more than an empty street, and none
 * by day. (Traffic has its own beams, Traffic.tsx.)
 */
import { Color, Group, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import type { SirenGlow } from '../car/sirens';
import { beamFan, beamMaterial, CAR_LIGHT_LIFT, lampsOn, lightQuad, tailMaterial, washMaterial } from './lightMaterials';

/** The player and the cops: a full chase at the top level, a roadblock waiting, the cops about and the wrecks. */
export const LIT_CARS = 32;
export const ROAD_LIGHTS = {
  /** Headlights: color, how far they reach and how wide the light gets (m, half). */
  beam: { color: [0.74, 0.67, 0.53], reach: 11, wide: 8.5 },
  /** Tail lamps: color, how far back (m, half), how wide, and how strong driving and braking (or standing). */
  tail: { color: [0.85, 0.07, 0.04], reach: 1.7, wide: 1.4, driving: 0.22, braking: 0.71, rate: 10 },
  /** Light bar: colors, reach (m), and how far to its side each is. */
  siren: { red: [0.75, 0.06, 0.04], blue: [0.07, 0.16, 0.9], reach: 7.5, side: 1.6 },
};

export interface CarLights {
  x: number;
  z: number;
  /** Which way it points (unit, x and z), and half its length (m). */
  fx: number;
  fz: number;
  half: number;
  /** The road under its wheels (m), null off the ground. */
  ground: number | null;
  braking: boolean;
  /** What stops its headlights (carSurroundings.ts). */
  walls?: readonly [number, number, number];
  /** Disabled, or hiding with its lights off. */
  dark?: boolean;
  siren?: SirenGlow;
  /** Its light bar is all blue. */
  blueSirens?: boolean;
}

const [m, q, at, size, up, none, c] = [new Matrix4(), new Quaternion(), new Vector3(), new Vector3(), new Vector3(0, 1, 0), new Quaternion(), new Color()];

/** Writes the walls round a car into its beam's matrix, for the shader (lightMaterials.ts `beamMaterial`). */
export function stopAt(beams: InstancedMesh, i: number, walls: readonly [number, number, number] = [0, 0, 0]) {
  beams.instanceMatrix.array.set(walls, i * 16 + 4);
}

export class RoadLights {
  readonly group = new Group();
  private readonly beams: InstancedMesh;
  private readonly tails: InstancedMesh;
  private readonly washes: InstancedMesh;
  private readonly free = Array.from({ length: LIT_CARS }, (_, i) => LIT_CARS - 1 - i);
  private readonly red = new Float32Array(LIT_CARS);

  constructor() {
    const quad = lightQuad();
    const mesh = (material: InstancedMesh['material'], count: number, shape = quad) => {
      const out = new InstancedMesh(shape, material, count);
      for (let i = 0; i < count; i++) {
        out.setMatrixAt(i, m.makeScale(0, 0, 0));
        out.setColorAt(i, c.setRGB(0, 0, 0));
      }
      out.frustumCulled = false;
      out.renderOrder = 2;
      this.group.add(out);
      return out;
    };
    this.beams = mesh(beamMaterial(), LIT_CARS, beamFan());
    this.tails = mesh(tailMaterial(), LIT_CARS);
    this.washes = mesh(washMaterial(), LIT_CARS * 2);
    this.group.visible = false;
  }

  /** A place for a car's lights (-1 when they're all taken: it goes without). */
  claim(): number {
    return this.free.pop() ?? -1;
  }

  release(slot: number) {
    if (slot < 0) return;
    this.clear(slot);
    this.free.push(slot);
  }

  private clear(slot: number) {
    m.makeScale(0, 0, 0);
    this.beams.setMatrixAt(slot, m);
    this.tails.setMatrixAt(slot, m);
    this.washes.setMatrixAt(slot * 2, m);
    this.washes.setMatrixAt(slot * 2 + 1, m);
    this.red[slot] = 0;
    this.changed();
  }

  /** Puts a car's lights where it is now (every frame it's drawn). */
  set(slot: number, car: CarLights, dt: number) {
    if (slot < 0 || !lampsOn()) return;
    if (car.ground === null || car.dark) return this.clear(slot);
    const { beam, tail, siren } = ROAD_LIGHTS;
    const y = car.ground + CAR_LIGHT_LIFT;
    q.setFromAxisAngle(up, Math.atan2(car.fx, car.fz));
    const put = (mesh: InstancedMesh, i: number, along: number, side: number, wide: number, long: number, turned: boolean) =>
      mesh.setMatrixAt(i, m.compose(at.set(car.x + car.fx * along + car.fz * side, y, car.z + car.fz * along - car.fx * side), turned ? q : none, size.set(wide, 1, long)));
    put(this.beams, slot, car.half + beam.reach, 0, beam.wide, beam.reach, true);
    stopAt(this.beams, slot, car.walls);
    this.beams.setColorAt(slot, c.setRGB(beam.color[0], beam.color[1], beam.color[2]));
    put(this.tails, slot, -(car.half + tail.reach - 0.45), 0, tail.wide, tail.reach, true);
    this.red[slot] += ((car.braking ? tail.braking : tail.driving) - this.red[slot]) * Math.min(1, dt * tail.rate);
    this.tails.setColorAt(slot, c.setRGB(tail.color[0], tail.color[1], tail.color[2]).multiplyScalar(this.red[slot]));
    for (const i of [0, 1]) {
      const glow = (i === 0 ? car.siren?.red : car.siren?.blue) ?? 0;
      const color = i === 0 && !car.blueSirens ? siren.red : siren.blue;
      put(this.washes, slot * 2 + i, 0, i === 0 ? siren.side : -siren.side, glow > 0 ? siren.reach : 0, siren.reach, false);
      this.washes.setColorAt(slot * 2 + i, c.setRGB(color[0], color[1], color[2]).multiplyScalar(glow));
    }
    this.changed();
  }

  private changed() {
    for (const mesh of [this.beams, this.tails, this.washes]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  /** Once a frame: nothing drawn by day. */
  update() {
    this.group.visible = lampsOn();
  }

  dispose() {
    this.beams.geometry.dispose();
    this.tails.geometry.dispose();
    for (const mesh of [this.beams, this.tails, this.washes]) {
      (mesh.material as { dispose: () => void }).dispose();
      mesh.dispose();
    }
  }
}
