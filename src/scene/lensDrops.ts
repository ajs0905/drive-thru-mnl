/**
 * Raindrops on the screen: beads that sit for a while and dry off, and bigger ones that run
 * down leaving a wet trail. Each shows the street upside down and small, as a real drop does,
 * out of the frame just drawn (streetMirror.ts). Driving fast, the wind pushes them outward.
 * Fewer in the middle, where the road is. Only the drops' own pixels are drawn.
 */
import { InstancedBufferAttribute, InstancedBufferGeometry, Mesh, OrthographicCamera, Scene, ShaderMaterial, type WebGLRenderer } from 'three';
import { lightQuad } from './lightMaterials';
import { LOOK_UNIFORM, LOOK_VERTEX } from './look';
import { MIRROR } from './streetMirror';
import { rainHere, WEATHER } from './weather';

const BEADS = 165;
const RUNNERS = 30;

const MOVE = /* glsl */ `
attribute vec4 seed;
uniform float aspect;
uniform float wind;
uniform float clock;
varying vec2 vAt;
varying vec2 vMid;
varying float vShow;
varying float vSize;
// Where a drop lands: anywhere, but seldom in the middle.
vec2 landing(float n) {
  vec2 h = vec2(lookHash(vec2(n, seed.x * 91.7)), lookHash(vec2(seed.y * 57.3, n))) * 2.0 - 1.0;
  float out_ = length(h * vec2(1.0, 0.85));
  return h * (1.0 + 0.55 * (1.0 - smoothstep(0.1, 0.65, out_))) + normalize(h + 1e-4) * 0.3 * (1.0 - smoothstep(0.0, 0.5, out_));
}
`;

const DROP = /* glsl */ `
uniform sampler2D street;
uniform float aspect;
varying vec2 vAt;
varying vec2 vMid;
varying float vShow;
varying float vSize;
void main() {
  // Not quite round, each a little different.
  float turn = atan(vAt.y, vAt.x);
  float r = length(vAt) * (1.0 + 0.09 * sin(turn * 2.0 + vMid.x * 40.0) + 0.05 * sin(turn * 3.0 + vMid.y * 60.0));
  float a = 1.0 - smoothstep(0.78, 0.95, r);
  if (a <= 0.0) discard;
  // The whole street in it, upside down and small.
  float bend = r * r;
  vec2 uv = vMid * 0.5 + 0.5 - vAt * vec2(1.0 / aspect, 1.0) * (0.1 + 0.26 * bend);
  vec3 c = textureLod(street, clamp(uv, 0.01, 0.99), 2.0).rgb;
  // Dark along its upper rim, light gathered at the bottom, and a glint.
  c *= 1.0 - 0.5 * smoothstep(0.45, 0.95, r) * smoothstep(-0.3, 0.9, vAt.y);
  c += (0.1 + 0.25 * c) * smoothstep(0.35, 0.85, r) * smoothstep(0.1, -0.9, vAt.y);
  float glint = 1.0 - smoothstep(0.05, 0.22, length(vAt - vec2(-0.32, 0.38)));
  c += glint * mix(0.35, 0.16, lookNight);
  gl_FragColor = vec4(c, a * vShow * smoothstep(0.004, 0.012, vSize));
}`;

function layer(count: number, vertex: string, fragment: string, own: Record<string, { value: number }>) {
  const quad = lightQuad();
  const g = new InstancedBufferGeometry();
  g.index = quad.index;
  g.setAttribute('position', quad.getAttribute('position'));
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
  g.setAttribute('seed', new InstancedBufferAttribute(seed, 4));
  const m = new Mesh(
    g,
    new ShaderMaterial({
      uniforms: { look: LOOK_UNIFORM, street: MIRROR.street, ...own },
      vertexShader: `#include <common>\n${LOOK_VERTEX}\n${MOVE}\nvoid main() {\n${vertex}\n}`,
      fragmentShader: `#include <common>\n${LOOK_VERTEX}\n${fragment}`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      side: 2,
    }),
  );
  m.frustumCulled = false;
  return m;
}

/** A runner's way down: it sits, lets go, stops, goes on. */
const RUN = `
  float beat = clock * (0.16 + 0.1 * seed.w) + seed.z * 11.0;
  float n = floor(beat), t = fract(beat);
  vec2 from = landing(n);
  float go = max(0.0, t - 0.22) / 0.78;
  float gone = go * go * (1.5 + seed.w) + 0.05 * sin(go * 19.0) * go;
  vec2 down = normalize(mix(vec2(0.0, -1.0), normalize(from + 1e-4), wind * 0.9));
  float size = 0.024 + 0.021 * seed.w;`;

export class LensDrops {
  private readonly scene = new Scene();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly own = { aspect: { value: 1.78 }, wind: { value: 0 }, clock: { value: 0 } };
  private readonly layers: Mesh[];
  private shown = 0;

  constructor() {
    const trails = layer(
      RUNNERS,
      `${RUN}
  // From where it let go down to where it is now.
  float along = position.z * 0.5 + 0.5;
  vec2 mid = from + down * gone * along;
  vAt = vec2(position.x, along);
  vMid = mid;
  vSize = gone;
  vShow = smoothstep(0.0, 0.08, go) * (1.0 - smoothstep(0.8, 1.0, t));
  vec2 bow = vec2(-down.y, down.x) * position.x * size * 0.55 * vec2(1.0 / aspect, 1.0);
  gl_Position = vec4(mid + bow, 0.0, 1.0);`,
      `
uniform sampler2D street;
uniform float aspect;
varying vec2 vAt;
varying vec2 vMid;
varying float vShow;
varying float vSize;
void main() {
  // A film of water that breaks up into small beads behind the drop.
  float y = vAt.y * vSize * 26.0;
  float h = lookHash(vec2(floor(y), 3.0));
  float bead = 1.0 - smoothstep(0.25, 0.42, length(vec2(vAt.x * 0.8 + (h - 0.5) * 0.7, fract(y) - 0.5)));
  float film = (1.0 - smoothstep(0.35, 0.75, abs(vAt.x))) * smoothstep(0.55, 1.0, vAt.y);
  float a = max(bead * step(0.35, h) * smoothstep(0.0, 0.5, vAt.y), film * 0.55) * vShow;
  if (a < 0.02) discard;
  vec2 uv = vMid * 0.5 + 0.5 + vec2(-vAt.x * 0.05 / aspect, 0.045);
  vec3 c = textureLod(street, clamp(uv, 0.01, 0.99), 2.0).rgb;
  gl_FragColor = vec4(c * 1.06 + 0.02, a * 0.8);
}`,
      this.own,
    );
    const beads = layer(
      BEADS,
      `
  float beat = clock * (0.12 + 0.14 * seed.w) + seed.z * 11.0;
  float n = floor(beat), t = fract(beat);
  vec2 mid = landing(n);
  float size = 0.006 + 0.03 * pow(lookHash(vec2(n, seed.z * 33.0)), 2.5);
  // It lands with a little bounce, sits, and dries off or is blown away.
  size *= smoothstep(0.0, 0.012, t) * (1.0 + 0.35 * exp(-t * 90.0));
  mid += normalize(mid + 1e-4) * wind * t * t * 0.5;
  vAt = vec2(position.x, position.z);
  vMid = mid;
  vSize = size;
  vShow = 1.0 - smoothstep(0.72, 1.0, t);
  gl_Position = vec4(mid + position.xz * size * vec2(1.0 / aspect, 1.0), 0.0, 1.0);`,
      DROP,
      this.own,
    );
    const runners = layer(
      RUNNERS,
      `${RUN}
  vec2 mid = from + down * gone;
  size *= smoothstep(0.0, 0.015, t) * (1.0 + 0.3 * exp(-t * 80.0));
  // Longer the faster it runs, along the way it goes.
  float quick = min(1.0, go * 1.6);
  vec2 across = vec2(-down.y, down.x);
  vAt = position.xz;
  vMid = mid;
  vSize = size;
  vShow = 1.0 - smoothstep(0.9, 1.0, t);
  vec2 off = across * position.x * (1.0 - 0.22 * quick) - down * position.z * (1.0 + 0.45 * quick);
  gl_Position = vec4(mid + off * size * vec2(1.0 / aspect, 1.0), 0.0, 1.0);`,
      DROP,
      this.own,
    );
    this.layers = [trails, beads, runners];
    this.scene.add(...this.layers);
  }

  /** Over the finished frame. `speed`: the camera's (m/s). */
  draw(gl: WebGLRenderer, width: number, height: number, speed: number, dt: number) {
    // They dry off a while after the rain, and are gone at once inside a parking building.
    const to = rainHere(WEATHER) * (1 - WEATHER.roof);
    this.shown += (to - this.shown) * Math.min(1, dt * (to > this.shown ? 0.5 : 0.35));
    this.own.clock.value += Math.min(dt, 0.1);
    this.own.wind.value += (Math.min(1, speed / 38) - this.own.wind.value) * Math.min(1, dt * 1.5);
    this.shown = Math.min(this.shown, 1 - WEATHER.inside);
    if (this.shown < 0.02) return;
    this.own.aspect.value = width / Math.max(1, height);
    const share = Math.min(1, this.shown);
    this.layers.forEach((m, i) => ((m.geometry as InstancedBufferGeometry).instanceCount = Math.round((i === 1 ? BEADS : RUNNERS) * share)));
    const autoClear = gl.autoClear;
    gl.autoClear = false;
    gl.render(this.scene, this.camera);
    gl.autoClear = autoClear;
  }

  dispose() {
    for (const m of this.layers) {
      m.geometry.dispose();
      (m.material as ShaderMaterial).dispose();
    }
  }
}
