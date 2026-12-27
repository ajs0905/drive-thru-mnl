/**
 * What a nitro burn looks like (car/nitro.ts): blue flames from the exhaust pipes with a yellow
 * pop at the start, red trails off the tail lamps along the way the car came, and smoke off the
 * back tires when it starts slowly. Everything is made once, with the car, and only moved,
 * scaled and faded after that.
 */
import { AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, Group, Mesh, MeshBasicMaterial, Sprite, SpriteMaterial, Vector3, type Material, type Object3D, type Texture } from 'three';
import type { Vec3 } from '../car/chaseCamera';

const FX = {
  /** The flames' length (m), and how long the pop at the start takes (s). */
  flame: 0.62,
  pop: 0.22,
  /** Once a burn is over, every light of it is gone this soon (s): enough not to blink off, too short to linger. */
  out: 0.08,
  /** Seconds of the way back a trail keeps. */
  span: 0.2,
  /** A burn started under `slow` m/s smokes, less from `from` on, for `time` s, a puff this often (s), each living this long (s). */
  smoke: { from: 15, slow: 24, time: 0.7, every: 0.03, life: 0.95, puffs: 34 },
};

const BLUE = new Color('#2f6fe0');
const YELLOW = new Color('#ff9a3a');

let blot: Texture | null = null;
let streak: Texture | null = null;

/** A soft round spot and a soft-edged line across, made once and shared. */
function textures(): { blot: Texture; streak: Texture } {
  if (!blot || !streak) {
    const round = document.createElement('canvas');
    round.width = round.height = 64;
    const a = round.getContext('2d')!;
    const g = a.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    a.fillStyle = g;
    a.fillRect(0, 0, 64, 64);
    blot = new CanvasTexture(round);
    const line = document.createElement('canvas');
    line.width = 64;
    line.height = 1;
    const b = line.getContext('2d')!;
    const pixels = b.createImageData(64, 1);
    for (let i = 0; i < 64; i++) {
      const t = (i - 31.5) / 32;
      const v = Math.exp(-t * t * 5.5) * (1 - t ** 4) * 255;
      pixels.data.set([v, v, v, 255], i * 4);
    }
    b.putImageData(pixels, 0, 0);
    streak = new CanvasTexture(line);
  }
  return { blot, streak };
}

type Ring = [z: number, radius: number, color: string, level: number];

/** A flame: rings from the pipe (z 0) back to its tip (z -1). */
function flame(rings: Ring[]): BufferGeometry {
  const sides = 8;
  const [position, color, index]: number[][] = [[], [], []];
  const c = new Color();
  for (const [z, r, name, level] of rings) {
    c.set(name).multiplyScalar(level);
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      position.push(Math.cos(a) * r, Math.sin(a) * r, -z);
      color.push(c.r, c.g, c.b);
    }
  }
  for (let j = 0; j + 1 < rings.length; j++)
    for (let i = 0; i < sides; i++) {
      const [a, b] = [j * sides + i, j * sides + ((i + 1) % sides)];
      index.push(a, b, a + sides, b, b + sides, a + sides);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(position), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(color), 3));
  g.setIndex(index);
  return g;
}

const light = (map: Texture | null = null) => new MeshBasicMaterial({ map, vertexColors: true, blending: AdditiveBlending, transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false, fog: false });
const glow = (map: Texture, color: string) => new Sprite(new SpriteMaterial({ map, color, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false, fog: false }));

/** A lamp's trail: a ribbon along the last `FX.span` s of its way, turned to the camera. */
class Trail {
  readonly mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  private static readonly POINTS = 26;
  /** The way back: at most this many frames of it (x, y, z), newest first, and how old each is (s). */
  private static readonly KEPT = 64;
  private readonly way = new Float32Array(Trail.KEPT * 3);
  private readonly age = new Float32Array(Trail.KEPT);
  private count = 0;
  private readonly position: BufferAttribute;
  private readonly color: BufferAttribute;
  private readonly wide: number;
  private readonly hot: number;
  private readonly long: number;

  /** `wide` and `long` in m; `hot`: how white it is at the lamp (0 to 1). */
  constructor(material: MeshBasicMaterial, wide: number, long: number, hot: number) {
    [this.wide, this.long, this.hot] = [wide, long, hot];
    const n = Trail.POINTS;
    const g = new BufferGeometry();
    this.position = new BufferAttribute(new Float32Array(n * 6), 3);
    this.color = new BufferAttribute(new Float32Array(n * 6), 3);
    const uv = new Float32Array(n * 4);
    const index: number[] = [];
    for (let i = 0; i < n; i++) {
      uv.set([0, 0.5, 1, 0.5], i * 4);
      if (i + 1 < n) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    }
    g.setAttribute('position', this.position);
    g.setAttribute('color', this.color);
    g.setAttribute('uv', new BufferAttribute(uv, 2));
    g.setIndex(index);
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
  }

  /** The lamp is at `p` now, `level` bright (0: not drawn), seen from `eye`, the car going `speed` m/s. */
  update(p: Vector3, eye: Vector3, level: number, dt: number, speed: number, time: number) {
    const { way, age } = this;
    // Put somewhere else: from there on.
    if (this.count && Math.hypot(p.x - way[0], p.y - way[1], p.z - way[2]) > 12) this.count = 0;
    way.copyWithin(3, 0, (Trail.KEPT - 1) * 3);
    age.copyWithin(1, 0, Trail.KEPT - 1);
    way[0] = p.x;
    way[1] = p.y;
    way[2] = p.z;
    age[0] = 0;
    this.count = Math.min(Trail.KEPT, this.count + 1);
    for (let i = 1; i < this.count; i++) age[i] += dt;
    while (this.count > 2 && age[this.count - 2] > FX.span) this.count--;
    this.mesh.visible = level > 0.01 && this.count > 1;
    if (!this.mesh.visible) return;
    const n = Trail.POINTS;
    const back = Math.min(FX.span, this.long / Math.max(speed, 6), age[this.count - 1]);
    const [pos, col] = [this.position.array, this.color.array];
    let j = 0;
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1);
      while (j + 2 < this.count && age[j + 1] < f * back) j++;
      const [a, b] = [j * 3, (j + 1) * 3];
      const gap = age[j + 1] - age[j];
      const t = gap > 0 ? Math.min(1, (f * back - age[j]) / gap) : 0;
      const [x, y, z] = [way[a] + (way[b] - way[a]) * t, way[a + 1] + (way[b + 1] - way[a + 1]) * t, way[a + 2] + (way[b + 2] - way[a + 2]) * t];
      // Across the way and across the view.
      let [dx, dy, dz] = [way[b] - way[a], way[b + 1] - way[a + 1], way[b + 2] - way[a + 2]];
      if (dx * dx + dy * dy + dz * dz < 1e-8) [dx, dy, dz] = [0, 0, 1];
      const [ex, ey, ez] = [eye.x - x, eye.y - y, eye.z - z];
      const [sx, sy, sz] = [dy * ez - dz * ey, dz * ex - dx * ez, dx * ey - dy * ex];
      const far = Math.hypot(ex, ey, ez);
      const w = (this.wide * (1 + 0.9 * f) * Math.min(1, far / 5)) / (Math.hypot(sx, sy, sz) || 1);
      const lit = level * (1 - f) ** 1.6 * (0.86 + 0.14 * Math.sin(f * 17 - time * 39)) * Math.min(1, far / 4);
      const white = this.hot * (1 - f) ** 3;
      for (let k = 0; k < 2; k++) {
        const o = i * 6 + k * 3;
        const side = k ? w : -w;
        pos[o] = x + sx * side;
        pos[o + 1] = y + sy * side;
        pos[o + 2] = z + sz * side;
        col[o] = lit;
        col[o + 1] = lit * (0.07 + 0.55 * white);
        col[o + 2] = lit * (0.05 + 0.45 * white);
      }
    }
    this.position.needsUpdate = true;
    this.color.needsUpdate = true;
  }
}

/** The middle of each side's tail lamp, near its outer edge (in the body's frame). */
function lampSpots(body: Object3D): Vector3[] {
  const mesh = body.getObjectByName('taillights') as Mesh | undefined;
  if (!mesh?.geometry) return [];
  body.updateWorldMatrix(true, true);
  const at = mesh.geometry.getAttribute('position');
  const p = new Vector3();
  return [1, -1].flatMap((side) => {
    const sum = new Vector3();
    let [n, far] = [0, 0];
    for (let i = 0; i < at.count; i++) {
      body.worldToLocal(mesh.localToWorld(p.fromBufferAttribute(at, i)));
      if (p.x * side <= 0) continue;
      sum.add(p);
      n++;
      far = Math.max(far, p.x * side);
    }
    if (!n) return [];
    sum.divideScalar(n);
    return [new Vector3(side * (Math.abs(sum.x) * 0.6 + (far - 0.12) * 0.4), sum.y, sum.z - 0.06)];
  });
}

interface Puff {
  sprite: Sprite;
  age: number;
  vx: number;
  vz: number;
}

/** What the car says each frame. */
export interface NitroFrame {
  dt: number;
  /** Burning now; seconds since the last burn started; how much of it shows (0 to 1, car/nitro.ts `NitroView`). */
  burning: boolean;
  since: number;
  show: number;
  /** m/s, and which way the car faces. */
  speed: number;
  forward: Vector3;
  /** The camera, with the ground flat under it (the trails are laid out before the hills lift them). */
  eye: Vector3;
}

export class NitroFx {
  /** On the car's body: the flames and the lamps' glow. In the world: the trails and the smoke. */
  readonly onCar = new Group();
  readonly world = new Group();
  private readonly flames: { outer: Mesh; core: Mesh; pop: Mesh; glow: Sprite }[];
  private readonly lamps: { at: Vector3; wide: Trail; hot: Trail; red: Sprite; white: Sprite }[];
  private readonly puffs: Puff[];
  private readonly shapes: BufferGeometry[];
  private readonly at = new Vector3();
  private time = 0;
  private left = 0;
  private next = 0;
  private wait = 0;
  private readonly body: Object3D;
  private readonly wheels: Object3D[];
  private readonly steady: boolean;

  /** `pipes` in the body's frame; `wheels`: the back ones; `steady`: without the pop and the flicker (Reduce flashing). */
  constructor(body: Object3D, pipes: Vec3[], wheels: Object3D[], steady: boolean) {
    [this.body, this.wheels, this.steady] = [body, wheels, steady];
    const map = textures();
    const outer = flame([[0, 0.05, '#2f7dff', 0.75], [0.22, 0.085, '#2a6cff', 0.6], [0.6, 0.05, '#2456ff', 0.28], [1, 0.004, '#1a2cff', 0]]);
    const core = flame([[0, 0.032, '#dff4ff', 1], [0.25, 0.042, '#9fdcff', 0.8], [0.75, 0.006, '#4aa3ff', 0]]);
    const pop = flame([[0, 0.06, '#fff2b0', 1], [0.25, 0.13, '#ffb52e', 0.85], [0.65, 0.08, '#ff6a1a', 0.4], [1, 0.01, '#ff3a00', 0]]);
    this.shapes = [outer, core, pop];
    const fire = light();
    this.flames = pipes.map((p) => {
      const f = { outer: new Mesh(outer, fire), core: new Mesh(core, fire), pop: new Mesh(pop, fire), glow: glow(map.blot, '#3f8cff') };
      const at = new Group();
      at.position.set(...p);
      f.glow.position.z = -0.12;
      for (const m of [f.outer, f.core, f.pop, f.glow]) {
        m.renderOrder = 4;
        m.visible = false;
        at.add(m);
      }
      this.onCar.add(at);
      return f;
    });
    const trail = light(map.streak);
    this.lamps = lampSpots(body).map((at) => {
      const l = { at, wide: new Trail(trail, 0.27, 3.7, 0), hot: new Trail(trail, 0.12, 1.7, 0.6), red: glow(map.blot, '#ff3a2c'), white: glow(map.blot, '#ffc4b4') };
      for (const s of [l.red, l.white]) {
        s.position.set(at.x, at.y, at.z - 0.05);
        s.renderOrder = 5;
        s.visible = false;
        this.onCar.add(s);
      }
      l.red.scale.set(0.95 * 1.25, 0.95, 1);
      l.white.scale.set(0.42 * 1.25, 0.42, 1);
      this.world.add(l.wide.mesh, l.hot.mesh);
      return l;
    });
    this.puffs = Array.from({ length: FX.smoke.puffs }, () => {
      const sprite = new Sprite(new SpriteMaterial({ map: map.blot, color: 0xe6e2dc, transparent: true, depthWrite: false, opacity: 0 }));
      sprite.visible = false;
      this.world.add(sprite);
      return { sprite, age: 1, vx: 0, vz: 0 };
    });
    body.add(this.onCar);
  }

  update({ dt, burning, since, show, speed, forward, eye }: NitroFrame) {
    this.time += dt;
    const pop = burning && !this.steady ? Math.max(0, 1 - since / FX.pop) : 0;
    this.left = burning ? 1 : Math.max(0, this.left - dt / FX.out);
    const live = burning ? Math.min(1, since / 0.08) : this.left;
    this.flames.forEach((f, i) => {
      const lit = live > 0.02;
      f.outer.visible = f.core.visible = f.glow.visible = lit;
      f.pop.visible = pop > 0;
      if (!lit) return;
      const flick = this.steady ? 1 : 0.86 + 0.14 * Math.sin(this.time * 63 + i * 1.7) + 0.08 * Math.sin(this.time * 159 + i);
      const long = Math.max(0.01, live * flick * FX.flame);
      f.outer.scale.set(0.85, 0.85, long);
      f.core.scale.set(0.8, 0.8, long * 0.62);
      f.pop.scale.set(0.5 + pop * 0.6, 0.5 + pop * 0.6, 0.25 + pop * 0.7);
      f.glow.scale.setScalar(0.34 + pop * 0.5);
      f.glow.material.color.copy(pop > 0 ? YELLOW : BLUE);
      f.glow.material.opacity = 0.55 * live;
    });
    const level = Math.min(1, show * 1.1) * this.left * Math.min(1, speed / 14);
    for (const l of this.lamps) {
      this.body.localToWorld(this.at.copy(l.at));
      l.wide.update(this.at, eye, level * 0.62, dt, speed, this.time);
      l.hot.update(this.at, eye, level * 0.6, dt, speed, this.time);
      l.red.visible = l.white.visible = level > 0.02;
      l.red.material.opacity = l.white.material.opacity = 0.8 * level;
    }
    this.smoke(dt, burning && since < FX.smoke.time && speed < FX.smoke.slow, speed, forward);
  }

  private smoke(dt: number, on: boolean, speed: number, forward: Vector3) {
    const S = FX.smoke;
    this.wait -= dt;
    if (on && this.wait <= 0) {
      this.wait = S.every;
      const less = Math.min(1, (S.slow - speed) / (S.slow - S.from));
      for (const wheel of this.wheels) {
        if (Math.random() > less) continue;
        const q = this.puffs[this.next];
        this.next = (this.next + 1) % this.puffs.length;
        wheel.getWorldPosition(this.at);
        q.age = 0;
        q.vx = forward.x * speed * 0.35 + (Math.random() - 0.5) * 0.9;
        q.vz = forward.z * speed * 0.35 + (Math.random() - 0.5) * 0.9;
        q.sprite.position.set(this.at.x + (Math.random() - 0.5) * 0.2, this.at.y - 0.18, this.at.z + (Math.random() - 0.5) * 0.2);
        q.sprite.visible = true;
      }
    }
    const slow = Math.exp(-2.5 * dt);
    for (const q of this.puffs) {
      if (!q.sprite.visible) continue;
      q.age += dt / S.life;
      if (q.age >= 1) {
        q.sprite.visible = false;
        continue;
      }
      q.vx *= slow;
      q.vz *= slow;
      q.sprite.position.x += q.vx * dt;
      q.sprite.position.y += 0.6 * dt;
      q.sprite.position.z += q.vz * dt;
      q.sprite.scale.setScalar(0.45 + q.age * 1.7);
      q.sprite.material.opacity = 0.75 * (1 - q.age) * Math.min(1, q.age * 8);
    }
  }

  dispose() {
    this.onCar.removeFromParent();
    this.world.removeFromParent();
    const materials = new Set<Material>();
    for (const group of [this.onCar, this.world])
      group.traverse((o) => {
        if (o instanceof Mesh || o instanceof Sprite) materials.add(o.material as Material);
      });
    for (const m of materials) m.dispose();
    for (const g of this.shapes) g.dispose();
    for (const l of this.lamps) for (const t of [l.wide, l.hot]) t.mesh.geometry.dispose();
  }
}
