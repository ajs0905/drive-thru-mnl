/**
 * What the player's car leaves behind when it's pushed: dark tire marks and smoke where a tire slides
 * (a drift, the handbrake, hard braking, spinning away from a stop), a small orange backfire from the
 * pipes when it shifts up at high revs with the gas held, and sparks where it scrapes a wall or another
 * car, with the scratch left on the wall.
 *
 * The marks, the scratches, the smoke and the sparks are one mesh each: a ring of pieces written once and
 * moved and faded by its shader, so a long drift costs the same as a short one, and nothing is drawn
 * when there's nothing to see.
 */
import { AdditiveBlending, BufferAttribute, BufferGeometry, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Quaternion, ShaderMaterial, Vector3, Vector4, type Object3D, type Sprite } from 'three';
import type { Vec3 } from '../car/chaseCamera';
import { flame, glow, light, textures } from './flame';
import { HILL_GLSL, HILL_UNIFORMS } from './hillShader';
import { lightQuad } from './lightMaterials';
import { LOOK_UNIFORM, LOOK_VERTEX } from './look';

export const CAR_FX = {
  /** Marks: how many pieces are kept, each this long (m), how wide (m), and how dark at most. They stay `stay` s, then fade over `fade` s. */
  marks: { pieces: 1100, step: 0.4, wide: 0.27, dark: 0.88, stay: 16, fade: 8 },
  /** Smoke: puffs kept, one per wheel every this far along (m) or this many s, whichever comes first, living this long (s). */
  smoke: { puffs: 360, step: 0.42, every: 0.05, life: 1.2 },
  /** Backfire: how long (s), and from this share of the red line. A small flicker on purpose: the long flames are nitro's. */
  fire: { time: 0.09, revs: 0.8 },
  /**
   * Scraping metal on a wall or a car: sparks kept, how many for each meter it scrapes, from this fast
   * (m/s), at most this many a step; a hard hit's burst; two cars side by side count as scraping at this
   * share of their speed. `dots` of them are glowing bits that bounce, the rest long streaks: how far each
   * one goes past the camera in `blur` s (from, to). They last `life` s (from, to).
   */
  sparks: { kept: 2200, perMeter: 62, from: 2.5, most: 30, burst: 220, rub: 0.6, dots: 0.3, blur: [0.028, 0.068], life: { streak: [0.13, 0.33], dot: [0.25, 0.65] } },
  /** Hitting a prop: sparks from this fast (m/s), how many (from there to `fast`), and how long (s) until the same one sparks again. */
  props: { from: 4, fast: 28, burst: [40, 150], again: 0.8 },
  /** The scratch it leaves on a wall: pieces kept, each this long (m), how wide (m), and how strong at most. */
  scratch: { pieces: 260, step: 0.3, wide: 0.24, dark: 0.75, stay: 16, fade: 8 },
};

/** How big each car's backfire is. Cars not here have none. */
export const BACKFIRE: Record<string, number> = { 'hot-hatch': 0.75, 'compact-coupe': 0.8, 'sports-coupe': 0.9, 'muscle-car': 1, supercar: 1, hypercar: 1.1 };

const between = ([from, to]: number[]) => from + Math.random() * (to - from);

const ramp = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** How a wheel slides now: how dark its mark is and how much it smokes (0 to 1 each). */
export interface Slide {
  mark: number;
  smoke: number;
}

export interface SlideInput {
  /** m/s over the ground, the body's slip angle (rad), slowing down (m/s^2). */
  speed: number;
  slip: number;
  slowing: number;
  /** The brake pedal, 0 to 1 (a crash slows it down too, but its tires don't slide). */
  brake: number;
  front: boolean;
  contact: boolean;
  /** Its tire spins or is locked (physics/car.ts `WheelState.slipping`); on the gas; on the handbrake. */
  slipping: boolean;
  gas: number;
  handbrake: boolean;
  /** Pulling this hard to a side (m/s^2, unsigned): the tires of a car turning hard leave marks. */
  turning?: number;
}

/** What one wheel's slide leaves. */
export function slideOf(w: SlideInput, out: Slide): Slide {
  out.mark = out.smoke = 0;
  if (!w.contact || w.speed < 1.5) return out;
  // Sliding sideways: the back does it, the front follows a good deal less.
  const side = ramp(0.14, 0.42, Math.abs(w.slip)) * ramp(4, 9, w.speed) * (w.front ? 0.35 : 1);
  const locked = !w.front && w.handbrake ? ramp(3, 8, w.speed) * 0.8 : 0;
  const brake = Math.min(1, w.brake * 1.5) * ramp(7.5, 11, w.slowing) * ramp(2, 7, w.speed);
  const spin = w.slipping && w.gas > 0.5 ? 1 - ramp(9, 16, w.speed) : 0;
  // Turning hard, from the speed of a corner up: dark lines, and a wisp of smoke off the back tires in the hardest ones.
  const pull = w.turning ?? 0;
  const turn = ramp(14, 23, pull) * ramp(9, 14, w.speed) * (w.front ? 0.6 : 0.85);
  const wisp = w.front ? 0 : ramp(23, 31, pull) * ramp(11, 17, w.speed) * 0.35;
  out.mark = Math.min(1, Math.max(side, locked, brake * 0.75, spin * 0.8, turn));
  out.smoke = Math.min(1, Math.max(side * ramp(3, 11, w.speed), locked * 0.5, brake * 0.3, spin * 0.7, wisp));
  if (w.front) out.smoke *= 0.4;
  return out;
}

/** A tire's: darker at its shoulders, broken up a little along the way. */
const TIRE = `float a = abs(vAcross);
  strong = (1.0 - smoothstep(0.78, 1.0, a)) * (0.72 + 0.28 * smoothstep(0.15, 0.7, a)) * (0.88 + 0.12 * sin(vAlong * 7.3) * sin(vAlong * 2.9 + vAcross * 2.0));`;
/** A scratch's: a few thin lines side by side, each its own strength, coming and going. */
const SCRATCHES = `float y = (vAcross + 0.03 * sin(vAlong * 1.7)) * 4.0;
  float line = floor(y);
  float own = fract(sin(line * 12.99 + 4.1) * 43.76);
  strong = (1.0 - smoothstep(0.08 + 0.2 * own, 0.2 + 0.26 * own, abs(fract(y) - 0.5))) * (0.3 + 0.7 * own);
  strong *= smoothstep(0.05, 0.55, 0.55 + 0.45 * sin(vAlong * (0.9 + own * 1.9) + line * 2.3)) * (1.0 - smoothstep(0.85, 1.0, abs(vAcross)));`;

interface MarkSize {
  pieces: number;
  step: number;
  wide: number;
  dark: number;
  stay: number;
  fade: number;
}

class Marks {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly at: BufferAttribute;
  /** Across (-1 or 1), how dark, along (m), when (s). */
  private readonly look: BufferAttribute;
  private readonly uniforms = { ...HILL_UNIFORMS, clock: { value: 0 }, head: { value: 0 } };
  private next = 0;
  private readonly wheels: { on: boolean; piece: number; x: number; y: number; z: number; ends: Float32Array; dark: number; along: number }[];
  private readonly size: MarkSize;
  /** The last of them is gone by then (s): nothing to draw. */
  private until = 0;

  constructor(wheels: number, size: MarkSize, color: string, pattern: string) {
    this.size = size;
    const n = size.pieces;
    const g = new BufferGeometry();
    this.at = new BufferAttribute(new Float32Array(n * 12), 3);
    this.look = new BufferAttribute(new Float32Array(n * 16), 4);
    const index = new Uint16Array(n * 6);
    const order = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const v = i * 4;
      index.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], i * 6);
      order.fill(i / n, v, v + 4);
    }
    g.setIndex(new BufferAttribute(index, 1));
    g.setAttribute('position', this.at);
    g.setAttribute('look4', this.look);
    g.setAttribute('order', new BufferAttribute(order, 1));
    this.mesh = new Mesh(
      g,
      new ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
${HILL_GLSL}
attribute vec4 look4;
attribute float order;
uniform float clock;
uniform float head;
varying float vAcross;
varying float vAlong;
varying float vDark;
void main() {
  vAcross = look4.x;
  vAlong = look4.z;
  float age = clock - look4.w;
  // Old ones fade, and the ones about to be used again.
  float left = fract(order - head);
  vDark = look4.y * (1.0 - smoothstep(${size.stay.toFixed(1)}, ${(size.stay + size.fade).toFixed(1)}, age)) * smoothstep(0.0, 0.12, left);
  if (vDark <= 0.003) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  vec3 p = position;
  p.y += hillAt(p.xz);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  #include <logdepthbuf_vertex>
}`,
        fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
varying float vAcross;
varying float vAlong;
varying float vDark;
void main() {
  #include <logdepthbuf_fragment>
  float strong = 1.0;
  ${pattern}
  gl_FragColor = vec4(${color}, vDark * strong);
  #include <colorspace_fragment>
}`,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        side: 2,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.wheels = Array.from({ length: wheels }, () => ({ on: false, piece: 0, x: 0, y: 0, z: 0, ends: new Float32Array(6), dark: 0, along: 0 }));
  }

  tick(time: number) {
    this.uniforms.clock.value = time;
    this.mesh.visible = time < this.until;
  }

  /** Wheel `i` touches the ground (or `upright`, the car touches a wall) at (x, y, z) and leaves a mark this `dark` (0: none). */
  touch(i: number, x: number, y: number, z: number, dark: number, time: number, upright = false) {
    const w = this.wheels[i];
    const M = this.size;
    const [dx, dz] = [x - w.x, z - w.z];
    const d = Math.hypot(dx, dz);
    if (dark < 0.04 || !(d <= 6)) {
      w.on = false;
      [w.x, w.y, w.z] = [x, y, z];
      return;
    }
    if (d < 0.02) return;
    const [sx, sy, sz] = upright ? [0, M.wide * 0.5, 0] : [(dz / d) * M.wide * 0.5, 0, (-dx / d) * M.wide * 0.5];
    if (!w.on) {
      w.ends.set([w.x - sx, w.y - sy, w.z - sz, w.x + sx, w.y + sy, w.z + sz]);
      w.dark = 0;
      w.along = 0;
      w.on = true;
      this.take(w);
    }
    // The piece under the wheel grows with it, then the next one goes on from its end.
    const [p, l, v] = [this.at.array, this.look.array, w.piece * 4];
    p.set(w.ends, v * 3);
    p.set([x - sx, y - sy, z - sz, x + sx, y + sy, z + sz], v * 3 + 6);
    const full = dark * M.dark;
    l.set([-1, w.dark, w.along, time, 1, w.dark, w.along, time, -1, full, w.along + d, time, 1, full, w.along + d, time], v * 4);
    this.at.needsUpdate = this.look.needsUpdate = true;
    this.until = time + M.stay + M.fade;
    if (d >= M.step) {
      w.ends.set([x - sx, y - sy, z - sz, x + sx, y + sy, z + sz]);
      [w.x, w.y, w.z] = [x, y, z];
      w.dark = full;
      w.along += d;
      this.take(w);
    }
  }

  /** Not touching any more: the next touch starts a new mark. */
  lift(i: number) {
    this.wheels[i].on = false;
    this.wheels[i].x = Infinity;
  }

  private take(w: { piece: number }) {
    w.piece = this.next;
    // Not drawn until it's written.
    this.look.array.fill(0, w.piece * 16, w.piece * 16 + 16);
    this.next = (this.next + 1) % this.size.pieces;
    this.uniforms.head.value = this.next / this.size.pieces;
  }
}

class Smoke {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly place: InstancedBufferAttribute;
  private readonly flow: InstancedBufferAttribute;
  private readonly clock = { value: 0 };
  private next = 0;
  private until = 0;

  constructor() {
    const n = CAR_FX.smoke.puffs;
    const quad = lightQuad();
    const g = new InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    this.place = new InstancedBufferAttribute(new Float32Array(n * 4).fill(-100), 4);
    this.flow = new InstancedBufferAttribute(new Float32Array(n * 4), 4);
    g.setAttribute('place', this.place);
    g.setAttribute('flow', this.flow);
    g.instanceCount = n;
    this.mesh = new Mesh(
      g,
      new ShaderMaterial({
        uniforms: { look: LOOK_UNIFORM, ...HILL_UNIFORMS, clock: this.clock },
        vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
${LOOK_VERTEX}
${HILL_GLSL}
attribute vec4 place;
attribute vec4 flow;
uniform float clock;
varying vec2 vAt;
varying float vA;
varying float vSeed;
void main() {
  float t = clock - place.w;
  float age = t / ${CAR_FX.smoke.life.toFixed(2)};
  vAt = position.xz;
  vSeed = fract(place.x * 3.7 + place.z * 1.9);
  if (age < 0.0 || age > 1.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  vec3 p = place.xyz + vec3(flow.x, 0.0, flow.z) * (1.0 - exp(-t * 2.4)) / 2.4;
  p.y += 0.12 + t * (0.5 + 0.5 * vSeed) + hillAt(p.xz);
  float s = mix(0.24, 1.6, sqrt(age)) * (0.75 + 0.5 * vSeed) * (0.5 + 0.5 * flow.w);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float turn = vSeed * 6.28 + t * (vSeed - 0.5) * 1.6;
  mv.xy += mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xz * s;
  vA = flow.w * pow(1.0 - age, 1.5) * smoothstep(0.0, 0.07, age) * smoothstep(0.6, 2.2, -mv.z);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`,
        fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
${LOOK_VERTEX}
varying vec2 vAt;
varying float vA;
varying float vSeed;
void main() {
  #include <logdepthbuf_fragment>
  float d = length(vAt);
  if (d > 1.0) discard;
  float cloud = 0.6 + 0.6 * lookNoise(vAt * 2.2 + vSeed * 40.0);
  vec3 sky = mix(lookSky(vec3(0.0, 0.35, 0.94)), lookSky(vec3(0.94, 0.35, 0.0)), 0.5);
  float bright = max(sky.r, max(sky.g, sky.b));
  // Never darker than the street lamps leave it.
  vec3 c = max(mix(sky, vec3(bright), 0.6) * 0.95 + 0.07, vec3(0.3, 0.29, 0.31));
  gl_FragColor = vec4(c, vA * 0.82 * (1.0 - d * d) * (1.0 - d * 0.6) * cloud);
  #include <colorspace_fragment>
}`,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        side: 2,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  tick(time: number) {
    this.clock.value = time;
    this.mesh.visible = time < this.until;
  }

  puff(x: number, y: number, z: number, vx: number, vz: number, thick: number, time: number) {
    const i = this.next;
    this.next = (i + 1) % CAR_FX.smoke.puffs;
    this.place.setXYZW(i, x, y, z, time);
    this.flow.setXYZW(i, vx, 0, vz, thick);
    this.place.needsUpdate = this.flow.needsUpdate = true;
    this.until = Math.max(this.until, time + CAR_FX.smoke.life);
  }
}

class Sparks {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  /** Where (and when), how it's thrown (and how long it lives; below zero: a dot), how high the road is. */
  private readonly place: InstancedBufferAttribute;
  private readonly flow: InstancedBufferAttribute;
  private readonly floor: InstancedBufferAttribute;
  /** `car`: its middle (x, z) and the way it points; `body`: its half width and half length. Sparks off its nose never show through it. */
  private readonly uniforms = { ...HILL_UNIFORMS, clock: { value: 0 }, going: { value: new Vector3() }, car: { value: new Vector4(0, 0, 0, 1) }, body: { value: new Vector3() } };
  private next = 0;
  private until = 0;

  constructor(half: readonly [number, number]) {
    this.uniforms.body.value.set(half[0], half[1], 0);
    const S = CAR_FX.sparks;
    const n = S.kept;
    const quad = lightQuad();
    const g = new InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    this.place = new InstancedBufferAttribute(new Float32Array(n * 4).fill(-100), 4);
    this.flow = new InstancedBufferAttribute(new Float32Array(n * 4).fill(0.1), 4);
    this.floor = new InstancedBufferAttribute(new Float32Array(n * 2), 2);
    g.setAttribute('place', this.place);
    g.setAttribute('flow', this.flow);
    g.setAttribute('road', this.floor);
    g.instanceCount = n;
    this.mesh = new Mesh(
      g,
      new ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
${HILL_GLSL}
attribute vec4 place;
attribute vec4 flow;
attribute vec2 road;
uniform float clock;
uniform vec3 going;
uniform vec4 car;
uniform vec3 body;
varying vec2 vAt;
varying float vAge;
varying float vDot;
varying float vLong;
vec3 way(float t) {
  // Thrown, falling, slowed by the air, up again off the road.
  float d = (1.0 - exp(-t * 1.6)) / 1.6;
  vec3 p = place.xyz + flow.xyz * d - vec3(0.0, 4.9 * t * t, 0.0);
  if (p.y < road.x) p.y = road.x + min(0.5, (road.x - p.y) * 0.35);
  return p;
}
// Behind its nose and no wider than the car: in it, or gone through it.
bool through(vec2 p) {
  vec2 d = p - car.xy;
  return dot(d, car.zw) < body.y - 0.12 && abs(d.x * car.w - d.y * car.z) < body.x + 0.03;
}
void main() {
  float t = clock - place.w;
  vAge = t / abs(flow.w);
  vAt = position.xz;
  vDot = step(flow.w, 0.0);
  vLong = 0.0;
  gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
  if (vAge < 0.0 || vAge > 1.0) return;
  float own = fract(place.x * 13.7 + place.z * 7.3 + place.w * 91.0);
  vec3 head = way(t);
  if (road.y > 0.5 && through(head.xz)) return;
  float up = hillAt(head.xz);
  vec4 b = viewMatrix * vec4(head + vec3(0.0, up, 0.0), 1.0);
  vec4 mv;
  if (vDot > 0.5) {
    if (b.z > -0.6) return;
    mv = b;
    mv.xy += position.xz * max(0.04 + 0.05 * own * own, -b.z * 0.0062) * (1.0 - 0.4 * vAge);
  } else {
    // A streak: where it was a moment ago, as the camera going along with the car saw it.
    float ago = min(t, mix(${S.blur[0].toFixed(3)}, ${S.blur[1].toFixed(3)}, own));
    vec3 tail = way(t - ago) + going * ago;
    if (road.y > 0.5 && through(tail.xz)) return;
    vec4 a = viewMatrix * vec4(tail + vec3(0.0, up, 0.0), 1.0);
    // Cut where it goes past the camera.
    const float NEAR = -0.7;
    if (a.z > NEAR && b.z > NEAR) return;
    if (b.z > NEAR) b = mix(a, b, (NEAR - a.z) / (b.z - a.z));
    if (a.z > NEAR) a = mix(b, a, (NEAR - b.z) / (a.z - b.z));
    vec3 along = b.xyz - a.xyz;
    vLong = smoothstep(0.2, 1.4, length(along));
    mv = mix(a, b, position.z * 0.5 + 0.5);
    vec3 side = cross(along, mv.xyz);
    side = length(side) > 0.00001 ? normalize(side) : vec3(1.0, 0.0, 0.0);
    mv.xyz += side * position.x * max(0.010 + 0.012 * own * own, -mv.z * 0.0026);
  }
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`,
        fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
varying vec2 vAt;
varying float vAge;
varying float vDot;
varying float vLong;
void main() {
  #include <logdepthbuf_fragment>
  // Pale gold, then orange, then a dull red.
  vec3 c = mix(vec3(1.0, 0.76, 0.46), vec3(1.0, 0.43, 0.13), smoothstep(0.0, 0.45, vAge));
  c = mix(c, vec3(0.75, 0.16, 0.05), smoothstep(0.5, 1.0, vAge));
  float a;
  if (vDot > 0.5) {
    float d = length(vAt);
    if (d > 1.0) discard;
    a = (smoothstep(0.42, 0.12, d) + 0.45 * (1.0 - d) * (1.0 - d)) * (1.0 - vAge * vAge);
  } else {
    float end = 0.5 + 0.5 * vAt.y;
    a = (1.0 - vAt.x * vAt.x) * smoothstep(0.0, 0.25, end) * smoothstep(1.0, 0.8, end) * (1.0 - vAge * vAge) * mix(1.0, 0.85, vLong);
  }
  gl_FragColor = vec4(c * 1.5, a);
}`,
        transparent: true,
        depthWrite: false,
        blending: AdditiveBlending,
        toneMapped: false,
        side: 2,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
  }

  /** The car goes (vx, vz) now, and the camera with it; it's at (x, z), pointing (fx, fz). */
  tick(time: number, vx: number, vz: number, x: number, z: number, fx: number, fz: number) {
    this.uniforms.car.value.set(x, z, fx, fz);
    this.uniforms.clock.value = time;
    this.mesh.visible = time < this.until;
    this.uniforms.going.value.set(vx, 0, vz);
  }

  /** `n` of them from anywhere between (x, y, z) and as far as (lx, lz) behind it, over a road at `road`, thrown along (vx, vz) and off the thing touched (nx, nz), `wild` times as far to every side. */
  spray(n: number, x: number, y: number, z: number, lx: number, lz: number, road: number, vx: number, vz: number, nx: number, nz: number, wild: number, time: number) {
    const r = () => Math.random() - 0.5;
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (i + 1) % CAR_FX.sparks.kept;
      const dot = Math.random() < CAR_FX.sparks.dots;
      // Streaks stay behind, the glowing bits go along for a while.
      const share = dot ? 0.35 + Math.random() * 0.6 : Math.random() * 0.55;
      const off = (0.3 + Math.random() * 2.6) * wild;
      const side = (dot ? 2.2 : 1.4) * wild;
      const back = Math.random();
      this.place.setXYZW(i, x + lx * back + r() * 0.1, y + r() * 0.5, z + lz * back + r() * 0.1, time - Math.random() * 0.016);
      this.flow.setXYZW(i, vx * share + nx * off + r() * side, (dot ? 0.8 : -0.3) + Math.random() * (dot ? 3.4 : 3.6) * Math.sqrt(wild), vz * share + nz * off + r() * side, dot ? -between(CAR_FX.sparks.life.dot) : between(CAR_FX.sparks.life.streak));
      this.floor.setXY(i, road, 0);
    }
    this.place.needsUpdate = this.flow.needsUpdate = this.floor.needsUpdate = true;
    this.until = time + CAR_FX.sparks.life.dot[1];
  }

  /**
   * `n` of them off something the car drove into at (x, y, z), going (vx, vz): a fan along the
   * car's skin there, to both sides of the point (ax, az: along the skin), out from the car
   * (ox, oz) and up, most of them kept up with the car, so they go round it and not through it.
   */
  fan(n: number, x: number, y: number, z: number, ax: number, az: number, ox: number, oz: number, road: number, vx: number, vz: number, hard: number, time: number) {
    const r = () => Math.random() - 0.5;
    for (let k = 0; k < n; k++) {
      const i = this.next;
      this.next = (i + 1) % CAR_FX.sparks.kept;
      const dot = Math.random() < 0.45;
      const side = Math.random() < 0.5 ? -1 : 1;
      const across = side * (1.5 + Math.random() * (dot ? 6 : 9)) * (0.7 + 0.6 * hard);
      const out = 0.5 + Math.random() * 3.5;
      const keep = 0.72 + Math.random() * 0.36;
      this.place.setXYZW(i, x + ax * side * Math.random() * 0.35, y + r() * 0.35, z + az * side * Math.random() * 0.35, time - Math.random() * 0.016);
      this.flow.setXYZW(i, vx * keep + ax * across + ox * out, 0.6 + Math.random() * 4.2, vz * keep + az * across + oz * out, dot ? -between(CAR_FX.sparks.life.dot) : between(CAR_FX.sparks.life.streak));
      this.floor.setXY(i, road, 1);
    }
    this.place.needsUpdate = this.flow.needsUpdate = this.floor.needsUpdate = true;
    this.until = time + CAR_FX.sparks.life.dot[1];
  }
}

/** Where the car's body touches something hard now, in the world (three.js): the point, the way off it (flat), how fast it scrapes along it (m/s). */
export interface Scrape {
  x: number;
  y: number;
  z: number;
  nx: number;
  nz: number;
  vx: number;
  vz: number;
  /** How the other thing itself moves (m/s). */
  ox: number;
  oz: number;
  /** How fast the car itself goes (m/s): two cars rubbing at the same speed spark too, a little. */
  going: number;
  /** The touch furthest ahead: that's where it sparks. */
  sx: number;
  sy: number;
  sz: number;
  /** It's a wall (or anything else that never moves), on the car's left or right. */
  wall: boolean;
  /** It's a prop it knocks over (its body's handle), or null. */
  prop: number | null;
  left: boolean;
}

/** What the car says each frame. */
export interface CarFxFrame {
  /** Pulling this hard to a side (m/s^2, unsigned). */
  turning: number;
  dt: number;
  speed: number;
  slip: number;
  slowing: number;
  brake: number;
  gas: number;
  handbrake: boolean;
  /** How it's going (m/s, three.js x and z). */
  vx: number;
  vz: number;
  /** 0 dry to 1 soaked: a wet road takes no marks and makes no smoke. */
  wet: number;
}

export interface FxWheel {
  node: Object3D;
  front: boolean;
  contact: () => boolean;
  slipping: () => boolean;
  ground: () => number | null;
}

export class CarFx {
  readonly world = new Group();
  readonly onCar = new Group();
  private readonly marks: Marks;
  /** One for each side of the car. */
  private readonly scratches = new Marks(2, CAR_FX.scratch, 'vec3(0.55, 0.54, 0.52)', SCRATCHES);
  private readonly smoke = new Smoke();
  private readonly sparks: Sparks;
  private readonly body: Object3D;
  private readonly turn = new Quaternion();
  private readonly ahead = new Vector3();
  /** How it goes (m/s), as of the last frame. */
  private readonly going = { x: 0, z: 0 };
  private readonly wheels: FxWheel[];
  private readonly pipes: { fire: Mesh; core: Mesh; glow: Sprite }[];
  private readonly shapes: BufferGeometry[];
  private readonly fire = light();
  private readonly size: number;
  private readonly at = new Vector3();
  private readonly slide: Slide = { mark: 0, smoke: 0 };
  /** Each wheel's last puff: where, and how long ago. */
  private readonly last: { x: number; y: number; z: number; ago: number }[];
  private time = 0;
  private fired = 9;
  private owed = 0;
  /** The hot spot where it touches, and how hot it is now. */
  private readonly hot = glow(textures().blot, '#ffc070');
  private heat = 0;
  /** Each side's scratch: how high it runs, and whether it's being made now. */
  private readonly height = [0, 0];
  private readonly lined = [false, false];
  /** Props hit lately, and when. */
  private readonly knocked = new Map<number, number>();

  /** With Reduce flashing on: no backfire, and the hot spot doesn't flicker. */
  private readonly calm: boolean;

  /** `pipes` in the body's frame; `size`: the backfire's (0: none); `half`: the car's half width and half length (m). */
  constructor(body: Object3D, wheels: FxWheel[], pipes: Vec3[], size: number, half: readonly [number, number], calm = false) {
    this.body = body;
    this.sparks = new Sparks(half);
    this.calm = calm;
    this.wheels = wheels;
    this.last = wheels.map(() => ({ x: 0, y: 0, z: 0, ago: 9 }));
    this.size = calm ? 0 : size;
    this.marks = new Marks(wheels.length, CAR_FX.marks, 'vec3(0.012, 0.012, 0.014)', TIRE);
    this.world.add(this.marks.mesh, this.scratches.mesh, this.smoke.mesh, this.sparks.mesh, this.hot);
    this.hot.visible = false;
    this.hot.renderOrder = 5;
    // It lights up the edge of the car in front of it too.
    this.hot.material.depthTest = false;
    const fire = flame([[0, 0.034, '#ff9a4a', 0.5], [0.3, 0.05, '#ff7a22', 0.42], [0.65, 0.032, '#e84a10', 0.22], [1, 0.004, '#a02000', 0]]);
    const core = flame([[0, 0.02, '#ffd9a0', 0.55], [0.5, 0.022, '#ffa850', 0.35], [1, 0.003, '#ff7a22', 0]]);
    this.shapes = [fire, core];
    const material = this.fire;
    const { blot } = textures();
    this.pipes = (this.size > 0 ? pipes : []).map((p) => {
      const f = { fire: new Mesh(fire, material), core: new Mesh(core, material), glow: glow(blot, '#ff8a2a') };
      const at = new Group();
      at.position.set(...p);
      f.glow.position.z = -0.18;
      // Not cut off in a line where it meets the road.
      f.glow.material.depthTest = false;
      for (const m of [f.fire, f.core, f.glow]) {
        m.renderOrder = 4;
        m.visible = false;
        at.add(m);
      }
      this.onCar.add(at);
      return f;
    });
    body.add(this.onCar);
  }

  /** It shifted up at `revs` (a share of the red line), on the gas. */
  shifted(revs: number, gas: number) {
    if (!this.pipes.length || gas < 0.7 || revs < CAR_FX.fire.revs) return;
    this.fired = 0;
    // With a wisp of smoke.
    for (const p of this.pipes) {
      p.fire.getWorldPosition(this.at);
      this.smoke.puff(this.at.x, this.at.y - 0.1, this.at.z, 0, 0, 0.13, this.time);
    }
  }

  update(f: CarFxFrame) {
    this.time += f.dt;
    this.marks.tick(this.time);
    this.scratches.tick(this.time);
    this.smoke.tick(this.time);
    this.body.getWorldPosition(this.at);
    this.body.getWorldQuaternion(this.turn);
    this.ahead.set(0, 0, 1).applyQuaternion(this.turn).setY(0).normalize();
    this.sparks.tick(this.time, f.vx, f.vz, this.at.x, this.at.z, this.ahead.x, this.ahead.z);
    [this.going.x, this.going.z] = [f.vx, f.vz];
    const S = CAR_FX.smoke;
    this.wheels.forEach((w, i) => {
      const y = w.ground();
      const s = slideOf({ speed: f.speed, slip: f.slip, slowing: f.slowing, brake: f.brake, front: w.front, contact: w.contact() && y !== null, slipping: w.slipping(), gas: f.gas, handbrake: f.handbrake, turning: f.turning }, this.slide);
      w.node.getWorldPosition(this.at);
      this.marks.touch(i, this.at.x, (y ?? this.at.y) + 0.012, this.at.z, s.mark * (1 - f.wet), this.time);
      const thick = s.smoke * (1 - f.wet);
      const l = this.last[i];
      const [x, z] = [this.at.x, this.at.z];
      const ground = y ?? this.at.y;
      l.ago += f.dt;
      const far = Math.hypot(x - l.x, z - l.z);
      if (thick < 0.06 || far > 6) {
        Object.assign(l, { x, y: ground, z, ago: 0 });
        return;
      }
      // Along the way since the last one, so it's one cloud at any speed and frame rate.
      const n = Math.min(6, Math.max(Math.floor(far / S.step), l.ago > S.every ? 1 : 0));
      if (!n) return;
      const r = () => Math.random() - 0.5;
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        this.smoke.puff(l.x + (x - l.x) * t + r() * 0.25, l.y + (ground - l.y) * t, l.z + (z - l.z) * t + r() * 0.25, f.vx * 0.3 + r() * 1.3, f.vz * 0.3 + r() * 1.3, thick, this.time - f.dt * (1 - t));
      }
      Object.assign(l, { x, y: ground, z, ago: 0 });
    });
    this.heat = Math.max(0, this.heat - f.dt * 11);
    this.hot.visible = this.heat > 0.02;
    this.hot.scale.setScalar(0.95 * Math.sqrt(this.heat) * (this.calm ? 0.8 : 0.8 + 0.4 * Math.random()));
    this.hot.material.opacity = Math.min(1, this.heat) * (this.calm ? 0.25 : 0.6);
    this.fired += f.dt;
    const { time } = CAR_FX.fire;
    this.pipes.forEach((p) => {
      const k = this.fired < time ? 1 - this.fired / time : 0;
      p.fire.visible = p.core.visible = p.glow.visible = k > 0;
      if (k <= 0) return;
      const z = this.size * 1.3;
      p.fire.scale.set(z, z, z * (0.12 + 0.16 * k));
      p.core.scale.set(z, z, z * (0.06 + 0.09 * k));
      p.glow.scale.setScalar(z * 0.42);
      p.glow.material.opacity = 0.42 * k;
    });
  }

  /** One physics step's scraping: sparks where it touches, and the scratch on a wall. `burst`: it just hit hard. */
  scrape(touches: readonly Scrape[], dt: number, burst: boolean) {
    const S = CAR_FX.sparks;
    const on = [false, false];
    const road = this.wheels[0].ground() ?? this.at.y - 0.3;
    let cars = 0;
    for (const t of touches) if (t.prop === null) cars++;
    for (const t of touches) {
      if (t.prop !== null) {
        this.knock(t, road);
        continue;
      }
      const v = Math.max(Math.hypot(t.vx, t.vz), t.wall ? 0 : t.going * S.rub);
      const side = t.left ? 0 : 1;
      if (t.wall && v > 1.5 && !on[side]) {
        on[side] = true;
        // Smoothed: where it touches jumps between its corners.
        this.height[side] += (t.y - this.height[side]) * (this.lined[side] ? 0.12 : 1);
        this.lined[side] = true;
        this.scratches.touch(side, t.x + t.nx * 0.03, this.height[side], t.z + t.nz * 0.03, ramp(1.5, 7, v), this.time, true);
      }
      if (v < S.from && !burst) continue;
      this.owed += (v * dt * S.perMeter) / cars;
      const n = burst ? Math.ceil(S.burst / cars) : Math.min(S.most, Math.floor(this.owed));
      this.owed = burst ? 0 : Math.max(0, Math.min(this.owed - n, 1));
      if (n > 0) {
        // From the front of what touches to the back of it, about as high as the doors.
        const [lx, lz] = [(t.x - t.sx) * 2, (t.z - t.sz) * 2];
        const y = Math.max(t.sy, road + 0.62);
        this.sparks.spray(n, t.sx + t.nx * 0.04, y, t.sz + t.nz * 0.04, lx, lz, road, t.vx + t.ox, t.vz + t.oz, t.nx, t.nz, burst ? (t.wall ? 1.5 : 2.4) : 1, this.time);
        // The hot spot where it's worst.
        this.hot.position.set(t.sx + lx * 0.35 + t.nx * 0.1, y + 0.1, t.sz + lz * 0.35 + t.nz * 0.1);
        this.heat = Math.max(this.heat, burst ? 1.9 : 0.55 + 0.45 * ramp(S.from, 20, v));
        // Smoke only from a hard hit on a car: a wall would cut it off.
        if (burst && !t.wall) for (let k = 0; k < 3; k++) this.smoke.puff(t.sx + (Math.random() - 0.5) * 0.5, y, t.sz + (Math.random() - 0.5) * 0.5, (t.vx + t.ox) * 0.5 + t.nx, (t.vz + t.oz) * 0.5 + t.nz, 0.26, this.time);
      }
    }
    for (const side of [0, 1])
      if (!on[side]) {
        this.scratches.lift(side);
        this.lined[side] = false;
      }
  }

  /** It drove into a prop: one burst where they meet, out to the sides and up. */
  private knock(t: Scrape, road: number) {
    const P = CAR_FX.props;
    const last = this.knocked.get(t.prop!);
    this.knocked.set(t.prop!, this.time);
    if (this.knocked.size > 40) for (const [k, at] of this.knocked) if (this.time - at > P.again) this.knocked.delete(k);
    if (t.going < P.from || (last !== undefined && this.time - last < P.again)) return;
    const hard = ramp(P.from, P.fast, t.going);
    const y = Math.max(t.sy, road + 0.4);
    this.sparks.fan(Math.round(P.burst[0] + (P.burst[1] - P.burst[0]) * hard), t.sx - t.nx * 0.08, y, t.sz - t.nz * 0.08, -t.nz, t.nx, -t.nx, -t.nz, road, this.going.x, this.going.z, hard, this.time);
  }

  dispose() {
    this.onCar.removeFromParent();
    this.world.removeFromParent();
    for (const m of [this.marks.mesh, this.scratches.mesh, this.smoke.mesh, this.sparks.mesh]) {
      m.material.dispose();
      m.geometry.dispose();
    }
    for (const g of this.shapes) g.dispose();
    this.fire.dispose();
    this.hot.material.dispose();
    for (const p of this.pipes) p.glow.material.dispose();
  }
}
