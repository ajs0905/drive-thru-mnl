/**
 * Kamote Mode's parking decks (K4), drawn: the meshes geometry/parkingMesh.ts builds from
 * their layout (geometry/parkingDecks.ts), one mesh per material and building (so a
 * building out of view isn't drawn), with the textures painted at run time
 * (parkingTextures.ts). Loaded on its own (React.lazy in App.tsx), after the city.
 *
 * - The hiding bays show their lit mark and glow while they're lit (game/session.ts
 *   `hideouts`: off in a building a cop saw the player go into), the unlit mark otherwise.
 * - The light posts on the top decks are instances (one draw a material for all of them),
 *   each drawn where the physics put it once the car has knocked it (`posts`).
 * - The parked cars in the stalls are drawn with the street's (ParkedCars.tsx).
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, Quaternion, Vector3, type Material } from 'three';
import type { GameSession } from '../game/session';
import { decksOf } from '../geometry/parkingDecks';
import { deckMeshOf, type DeckLayer, type DeckMaterial } from '../geometry/parkingMesh';
import type { MapData } from '../map/types';
import { postGeometries } from './deckPosts';
import type { ParkedPoses } from './parkedPoses';
import { parkingTextures } from './parkingTextures';

/** Materials that cast shadows (when the quality has them): the solid concrete and what's painted on it. */
const CASTS: DeckMaterial[] = ['concrete', 'floor', 'atlas'];
/** The bays' glow pulses between these opacities, this fast (rad/s). */
const GLOW = { low: 0.06, high: 0.18, rate: 3.3 };

function geometryOf(l: DeckLayer): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(l.position, 3));
  g.setAttribute('normal', new BufferAttribute(l.normal, 3));
  if (l.uv) g.setAttribute('uv', new BufferAttribute(l.uv, 2));
  g.computeBoundingSphere();
  return g;
}

export default function ParkingDecks({ map, game, posts, shadows }: { map: MapData; game?: GameSession; posts: ParkedPoses; shadows: boolean }) {
  const built = useMemo(() => {
    const decks = decksOf(map);
    const textures = parkingTextures();
    const materials: Record<DeckMaterial, Material> = {
      concrete: new MeshLambertMaterial({ color: 0xa7abb0 }),
      floor: new MeshLambertMaterial({ map: textures.floor }),
      ceiling: new MeshLambertMaterial({ map: textures.ceiling }),
      atlas: new MeshLambertMaterial({ map: textures.atlas, alphaTest: 0.5, side: DoubleSide }),
      metal: new MeshLambertMaterial({ color: 0x5f666e }),
      line: new MeshLambertMaterial({ color: 0xf2c230 }),
      lamp: new MeshBasicMaterial({ color: 0xf6f8ff }),
      bayOn: new MeshBasicMaterial({ map: textures.atlas }),
      bayOff: new MeshLambertMaterial({ map: textures.atlas }),
      glow: new MeshBasicMaterial({ color: 0x36ff8a, transparent: true, opacity: GLOW.high, depthWrite: false, blending: AdditiveBlending }),
    };
    const root = new Group();
    const casters: Mesh[] = [];
    const bays = decks.map(() => ({ on: [] as Mesh[], off: [] as Mesh[] }));
    const geometries: BufferGeometry[] = [];
    decks.forEach((deck, i) => {
      const { layers } = deckMeshOf(deck);
      for (const [m, layer] of Object.entries(layers) as [DeckMaterial, DeckLayer][]) {
        const g = geometryOf(layer);
        geometries.push(g);
        const mesh = new Mesh(g, materials[m]);
        mesh.receiveShadow = m !== 'lamp' && m !== 'glow' && m !== 'bayOn';
        if (m === 'glow') mesh.renderOrder = 2;
        if (CASTS.includes(m)) casters.push(mesh);
        if (m === 'bayOn' || m === 'glow') bays[i].on.push(mesh);
        if (m === 'bayOff') bays[i].off.push(mesh);
        root.add(mesh);
      }
    });
    // The light posts, as instances.
    const list = decks.flatMap((d) => d.posts);
    const parts = postGeometries();
    const instanced = (g: BufferGeometry, material: Material) => {
      const m = new InstancedMesh(g, material, Math.max(1, list.length));
      m.count = list.length;
      m.receiveShadow = true;
      // Culling would go by one post's bounds, not where the posts are: always drawn (three draws for them all).
      m.frustumCulled = false;
      root.add(m);
      return m;
    };
    const postMeshes = [instanced(parts.plinth, materials.atlas), instanced(parts.metal, materials.metal), instanced(parts.lens, materials.lamp)];
    casters.push(postMeshes[0], postMeshes[1]);
    geometries.push(parts.plinth, parts.metal, parts.lens);
    return { root, materials, textures, casters, bays, geometries, list, postMeshes, version: -1, lit: -1 };
  }, [map]);

  useEffect(
    () => () => {
      for (const g of built.geometries) g.dispose();
      for (const m of Object.values(built.materials)) m.dispose();
      for (const t of Object.values(built.textures)) t.dispose();
      for (const m of built.postMeshes) m.dispose();
    },
    [built],
  );
  useEffect(() => setShadows(built.casters, shadows), [built, shadows]);

  const scratch = useMemo(() => ({ m: new Matrix4(), q: new Quaternion(), p: new Vector3(), one: new Vector3(1, 1, 1), up: new Vector3(0, 1, 0) }), []);
  useFrame(({ clock, invalidate }) => {
    if (update(built, posts, game, scratch, clock.elapsedTime)) invalidate();
  });

  return <primitive object={built.root} />;
}

type Built = {
  materials: Record<DeckMaterial, Material>;
  bays: { on: Mesh[]; off: Mesh[] }[];
  list: { p: [number, number]; rot: number; y: number }[];
  postMeshes: InstancedMesh[];
  version: number;
  lit: number;
};

function setShadows(meshes: Mesh[], on: boolean) {
  for (const m of meshes) m.castShadow = on;
}

/** One frame: the light posts where they are, the bays lit or not, the glow's pulse. True when something moved or changed. */
function update(built: Built, posts: ParkedPoses, game: GameSession | undefined, at: { m: Matrix4; q: Quaternion; p: Vector3; one: Vector3; up: Vector3 }, time: number): boolean {
  let changed = false;
  // The light posts: on their spots, or where the physics put them.
  if (posts.version !== built.version) {
    built.version = posts.version;
    built.list.forEach((post, i) => {
      const moved = posts.moved.get(i);
      if (moved) at.m.compose(at.p.set(moved.x, moved.y, moved.z), at.q.set(moved.qx, moved.qy, moved.qz, moved.qw), at.one);
      else at.m.compose(at.p.set(post.p[0], post.y, -post.p[1]), at.q.setFromAxisAngle(at.up, post.rot), at.one);
      for (const mesh of built.postMeshes) mesh.setMatrixAt(i, at.m);
    });
    for (const mesh of built.postMeshes) mesh.instanceMatrix.needsUpdate = true;
    changed = true;
  }
  // The bays: lit, or off where a cop saw the player go in.
  const hide = game?.hideouts;
  const version = hide?.version ?? 0;
  if (version !== built.lit) {
    built.lit = version;
    built.bays.forEach((b, i) => {
      const lit = hide ? hide.lit(i) : true;
      for (const m of b.on) m.visible = lit;
      for (const m of b.off) m.visible = !lit;
    });
    changed = true;
  }
  const glow = built.materials.glow as MeshBasicMaterial;
  glow.opacity = GLOW.low + (GLOW.high - GLOW.low) * (0.5 + 0.5 * Math.sin(time * GLOW.rate));
  return changed;
}
