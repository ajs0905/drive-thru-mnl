/**
 * Water thrown up behind the wheels on a wet road: soft puffs that rise, spread and fall back.
 * One instanced draw for every car: a puff is written once, when it leaves the tire, and the
 * shader does the rest from its birth.
 */
import { InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial } from 'three';
import { HILL_GLSL, HILL_UNIFORMS } from './hillShader';
import { lightQuad } from './lightMaterials';
import { LOOK_UNIFORM, LOOK_VERTEX } from './look';
import { WEATHER } from './weather';

const PUFFS = 640;
/** From this fast (m/s) up to full at `full`; how far apart along the road (m). */
const SPRAY = { from: 6, full: 26, every: 0.85 };

export class RoadSpray {
  readonly mesh: Mesh;
  private readonly place = new InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4);
  private readonly flow = new InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4);
  private readonly clock = { value: 0 };
  private readonly gone = new Map<number, number>();
  private next = 0;

  constructor() {
    const quad = lightQuad();
    const g = new InstancedBufferGeometry();
    g.index = quad.index;
    g.setAttribute('position', quad.getAttribute('position'));
    this.place.array.fill(-100);
    g.setAttribute('place', this.place);
    g.setAttribute('flow', this.flow);
    g.instanceCount = PUFFS;
    const material = new ShaderMaterial({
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
  float age = (clock - place.w) / 0.75;
  vAt = position.xz;
  vSeed = fract(place.x * 3.7 + place.z * 1.9);
  if (age < 0.0 || age > 1.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
  float t = age * 0.75;
  vec3 p = place.xyz + flow.xyz * (1.0 - exp(-t * 3.0)) / 3.0 - vec3(0.0, 1.6 * t * t, 0.0);
  p.y += hillAt(p.xz);
  float s = mix(0.16, 0.95, sqrt(age)) * (0.6 + 0.4 * flow.w);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  mv.xy += position.xz * vec2(1.15, 0.8) * s;
  vA = flow.w * (1.0 - age) * (1.0 - age) * smoothstep(0.0, 0.08, age) * smoothstep(0.8, 2.5, -mv.z);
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
  // Droplets, not smoke: broken up inside a soft edge.
  float bits = 0.55 + 0.75 * lookNoise(vAt * 5.0 + vSeed * 40.0);
  vec3 c = mix(lookSky(vec3(0.0, 0.2, 0.98)), lookSky(vec3(0.98, 0.2, 0.0)), 0.5) * 0.85 + 0.1;
  gl_FragColor = vec4(c, vA * (1.0 - d) * (1.0 - d * 0.5) * bits);
}`,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: 2,
    });
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
  }

  /** A car's rear wheels this frame, on a wet road: `key` tells cars apart, `x`, `z` its middle, `fx`, `fz` the way it points, `v` its speed (m/s). */
  car(key: number, x: number, ground: number | null, z: number, fx: number, fz: number, half: number, v: number, dt: number) {
    if (this.gone.size > 300) this.gone.clear();
    const k = Math.min(1, (v - SPRAY.from) / (SPRAY.full - SPRAY.from)) * WEATHER.wet;
    if (k <= 0 || ground === null || WEATHER.roof > 0.5) return;
    let left = (this.gone.get(key) ?? 0) + v * Math.min(dt, 0.1);
    while (left > SPRAY.every) {
      left -= SPRAY.every;
      for (const side of [0.72, -0.72]) this.puff(x - fx * (half * 0.62 + left) + fz * side, ground + 0.12, z - fz * (half * 0.62 + left) - fx * side, fx, fz, v, k);
    }
    this.gone.set(key, left);
  }

  private puff(x: number, y: number, z: number, fx: number, fz: number, v: number, k: number) {
    const i = this.next;
    this.next = (this.next + 1) % PUFFS;
    const r = () => Math.random() - 0.5;
    this.place.setXYZW(i, x + r() * 0.15, y, z + r() * 0.15, this.clock.value);
    // Dragged along behind the car, thrown up and out.
    this.flow.setXYZW(i, fx * v * 0.42 + r() * 1.8, 1.9 + 1.7 * Math.random() * k, fz * v * 0.42 + r() * 1.8, 0.55 * k + 0.25 * Math.random() * k);
    this.place.needsUpdate = this.flow.needsUpdate = true;
  }

  update(dt: number) {
    this.clock.value += Math.min(dt, 0.1);
    this.mesh.visible = WEATHER.wet > 0.05;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as ShaderMaterial).dispose();
  }
}
