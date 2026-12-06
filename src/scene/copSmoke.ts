/**
 * Smoke from a damaged cop car (Kamote Mode, K5, kamote/takedowns.ts `smokeStage`): soft
 * sprites rising off the hood and spreading as they fade. Light and grey once a cop has
 * lost half its HP, thick and dark under a quarter, thickest once it's disabled, with a
 * burst of them at that moment. One per cop car, a small fixed pool of sprites.
 */
import { CanvasTexture, Color, Group, Sprite, SpriteMaterial, type Texture } from 'three';

const PUFFS = 14;
/** Seconds a puff lives; seconds between new ones and their color by stage (1 light, 2 heavy, 3 disabled); how many at once in a burst. */
const LIFE = 1.8;
const EVERY = [Infinity, 0.32, 0.14, 0.1];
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

interface Puff {
  sprite: Sprite;
  age: number;
  /** Drift (m/s, x and z) and how big it grows. */
  vx: number;
  vz: number;
  grow: number;
  dark: boolean;
}

export class CopSmoke {
  /** Placed in the world (three.js space): puffs are put where the hood is when they start. */
  readonly group = new Group();
  private readonly puffs: Puff[] = [];
  private next = 0;
  private wait = 0;

  constructor() {
    const map = smokeTexture();
    for (let i = 0; i < PUFFS; i++) {
      const sprite = new Sprite(new SpriteMaterial({ map, color: 0x808080, transparent: true, depthWrite: false, opacity: 0 }));
      sprite.visible = false;
      this.puffs.push({ sprite, age: LIFE, vx: 0, vz: 0, grow: 1, dark: false });
      this.group.add(sprite);
    }
  }

  private emit(x: number, y: number, z: number, stage: number) {
    const p = this.puffs[this.next];
    this.next = (this.next + 1) % PUFFS;
    const a = Math.random() * Math.PI * 2;
    Object.assign(p, { age: 0, vx: Math.cos(a) * 0.4, vz: Math.sin(a) * 0.4, grow: stage >= 2 ? 3.2 : 2.2, dark: stage >= 2 });
    p.sprite.position.set(x, y, z);
    p.sprite.material.color.copy(COLORS[stage]);
    p.sprite.visible = true;
  }

  /** A burst of thick smoke at (three.js space) a car's hood. */
  burst(x: number, y: number, z: number) {
    for (let i = 0; i < BURST; i++) this.emit(x, y, z, 3);
  }

  /** One frame: new puffs at the hood (`x`, `y`, `z`) by `stage` (0 none, 1 light, 2 heavy, 3 disabled), the old ones rising and fading. */
  update(dt: number, x: number, y: number, z: number, stage: number) {
    this.wait -= dt;
    if (stage > 0 && this.wait <= 0) {
      this.wait = EVERY[stage];
      this.emit(x, y, z, stage);
    }
    for (const p of this.puffs) {
      if (p.age >= LIFE) continue;
      p.age += dt;
      const k = Math.min(1, p.age / LIFE);
      if (k >= 1) {
        p.sprite.visible = false;
        continue;
      }
      p.sprite.position.x += p.vx * dt;
      p.sprite.position.z += p.vz * dt;
      p.sprite.position.y += (p.dark ? 1.4 : 1) * dt;
      p.sprite.scale.setScalar(0.8 + k * p.grow);
      p.sprite.material.opacity = (p.dark ? 0.7 : 0.45) * (1 - k);
    }
  }

  dispose() {
    for (const p of this.puffs) p.sprite.material.dispose();
  }
}
