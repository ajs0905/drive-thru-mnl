/**
 * What the player's and the cops' lamps throw on the road: headlight beams, the tail lamps'
 * red behind the bumper, a light bar's red and blue, and on a wet road all of them mirrored.
 * Every car's are instances of the same few meshes, so a full chase costs three draws more
 * than an empty street (five in the rain, with the water off the tires), and none by day. (Traffic has its own beams, Traffic.tsx.)
 */
import { Color, Group, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import { RoadSpray } from './spray';
import { WEATHER } from './weather';
import type { SirenGlow } from '../car/sirens';
import { beamFan, beamMaterial, CAR_LIGHT_LIFT, GROUND_TURN, lampsOn, lightQuad, streakMaterial, tailMaterial, washMaterial } from './lightMaterials';

/** The player and the cops: a full chase at the top level, a roadblock waiting, the cops about and the wrecks. */
export const LIT_CARS = 32;
export const ROAD_LIGHTS = {
  /** Headlights: color, how far they reach and how wide the light gets (m, half). */
  beam: { color: [0.74, 0.67, 0.53], reach: 12, wide: 8.5 },
  /** Tail lamps: color, how far back (m, half), how wide, and how strong driving and braking (or standing). */
  tail: { color: [0.85, 0.07, 0.04], reach: 1.7, wide: 1.4, driving: 0.22, braking: 0.71, rate: 10 },
  /** Light bar: colors, reach (m), and how far to its side each is. */
  siren: { red: [0.75, 0.06, 0.04], blue: [0.07, 0.16, 0.9], reach: 7.5, side: 1.6 },
};

/** Over how many meters a slope is measured, what's too little and too much for a ramp (m per m), and when the car has been moved (m). */
const SLOPE = { over: 2.5, least: 0.025, most: 0.3, lost: 12 };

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
  /** The water their tires throw up on a wet road (drawn on its own: it shows with the lamps off too). */
  readonly spray = new RoadSpray();
  private readonly was = new Float32Array(LIT_CARS * 2);
  /** How steep the road under each car is (m per m, the way it points), and where that was measured from. */
  private readonly steep = Array.from({ length: LIT_CARS }, () => ({ rise: 0, x: NaN, y: 0, z: 0 }));
  /** Its lamps mirrored in a wet road: two headlights, two tail lamps, and the light bar's halves. */
  private readonly streaks: InstancedMesh;
  private readonly free = Array.from({ length: LIT_CARS }, (_, i) => LIT_CARS - 1 - i);
  private readonly red = new Float32Array(LIT_CARS);

  constructor() {
    const quad = lightQuad(2);
    const mesh = (material: InstancedMesh['material'], count: number, shape = quad, turn: number = GROUND_TURN.light) => {
      const out = new InstancedMesh(shape, material, count);
      for (let i = 0; i < count; i++) {
        out.setMatrixAt(i, m.makeScale(0, 0, 0));
        out.setColorAt(i, c.setRGB(0, 0, 0));
      }
      out.frustumCulled = false;
      out.renderOrder = turn;
      this.group.add(out);
      return out;
    };
    this.beams = mesh(beamMaterial(), LIT_CARS, beamFan());
    this.tails = mesh(tailMaterial(), LIT_CARS);
    this.washes = mesh(washMaterial(), LIT_CARS * 2);
    this.streaks = mesh(streakMaterial(), LIT_CARS * 6, quad, 2);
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
    this.steep[slot].x = NaN;
    m.makeScale(0, 0, 0);
    this.beams.setMatrixAt(slot, m);
    this.tails.setMatrixAt(slot, m);
    this.washes.setMatrixAt(slot * 2, m);
    this.washes.setMatrixAt(slot * 2 + 1, m);
    for (let i = 0; i < 6; i++) this.streaks.setMatrixAt(slot * 6 + i, m);
    this.red[slot] = 0;
    this.changed();
  }

  /** Puts a car's lights where it is now (every frame it's drawn). */
  set(slot: number, car: CarLights, dt: number) {
    if (slot < 0) return;
    if (WEATHER.wet > 0 && dt > 0) {
      const v = Math.hypot(car.x - this.was[slot * 2], car.z - this.was[slot * 2 + 1]) / dt;
      if (v < 80) this.spray.car(slot, car.x, car.ground, car.z, car.fx, car.fz, car.half, v, dt);
    }
    this.was.set([car.x, car.z], slot * 2);
    if (!lampsOn()) return;
    if (car.ground === null || car.dark) return this.clear(slot);
    const { beam, tail, siren } = ROAD_LIGHTS;
    const y = car.ground + CAR_LIGHT_LIFT;
    const rise = this.rise(slot, car.x, car.ground, car.z, car.fx, car.fz);
    q.setFromAxisAngle(up, Math.atan2(car.fx, car.fz));
    const put = (mesh: InstancedMesh, i: number, along: number, side: number, wide: number, long: number, turned: boolean) =>
{
      m.compose(at.set(car.x + car.fx * along + car.fz * side, y + rise * along, car.z + car.fz * along - car.fx * side), turned ? q : none, size.set(wide, 1, long));
      // Leaning with the road on a ramp.
      if (turned) m.elements[9] += rise * long;
      else { m.elements[1] += rise * car.fx * wide; m.elements[9] += rise * car.fz * long; }
      mesh.setMatrixAt(i, m);
    };
    put(this.beams, slot, car.half + beam.reach, 0, beam.wide, beam.reach, true);
    stopAt(this.beams, slot, car.walls);
    this.beams.setColorAt(slot, c.setRGB(beam.color[0], beam.color[1], beam.color[2]));
    // On a wet road the red reaches farther back.
    const reach = tail.reach * (1 + 0.55 * WEATHER.wet * (1 - WEATHER.roof));
    put(this.tails, slot, -(car.half + reach - 0.45), 0, tail.wide, reach, true);
    this.red[slot] += ((car.braking ? tail.braking : tail.driving) - this.red[slot]) * Math.min(1, dt * tail.rate);
    this.tails.setColorAt(slot, c.setRGB(tail.color[0], tail.color[1], tail.color[2]).multiplyScalar(this.red[slot]));
    for (const i of [0, 1]) {
      const glow = (i === 0 ? car.siren?.red : car.siren?.blue) ?? 0;
      const color = i === 0 && !car.blueSirens ? siren.red : siren.blue;
      put(this.washes, slot * 2 + i, 0, i === 0 ? siren.side : -siren.side, glow > 0 ? siren.reach : 0, siren.reach, false);
      this.washes.setColorAt(slot * 2 + i, c.setRGB(color[0], color[1], color[2]).multiplyScalar(glow));
    }
    if (WEATHER.wet > 0) {
      const lamp = (i: number, along: number, side: number, high: number, wide: number, r: number, g: number, b: number, k: number) => {
        this.streaks.setMatrixAt(slot * 6 + i, m.compose(at.set(car.x + car.fx * along + car.fz * side, y + high, car.z + car.fz * along - car.fx * side), none, size.set(wide, high + CAR_LIGHT_LIFT - 0.05, 1)));
        this.streaks.setColorAt(slot * 6 + i, c.setRGB(r, g, b).multiplyScalar(k));
      };
      const red = this.red[slot];
      for (const i of [0, 1]) {
        const side = i === 0 ? 0.62 : -0.62;
        lamp(i, car.half, side, 0.62, 0.7, 1, 0.93, 0.78, 0.5);
        lamp(2 + i, -car.half, side, 0.72, 0.62, 1, 0.1, 0.06, 0.25 + 0.7 * red);
        const glow = (i === 0 ? car.siren?.red : car.siren?.blue) ?? 0;
        const all = car.blueSirens || i === 1;
        lamp(4 + i, 0, side * 0.65, 1.6, 1.3, all ? 0.12 : 1, all ? 0.3 : 0.1, all ? 1 : 0.06, glow);
      }
    }
    this.changed();
  }

  /** The slope of the road, from the height it had a few meters back; 0 where it's only a curb or a bump. */
  private rise(slot: number, x: number, y: number, z: number, fx: number, fz: number): number {
    const e = this.steep[slot];
    const along = (x - e.x) * fx + (z - e.z) * fz;
    const far = Math.hypot(x - e.x, z - e.z);
    // Put somewhere else, or sideways: from here on.
    if (!(far < SLOPE.lost)) Object.assign(e, { rise: 0, x, y, z });
    else if (far > SLOPE.over) {
      const now = Math.abs(along) > far * 0.7 ? (y - e.y) / along : 0;
      e.rise += ((Math.abs(now) < SLOPE.least || Math.abs(now) > SLOPE.most ? 0 : now) - e.rise) * 0.6;
      Object.assign(e, { x, y, z });
    }
    return e.rise;
  }

  private changed() {
    for (const mesh of [this.beams, this.tails, this.washes, this.streaks]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  /** Once a frame: nothing drawn by day. */
  update(dt: number) {
    this.spray.update(dt);
    this.group.visible = lampsOn();
    this.streaks.visible = WEATHER.wet > 0 && WEATHER.inside < 1;
  }

  dispose() {
    this.spray.dispose();
    this.beams.geometry.dispose();
    this.tails.geometry.dispose();
    for (const mesh of [this.beams, this.tails, this.washes, this.streaks]) {
      (mesh.material as { dispose: () => void }).dispose();
      mesh.dispose();
    }
  }
}
