/**
 * Smoke from a damaged cop car (Kamote Mode, K5, kamote/takedowns.ts `smokeStage`): soft
 * sprites rising off the hood and spreading as they fade. Light and grey once a cop has
 * lost half its HP, thick and dark under a quarter, thickest once it's disabled, with a
 * burst of them at that moment, thinning out after a while (`WRECK_SMOKE`). One per cop car, a small fixed pool of puffs, drawn in one
 * go with one material for all the cops: as a sprite each, a few wrecks in view were a
 * quarter of everything the frame drew.
 */
import { CanvasTexture, Color, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Sphere, Sprite, SpriteMaterial, Vector2, type Texture } from 'three';

const PUFFS = 14;
/** Seconds a puff lives; seconds between new ones and their color by stage (1 light, 2 heavy, 3 disabled); how many at once in a burst. */
const LIFE = 1.8;
const EVERY = [Infinity, 0.32, 0.14, 0.1];
/** A wreck smokes thickly for this long (s), then thins out to wisps: a pile of them round the player hid the view and was the heaviest thing on the screen. */
export const WRECK_SMOKE = { thick: 10, wisps: 0.6 };
/** Nearer the camera than this (m) a puff fades, gone at the first: it went black in the thick of it. */
const NEAR = [1.8, 6.5];
const COLORS = [0x000000, 0x9a9a9a, 0x4a4a4a, 0x2e2e2e].map((c) => new Color(c));
const BURST = 8;

let shared: Texture | null = null;

/** A soft round blot, made once and shared (never disposed: every cop's smoke uses it). */
function smokeTexture(): Texture {
  if (shared) return shared;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  shared = new CanvasTexture(canvas);
  return shared;
}

let puffs: SpriteMaterial | null = null;

/** The material of every puff there is (shared like the blot): a sprite's, its place (from its car's hood), size and color from the puff (`puffAt`, `puffColor`). */
function puffMaterial(): SpriteMaterial {
  if (puffs) return puffs;
  puffs = new SpriteMaterial({ map: smokeTexture(), transparent: true, depthWrite: false });
  puffs.onBeforeCompile = (shader) => {
    const put = (code: string, from: string, to: string) => {
      if (!code.includes(from)) throw new Error(`the sprite shader has no "${from}"`);
      return code.replace(from, to);
    };
    shader.vertexShader = put(put(put(put(shader.vertexShader, 'void main() {', 'attribute vec4 puffAt;\nattribute vec4 puffColor;\nvarying vec4 vPuff;\nvoid main() {\nvPuff = puffColor;'), 'vec4 mvPosition = modelMatrix[ 3 ];', 'vec4 mvPosition = modelMatrix * vec4( puffAt.xyz, 1.0 );'), 'vec2( length( modelMatrix[ 0 ].xyz ), length( modelMatrix[ 1 ].xyz ) )', 'vec2( puffAt.w )'), '#include <fog_vertex>', `#include <fog_vertex>\nvPuff.a *= smoothstep( ${NEAR[0].toFixed(1)}, ${NEAR[1].toFixed(1)}, - mvPosition.z );\nif ( vPuff.a < 0.004 ) gl_Position = vec4( 0.0, 0.0, 2.0, 1.0 );`);
    shader.fragmentShader = put(put(shader.fragmentShader, 'void main() {', 'varying vec4 vPuff;\nvoid main() {'), 'vec4( diffuse, opacity )', 'vPuff');
  };
  puffs.customProgramCacheKey = () => 'cop-smoke';
  return puffs;
}

interface Puff {
  age: number;
  x: number;
  y: number;
  z: number;
  color: Color;
  /** Drift (m/s, x and z) and how big it grows. */
  vx: number;
  vz: number;
  grow: number;
  dark: boolean;
}

export class CopSmoke {
  /** Placed in the world (three.js space): puffs are put where the hood is when they start. */
  readonly group = new Group();
  private readonly puffs: Puff[] = Array.from({ length: PUFFS }, () => ({ age: LIFE, x: 0, y: 0, z: 0, color: COLORS[1], vx: 0, vz: 0, grow: 1, dark: false }));
  private readonly mesh: Mesh<InstancedBufferGeometry, SpriteMaterial>;
  private readonly at = new InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4).setUsage(DynamicDrawUsage);
  private readonly look = new InstancedBufferAttribute(new Float32Array(PUFFS * 4), 4).setUsage(DynamicDrawUsage);
  private readonly bounds = new Sphere();
  private next = 0;
  private wait = 0;
  /** How long it has been a wreck (s). */
  private wrecked = 0;

  constructor() {
    const g = new InstancedBufferGeometry();
    const quad = new Sprite().geometry;
    g.setIndex(quad.index!.clone());
    for (const name of ['position', 'uv']) g.setAttribute(name, quad.getAttribute(name).clone());
    g.setAttribute('puffAt', this.at);
    g.setAttribute('puffColor', this.look);
    g.boundingSphere = this.bounds;
    g.instanceCount = 0;
    // (`center`: what three.js asks anything drawn with a sprite's material for.)
    this.mesh = Object.assign(new Mesh(g, puffMaterial()), { center: new Vector2(0.5, 0.5) });
    this.mesh.visible = false;
    this.group.add(this.mesh);
  }

  private emit(x: number, y: number, z: number, stage: number) {
    const p = this.puffs[this.next];
    this.next = (this.next + 1) % PUFFS;
    const a = Math.random() * Math.PI * 2;
    Object.assign(p, { age: 0, x, y, z, color: COLORS[stage], vx: Math.cos(a) * 0.4, vz: Math.sin(a) * 0.4, grow: stage >= 2 ? 3.2 : 2.2, dark: stage >= 2 });
  }

  /** A burst of thick smoke at (three.js space) a car's hood. */
  burst(x: number, y: number, z: number) {
    for (let i = 0; i < BURST; i++) this.emit(x, y, z, 3);
  }

  /** One frame: new puffs at the hood (`x`, `y`, `z`) by `stage` (0 none, 1 light, 2 heavy, 3 disabled), the old ones rising and fading. */
  update(dt: number, x: number, y: number, z: number, stage: number) {
    this.wait -= dt;
    this.wrecked = stage === 3 ? this.wrecked + dt : 0;
    if (stage > 0 && this.wait <= 0) {
      const thin = this.wrecked > WRECK_SMOKE.thick;
      this.wait = thin ? WRECK_SMOKE.wisps : EVERY[stage];
      this.emit(x, y, z, thin ? 1 : stage);
    }
    let n = 0;
    let far = 0;
    for (const p of this.puffs) {
      if (p.age >= LIFE) continue;
      p.age += dt;
      const k = Math.min(1, p.age / LIFE);
      if (k >= 1) continue;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.y += (p.dark ? 1.4 : 1) * dt;
      const size = 0.8 + k * p.grow;
      this.at.setXYZW(n, p.x - x, p.y - y, p.z - z, size);
      this.look.setXYZW(n, p.color.r, p.color.g, p.color.b, (p.dark ? 0.7 : 0.45) * (1 - k));
      far = Math.max(far, Math.hypot(p.x - x, p.y - y, p.z - z) + size);
      n++;
    }
    this.mesh.visible = n > 0;
    this.mesh.geometry.instanceCount = n;
    if (n === 0) return;
    this.mesh.position.set(x, y, z);
    this.bounds.radius = far;
    this.at.needsUpdate = this.look.needsUpdate = true;
  }

  dispose() {
    this.mesh.geometry.dispose();
  }
}
