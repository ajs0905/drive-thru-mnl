/** C5 by SM Aura (geometry/c5Works.ts): one mesh per material, the grass, the signs and the lane's lights. Loaded with its own chunk. */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { Box3, BufferAttribute, BufferGeometry, CanvasTexture, Color, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, Quaternion, SRGBColorSpace, Vector3, type Material, type Texture } from 'three';
import type { MapData } from '../map/types';
import { c5Works, type Works, type WorksSign } from '../geometry/c5Works';
import type { P3 } from '../geometry/civil';
import type { Mat } from '../geometry/civilTiles';
import { hill, HILLS } from '../geometry/hills';
import { civilMaterials, type WorksDetail } from './civilMaterials';
import { laid, LAID_DEPTH } from './hillShader';
import { GROUND_TURN, groundTurn, lampsOn, lightQuad, poolMaterial, ROAD_LIGHT_Y } from './lightMaterials';
import { LOOK_UNIFORM } from './look';

const FONT = '"Overpass Variable", "Overpass", sans-serif';
/** The two signs, painted by code. */
function signPicture(key: WorksSign['key']): HTMLCanvasElement {
  const [w, h] = { arrow: [420, 220], guide: [640, 230] }[key];
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = c.getContext('2d')!;
  const box = (x: number, y: number, a: number, b: number, r: number, col: string) => { g.fillStyle = col; g.beginPath(); g.roundRect(x, y, a, b, r); g.fill(); };
  const say = (t: string, x: number, y: number, s: number, col: string) => { g.fillStyle = col; g.font = `800 ${s}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(t, x, y); };
  if (key === 'arrow') {
    box(0, 0, 420, 220, 12, '#15181b');
    const dot = (i: number, j: number, r: number, col: string) => { g.fillStyle = col; g.beginPath(); g.arc(30 + i * 36, 30 + j * 27, r, 0, 7); g.fill(); };
    for (let i = 0; i < 11; i++) for (let j = 0; j < 7; j++) dot(i, j, 6, '#2c2f31');
    for (const [i, j] of [[8, 3], [7, 3], [6, 3], [5, 3], [4, 3], [3, 3], [2, 3], [1, 3], [8, 1.9], [7, 0.9], [8, 4.1], [7, 5.1], [9, 3]]) { dot(i, j, 13, '#ffb52e'); dot(i, j, 7, '#ffe6a8'); }
  } else {
    box(0, 0, 640, 230, 18, '#f2f4f2'); box(7, 7, 626, 216, 13, '#1c6b4a');
    say('Kalayaan', 214, 76, 66, '#f5f7f5'); say('Pasig', 214, 160, 66, '#f5f7f5');
    g.fillStyle = '#f5f7f5'; g.fillRect(505, 74, 20, 112); g.beginPath(); g.moveTo(515, 30); g.lineTo(560, 92); g.lineTo(470, 92); g.fill();
  }
  return c;
}

const three = ([x, y, z]: P3): P3 => [x, z, -y];
function quads(list: P3[][], uv = false): BufferGeometry {
  const g = new BufferGeometry();
  const p: number[] = [];
  const t: number[] = [];
  for (const [a, b, c, d] of list) { for (const q of [a, b, c, a, c, d]) p.push(...three(q)); t.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1); }
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  if (uv) g.setAttribute('uv', new BufferAttribute(new Float32Array(t), 2));
  g.computeVertexNormals();
  return g;
}

/** One small clump of grass, drawn many times. */
function tufts(list: Works['tufts']): InstancedMesh {
  const blade: number[] = [];
  const tone: number[] = [];
  for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.283 + i; const [dx, dz, h] = [Math.cos(a), Math.sin(a), 0.34 + (i % 3) * 0.12]; const w = 0.035; blade.push(-dz * w, 0, dx * w, dz * w, 0, -dx * w, dx * 0.2, h, dz * 0.2); for (const c of ['#4c6829', '#4c6829', '#9bb053']) tone.push(...new Color(c).toArray()); }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(blade), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(tone), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(blade.map((_, i) => (i % 3 === 1 ? 1 : 0))), 3));
  // Lit like the ground it grows on, whichever side of a blade shows.
  const m = new MeshLambertMaterial({ vertexColors: true, side: 2 });
  m.onBeforeCompile = (e) => { e.uniforms.look = LOOK_UNIFORM; e.fragmentShader = e.fragmentShader.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;'); };
  const grass = new InstancedMesh(g, m, list.length);
  const [up, q, m4, dry] = [new Vector3(0, 1, 0), new Quaternion(), new Matrix4(), new Color('#ffe9a8')];
  list.forEach((t, i) => { q.setFromUnitVectors(up, new Vector3(...three(t.n))); m4.compose(new Vector3(...three(t.p)), q, new Vector3(t.s, t.s, t.s)); grass.setMatrixAt(i, m4); grass.setColorAt(i, new Color('#ffffff').lerp(dry, t.dry)); });
  grass.receiveShadow = true;
  return grass;
}

/** Triangles are grouped by square of this size (m), so what's off screen isn't drawn; fine things only show within `near` m. */
const CELL = { full: 320, half: 320, plain: 640 };
const NEAR = 420;

/** Its shapes are all small enough to follow the ground (geometry/hills.ts) from corner to corner. */
function overHills(g: BufferGeometry) {
  if (!HILLS.on) return;
  const [p, n] = [g.getAttribute('position').array, g.getAttribute('normal').array];
  for (let i = 0; i < p.length; i += 3) {
    const at = hill(p[i], -p[i + 2]);
    p[i + 1] += at.h;
    const [x, y, z] = [n[i] - at.east * n[i + 1], n[i + 1], n[i + 2] + at.north * n[i + 1]];
    const l = 1 / (Math.hypot(x, y, z) || 1);
    [n[i], n[i + 1], n[i + 2]] = [x * l, y * l, z * l];
  }
}

function build(map: MapData, anisotropy: number, detail: WorksDetail) {
  const group = new Group();
  const near = new Group();
  const pools = new Group();
  const ground: Mesh[] = [];
  const middle = new Vector3();
  group.add(near, pools);
  const made = c5Works(map, detail === 'plain');
  if (!made) return { group, near, pools, ground, middle, reach: 0 };
  const materials = civilMaterials(anisotropy, detail);
  const bounds = new Box3();
  const size = CELL[detail];
  for (const [name, b] of made.civil.bufs) {
    const cells = new Map<string, number[]>();
    for (let i = 0; i < b.p.length; i += 9) { const k = `${Math.floor(b.p[i] / size)},${Math.floor(b.p[i + 2] / size)}`; const list = cells.get(k); if (list) list.push(i / 9); else cells.set(k, [i / 9]); }
    for (const list of cells.values()) {
      const take = (from: number[], n: number) => { const out = new Float32Array(list.length * 3 * n); list.forEach((t, i) => { for (let e = 0; e < 3 * n; e++) out[i * 3 * n + e] = from[t * 3 * n + e]; }); return new BufferAttribute(out, n); };
      const g = new BufferGeometry();
      g.setAttribute('position', take(b.p, 3));
      g.setAttribute('normal', take(b.n, 3));
      overHills(g);
      g.setAttribute('uv', take(b.uv, 2));
      g.setAttribute('color', take(b.c, 3));
      if (name === 'grass' && detail === 'full') g.setAttribute('soil', take(b.soil, 1));
      g.computeBoundingBox();
      bounds.union(g.boundingBox!);
      const m = new Mesh(g, laid(materials[name as Mat]));
      m.customDepthMaterial = LAID_DEPTH;
      m.castShadow = detail !== 'plain' && ['cast', 'plaster', 'wall', ...(detail === 'full' ? ['paint'] : [])].includes(name);
      m.receiveShadow = true;
      m.name = name;
      ground.push(m);
      ((name === 'paint' || name === 'line') && detail !== 'plain' ? near : group).add(m);
    }
  }
  for (const key of ['arrow', 'guide'] as const) {
    const list = made.signs.filter((s) => s.key === key).map((s) => s.at);
    if (!list.length) continue;
    const t = new CanvasTexture(signPicture(key));
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = anisotropy;
    group.add(new Mesh(quads(list, true), key === 'arrow' ? new MeshBasicMaterial({ map: t }) : new MeshLambertMaterial({ map: t, alphaTest: 0.5 })));
    // Bare metal from behind.
    if (key === 'guide') group.add(new Mesh(quads(list.map(([a, b, c, d]) => [b, a, d, c])), new MeshLambertMaterial({ color: '#9aa1a5' })));
  }
  if (made.glows.length) {
    group.add(new Mesh(quads(made.glows), new MeshBasicMaterial({ color: '#fff0cf', side: 2 })));
    // The covered lane's lights on its road, at night.
    const pool = new InstancedMesh(lightQuad(4), poolMaterial(), made.glows.length);
    pool.renderOrder = GROUND_TURN.light;
    pool.frustumCulled = false;
    made.glows.forEach(([a, , c], i) => pool.setMatrixAt(i, new Matrix4().compose(new Vector3((a[0] + c[0]) / 2, a[2] + 1.24 - LANE_DEEP + ROAD_LIGHT_Y, -(a[1] + c[1]) / 2), new Quaternion(), new Vector3(11, 1, 11))));
    pools.add(pool);
  }
  if (made.tufts.length) near.add(tufts(detail === 'full' ? made.tufts : made.tufts.filter((_, i) => i % 2 === 0)));
  bounds.getCenter(middle);
  return { group, near, pools, ground, middle, reach: bounds.getSize(new Vector3()).length() / 2 };
}
/** Rails, grass and the lane's lights only from close by. */
function show(b: ReturnType<typeof build>, camera: Vector3) {
  const far = camera.distanceTo(b.middle) - b.reach;
  b.near.visible = far < NEAR;
  b.pools.visible = far < NEAR && lampsOn();
  const turn = groundTurn();
  for (const m of b.ground) m.renderOrder = turn;
}

/** The lane under the roof lies this far below the street over it, less the road's own height over its level (m). */
const LANE_DEEP = 7.5 + 0.2;

export default function C5Works({ map, detail }: { map: MapData; detail: WorksDetail }) {
  const gl = useThree((s) => s.gl);
  const built = useMemo(() => build(map, Math.min({ full: 8, half: 4, plain: 2 }[detail], gl.capabilities.getMaxAnisotropy()), detail), [map, gl, detail]);
  useEffect(() => () => built.group.traverse((o) => { const m = o as Mesh; m.geometry?.dispose(); const q = m.material as (Material & { map?: Texture | null; normalMap?: Texture | null }) | undefined; q?.map?.dispose(); q?.normalMap?.dispose(); q?.dispose(); }), [built]);
  useFrame(({ camera }) => show(built, camera.position));
  return <primitive object={built.group} />;
}
