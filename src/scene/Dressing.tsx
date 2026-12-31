/**
 * Street and lot dressing (MapData.dressing: construction yards, park and sidewalk
 * furniture, the parking yard's stalls, street and traffic lights, road signs) from
 * public/models/props.glb, one model per kind (tools/props-to-glb.ts), and the road signs
 * from models built in code, one per face (signModels.ts).
 *
 * One instanced mesh per kind for the whole map, so the dressing costs one draw call per
 * kind in view, at most 30 with every sign face (a first version with a mesh per kind per grid cell added 20 to
 * 50). Each mesh holds only the pieces within reach of where the camera looks, refilled
 * when that point moves `DRESS.step` m: landmarks (cranes, containers, mounds, the
 * pavilion) out to `far`, street and traffic lights out to `mid`, the rest out to `near`,
 * which is 0 on Low (street clutter left out). Container bodies are painted per instance; everything else keeps its baked colors.
 */
import { useFrame, useLoader, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { Color, Group, InstancedMesh, Matrix4, MeshLambertMaterial, Quaternion, Vector3, type BufferGeometry, type Material, type Mesh, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { standing } from '../car/spawn';
import { ARMS, CODE_MODELS, DRESSING, DRESSING_TINTS } from '../geometry/dressing';
import { hillAt } from '../geometry/hills';
import { pieceInFace } from './inFace';
import type { Dressing as Piece } from '../map/types';
import { showInstances } from './instances';
import type { ParkedPoses } from './parkedPoses';
import { separatorModel } from './separatorModel';
import { signModels } from './signModels';

/** How far the focus moves before the meshes are refilled (m), and how high pieces stand (m): on the sidewalks and the parking yard's asphalt. */
const DRESS = { step: 20, base: 0.1 };

/** One kind: its mesh, and every piece of it as a position, a world matrix and a color, plus where it is in the knockable or breakaway list (-1 if not). */
interface Kind {
  mesh: InstancedMesh;
  /** Its size, and how far its arm reaches out at the top (m, 0: none). */
  size: readonly [number, number, number];
  arm: number;
  reach: 'near' | 'mid' | 'far';
  casts: boolean;
  xs: Float32Array;
  zs: Float32Array;
  matrices: Matrix4[];
  colors: Color[];
  knock: Int32Array;
  broke: Int32Array;
}

/** Pieces the car has knocked over or broken (Drive mode), and where each piece is in those lists. */
export interface MovedProps {
  knock: ParkedPoses;
  broke: ParkedPoses;
  knockOf: Map<object, number>;
  breakOf: Map<object, number>;
}

export function Dressing({ pieces, near, mid, far, shadows, moved }: { pieces: Piece[]; near: number; mid: number; far: number; shadows: boolean; moved?: MovedProps }) {
  const gltf = useLoader(GLTFLoader, `${import.meta.env.BASE_URL}models/props.glb`);
  const controls = useThree((s) => s.controls) as unknown as { target?: Vector3 } | null;

  const built = useMemo(() => {
    const material = new MeshLambertMaterial({ vertexColors: true });
    const models = new Map<string, { geometry: BufferGeometry; material: Material }>();
    gltf.scene.traverse((o: Object3D) => {
      if ((o as Mesh).isMesh) models.set(o.name, { geometry: (o as Mesh).geometry, material });
    });
    // The road signs, one model per face.
    const signs = signModels();
    for (const [key, geometry] of signs.models) models.set(key, { geometry, material: signs.material });
    const separator = separatorModel();
    models.set('separator:0', separator);
    const byKind = new Map<string, Piece[]>();
    for (const p of pieces) {
      const key = modelKey(p);
      const list = byKind.get(key);
      if (list) list.push(p);
      else byKind.set(key, [p]);
    }
    const group = new Group();
    const kinds: Kind[] = [];
    const q = new Quaternion();
    const one = new Vector3(1, 1, 1);
    const white = new Color(1, 1, 1);
    const tints = DRESSING_TINTS.map((h) => new Color(h));
    for (const [key, list] of byKind) {
      const model = models.get(key);
      if (!model) continue;
      const k = list[0].k;
      const mesh = new InstancedMesh(model.geometry, model.material, list.length);
      mesh.count = 0;
      group.add(mesh);
      kinds.push({
        mesh,
        reach: DRESSING[k].reach,
        size: DRESSING[k].size,
        arm: k in ARMS ? ARMS[k as keyof typeof ARMS] : 0,
        casts: DRESSING[k].reach === 'far' || k === 'separator',
        xs: Float32Array.from(list, (p) => p.p[0]),
        zs: Float32Array.from(list, (p) => -p.p[1]),
        matrices: list.map((p) => new Matrix4().compose(new Vector3(p.p[0], DRESS.base + (p.y ?? 0), -p.p[1]), q.copy(standing(p.rot, k === 'separator' ? p.tilt : undefined)), one)),
        colors: list.map((p) => (p.k === 'container' && p.c !== undefined ? tints[p.c % tints.length] : white)),
        knock: Int32Array.from(list, (p) => moved?.knockOf.get(p) ?? -1),
        broke: Int32Array.from(list, (p) => moved?.breakOf.get(p) ?? -1),
      });
    }
    return { group, kinds, material, signs, separator };
  }, [gltf, pieces, moved]);

  useEffect(
    () => () => {
      built.kinds.forEach((k) => k.mesh.dispose());
      built.material.dispose();
      built.signs.material.map?.dispose();
      built.signs.material.dispose();
      built.separator.material.map?.dispose();
      built.separator.material.dispose();
      built.separator.geometry.dispose();
      built.signs.models.forEach((g) => g.dispose());
    },
    [built],
  );
  // Landmarks and the blocks at the ramps cast shadows; everything takes them.
  useEffect(() => setShadows(built.kinds, shadows), [built, shadows]);

  const state = useMemo(() => ({ at: new Vector3(Infinity, 0, 0), near: -1, mid: -1, far: -1, kinds: null as Kind[] | null, knocked: -1, broken: -1 }), []);
  useFrame(({ camera, invalidate }) => {
    const focus = controls?.target ?? camera.position;
    const knocked = moved ? moved.knock.version : 0;
    const broken = moved ? moved.broke.version : 0;
    const same = state.kinds === built.kinds && state.near === near && state.mid === mid && state.far === far && state.knocked === knocked && state.broken === broken;
    if (same && Math.hypot(focus.x - state.at.x, focus.z - state.at.z) < DRESS.step) return;
    Object.assign(state, { near, mid, far, kinds: built.kinds, knocked, broken });
    state.at.copy(focus);
    fill(built.kinds, focus, { near, mid, far }, camera.position, moved);
    invalidate();
  });

  return <primitive object={built.group} />;
}

/** Which model a piece is drawn with: its kind's, or for a sign the one with its face. */
const modelKey = (p: Piece) => (CODE_MODELS.includes(p.k) ? `${p.k}:${p.c ?? 0}` : p.k);

function setShadows(kinds: Kind[], on: boolean) {
  for (const k of kinds) {
    k.mesh.castShadow = on && k.casts;
    k.mesh.receiveShadow = on;
  }
}

/** Puts the pieces within reach of the focus (plus a step, so nothing pops in at the edge between refills) into each kind's mesh. */
const posed = new Matrix4();
const pq = new Quaternion();
const pv = new Vector3();
const unit = new Vector3(1, 1, 1);

function fill(kinds: Kind[], focus: Vector3, reaches: Record<Kind['reach'], number>, camera: Vector3, moved?: MovedProps) {
  for (const k of kinds) {
    const reach = reaches[k.reach];
    const r2 = reach > 0 ? (reach + DRESS.step) ** 2 : -1;
    let n = 0;
    for (let i = 0; i < k.matrices.length; i++) {
      // Broken: gone (its debris is drawn instead). Knocked: where its body is.
      if (moved && k.broke[i] >= 0 && moved.broke.moved.has(k.broke[i])) continue;
      const pose = moved && k.knock[i] >= 0 ? moved.knock.moved.get(k.knock[i]) : undefined;
      if (pose && (pose.y < -50 || pieceInFace(pose, k.size, k.arm, camera, hillAt(pose.x, -pose.z)))) continue;
      const [dx, dz] = pose ? [pose.x - focus.x, pose.z - focus.z] : [k.xs[i] - focus.x, k.zs[i] - focus.z];
      if (dx * dx + dz * dz > r2) continue;
      k.mesh.setMatrixAt(n, pose ? posed.compose(pv.set(pose.x, pose.y, pose.z), pq.set(pose.qx, pose.qy, pose.qz, pose.qw), unit) : k.matrices[i]);
      k.mesh.setColorAt(n, k.colors[i]);
      n++;
    }
    showInstances(k.mesh, n);
    k.mesh.visible = n > 0;
    // Worked out again from what's in it, for frustum culling.
    k.mesh.boundingSphere = null;
  }
}
