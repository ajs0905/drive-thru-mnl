/**
 * Kamote Mode's parking decks (K4), drawn: the meshes geometry/parkingMesh.ts builds from
 * their layout (geometry/parkingDecks.ts), one mesh per material and building (so a
 * building out of view isn't drawn), with the textures painted at run time
 * (parkingTextures.ts). Loaded on its own (React.lazy in App.tsx), after the city.
 *
 * - Out in the daylight the materials take the sun and its shadows. Under the decks they
 *   don't: they show the parking's own lights, baked into their textures and colours
 *   (`...In` materials), so no sunlight shows through a slab and no shadow flickers there.
 *   Only the concrete (and the light posts) cast shadows.
 * - The hiding bays show only while they matter, during a chase's COOLDOWN and while the
 *   cops are alerted (game/session.ts `baysShown`): the lit mark and its green glow, or the
 *   unlit mark in a building a cop saw the player go into.
 * - What the car can knock over (light posts, signs, gate arms: deckProps.ts) is drawn as
 *   instances, one draw a part a look a building, each where the physics put it once moved.
 * - The parked cars in the stalls are drawn with the street's (ParkedCars.tsx).
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { BufferAttribute, BufferGeometry, Color, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, Quaternion, Vector3, type Material } from 'three';
import type { GameSession } from '../game/session';
import { decksOf, levelY } from '../geometry/parkingDecks';
import { deckMeshOf, type DeckLayer, type DeckMaterial } from '../geometry/parkingMesh';
import type { MapData } from '../map/types';
import { propModels, type PropMaterial } from './deckProps';
import type { ParkedPoses } from './parkedPoses';
import { parkingTextures } from './parkingTextures';

/** Materials that cast shadows (when the quality has them): the concrete out in the daylight. */
const CASTS: DeckMaterial[] = ['concrete'];
/** The bays' glow pulses between these opacities, this fast (rad/s). */
const GLOW = { low: 0.22, high: 0.42, rate: 3.3, color: 0x14ff5e };

function geometryOf(l: DeckLayer): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(l.position, 3));
  g.setAttribute('normal', new BufferAttribute(l.normal, 3));
  if (l.uv) g.setAttribute('uv', new BufferAttribute(l.uv, 2));
  g.computeBoundingSphere();
  return g;
}

export default function ParkingDecks({ map, game, props, shadows }: { map: MapData; game?: GameSession; props: ParkedPoses; shadows: boolean }) {
  const built = useMemo(() => {
    const decks = decksOf(map);
    const textures = parkingTextures();
    // Inside: unlit (the parking's lights are baked in), a little dimmer than daylight.
    const dim = new Color(0xc4c8cc);
    const materials: Record<DeckMaterial, Material> = {
      concrete: new MeshLambertMaterial({ color: 0xa7abb0 }),
      floor: new MeshLambertMaterial({ map: textures.floor }),
      atlas: new MeshLambertMaterial({ map: textures.atlas, alphaTest: 0.5, side: DoubleSide }),
      metal: new MeshLambertMaterial({ color: 0x5f666e }),
      line: new MeshLambertMaterial({ color: 0xf2c230 }),
      concreteIn: new MeshBasicMaterial({ color: 0x8e9399 }),
      floorIn: new MeshBasicMaterial({ map: textures.floorLit }),
      atlasIn: new MeshBasicMaterial({ map: textures.atlas, color: dim, alphaTest: 0.5, side: DoubleSide }),
      metalIn: new MeshBasicMaterial({ color: 0x50565d }),
      lineIn: new MeshBasicMaterial({ color: 0xd8ac2a }),
      ceiling: new MeshBasicMaterial({ map: textures.ceiling }),
      lamp: new MeshBasicMaterial({ color: 0xf6f8ff }),
      bayOn: new MeshBasicMaterial({ map: textures.atlas }),
      bayOff: new MeshBasicMaterial({ map: textures.atlas, color: dim }),
      glow: new MeshBasicMaterial({ color: GLOW.color, transparent: true, opacity: GLOW.high, depthWrite: false }),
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
        // The lit materials take shadows; the unlit ones (inside, the lamps, the bays) can't.
        mesh.receiveShadow = materials[m] instanceof MeshLambertMaterial;
        if (m === 'glow') mesh.renderOrder = 2;
        if (CASTS.includes(m)) casters.push(mesh);
        if (m === 'bayOn' || m === 'glow') bays[i].on.push(mesh);
        if (m === 'bayOff') bays[i].off.push(mesh);
        if (m === 'bayOn' || m === 'bayOff' || m === 'glow') mesh.visible = false;
        root.add(mesh);
      }
    });
    // What can be knocked over, as instances: by building, look and part, inside or out.
    const models = propModels();
    const list = decks.flatMap((d) => d.props);
    const groups = new Map<string, number[]>();
    let at = 0;
    decks.forEach((deck, di) => {
      for (const prop of deck.props) {
        const inside = prop.y < levelY(deck.top) - 0.01;
        const key = `${di}|${prop.look}|${inside ? 'in' : 'out'}`;
        groups.set(key, [...(groups.get(key) ?? []), at++]);
      }
    });
    const inner: Record<PropMaterial, Material> = { atlas: materials.atlasIn, metal: materials.metalIn, lamp: materials.lamp };
    const choose = (m: PropMaterial, inside: boolean): Material => (inside ? inner[m] : materials[m]);
    const instances: { mesh: InstancedMesh; props: number[] }[] = [];
    for (const [key, members] of groups) {
      const [, look, where] = key.split('|');
      for (const part of models.get(look) ?? []) {
        const mesh = new InstancedMesh(part.geometry, choose(part.material, where === 'in'), members.length);
        mesh.receiveShadow = where === 'out' && part.material !== 'lamp';
        if (look === 'lamp' && part.material !== 'lamp') casters.push(mesh);
        instances.push({ mesh, props: members });
        root.add(mesh);
      }
    }
    for (const parts of models.values()) for (const part of parts) geometries.push(part.geometry);
    return { root, materials, textures, casters, bays, geometries, list, instances, version: -1, shown: '' };
  }, [map]);

  useEffect(
    () => () => {
      for (const g of built.geometries) g.dispose();
      for (const m of Object.values(built.materials)) m.dispose();
      for (const t of Object.values(built.textures)) t.dispose();
      for (const { mesh } of built.instances) mesh.dispose();
    },
    [built],
  );
  useEffect(() => setShadows(built.casters, shadows), [built, shadows]);

  const scratch = useMemo(() => ({ m: new Matrix4(), q: new Quaternion(), p: new Vector3(), one: new Vector3(1, 1, 1), up: new Vector3(0, 1, 0) }), []);
  useFrame(({ clock, invalidate }) => {
    if (update(built, props, game, scratch, clock.elapsedTime)) invalidate();
  });

  return <primitive object={built.root} />;
}

type Built = {
  materials: Record<DeckMaterial, Material>;
  bays: { on: Mesh[]; off: Mesh[] }[];
  list: { p: [number, number]; rot: number; y: number }[];
  instances: { mesh: InstancedMesh; props: number[] }[];
  version: number;
  shown: string;
};

function setShadows(meshes: Mesh[], on: boolean) {
  for (const m of meshes) m.castShadow = on;
}

/** One frame: the props where they are, the bays shown (lit or not) or hidden, the glow's pulse. True when something moved or changed. */
function update(built: Built, poses: ParkedPoses, game: GameSession | undefined, at: { m: Matrix4; q: Quaternion; p: Vector3; one: Vector3; up: Vector3 }, time: number): boolean {
  let changed = false;
  // The props: on their spots, or where the physics put them.
  if (poses.version !== built.version) {
    built.version = poses.version;
    for (const { mesh, props } of built.instances) {
      props.forEach((i, n) => {
        const moved = poses.moved.get(i);
        const prop = built.list[i];
        if (moved) at.m.compose(at.p.set(moved.x, moved.y, moved.z), at.q.set(moved.qx, moved.qy, moved.qz, moved.qw), at.one);
        else at.m.compose(at.p.set(prop.p[0], prop.y, -prop.p[1]), at.q.setFromAxisAngle(at.up, prop.rot), at.one);
        mesh.setMatrixAt(n, at.m);
      });
      mesh.instanceMatrix.needsUpdate = true;
      // Culled by where its instances are (one building's), now that they've moved.
      mesh.computeBoundingSphere();
    }
    changed = true;
  }
  // The bays: only during a chase's COOLDOWN or while alerted; lit, or off where a cop saw the player go in.
  const hide = game?.hideouts;
  const shown = (game?.baysShown ?? false) && hide !== null && hide !== undefined;
  const key = `${shown}:${hide?.version ?? 0}`;
  if (key !== built.shown) {
    built.shown = key;
    built.bays.forEach((b, i) => {
      const lit = hide ? hide.lit(i) : true;
      for (const m of b.on) m.visible = shown && lit;
      for (const m of b.off) m.visible = shown && !lit;
    });
    changed = true;
  }
  const glow = built.materials.glow as MeshBasicMaterial;
  glow.opacity = GLOW.low + (GLOW.high - GLOW.low) * (0.5 + 0.5 * Math.sin(time * GLOW.rate));
  return changed;
}
