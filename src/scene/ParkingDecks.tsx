/**
 * Kamote Mode's parking decks (K4), drawn: the meshes geometry/parkingMesh.ts builds from
 * their layout (geometry/parkingDecks.ts), one mesh per material and building (so a
 * building out of view isn't drawn), with the textures painted at run time
 * (parkingTextures.ts). Loaded on its own (React.lazy in App.tsx), after the city.
 *
 * - Out in the daylight the materials take the sun and its shadows. Under the decks they
 *   don't: each building's `...In` materials are lit by its own baked light map instead
 *   (deckLight.ts, geometry/parkingLight.ts: the lamps' pools, daylight at the open sides,
 *   the entrances and the ramp hole, shade under the cars and round the columns), so no
 *   sunlight shows through a slab and no shadow flickers there. The lamps glow (a soft
 *   sprite under each). Only the concrete (and the light posts) cast shadows.
 * - The hiding bays show only while they matter, during a chase's COOLDOWN and while the
 *   cops are alerted (game/session.ts `baysShown`): the lit mark and its green glow, or the
 *   unlit mark in a building a cop saw the player go into.
 * - What the car can knock over (light posts, signs, gate arms: deckProps.ts) is drawn as
 *   instances, one draw a part a look a building, each where the physics put it once moved.
 * - The parked cars in the stalls are drawn with the street's (ParkedCars.tsx).
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, Points, PointsMaterial, Quaternion, Vector3, type Material } from 'three';
import type { GameSession } from '../game/session';
import { DECK, decksOf, levelY } from '../geometry/parkingDecks';
import { deckMeshOf, type DeckLayer, type DeckMaterial } from '../geometry/parkingMesh';
import type { MapData } from '../map/types';
import { deckLight, deckLitMaterial, type DeckLight } from './deckLight';
import { propModels, type PropMaterial } from './deckProps';
import type { ParkedPoses } from './parkedPoses';
import { parkingTextures } from './parkingTextures';

/** Materials that cast shadows (when the quality has them): the concrete out in the daylight. */
const CASTS: DeckMaterial[] = ['concrete'];
/** The bays' glow pulses between these opacities, this fast (rad/s). */
const GLOW = { low: 0.22, high: 0.42, rate: 3.3, color: 0x14ff5e };
/** A ceiling lamp's glow: its size (m), colour (cool white) and strength, just under the fitting. */
const LAMP_GLOW = { size: 2.6, color: 0xe6f0ff, opacity: 0.5, below: 0.2 };
/** The materials each building has its own of: lit by its light map, under the decks. */
const INSIDE: DeckMaterial[] = ['concreteIn', 'floorIn', 'atlasIn', 'metalIn', 'lineIn', 'ceiling'];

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
    // Out in the daylight: lit by the sun and the sky, the same for every building.
    const shared: Partial<Record<DeckMaterial, Material>> = {
      concrete: new MeshLambertMaterial({ color: 0xa7abb0 }),
      floor: new MeshLambertMaterial({ map: textures.floor }),
      atlas: new MeshLambertMaterial({ map: textures.atlas, alphaTest: 0.5, side: DoubleSide }),
      metal: new MeshLambertMaterial({ color: 0x5f666e }),
      line: new MeshLambertMaterial({ color: 0xf2c230 }),
      lamp: new MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
      bayOn: new MeshBasicMaterial({ map: textures.atlas }),
      bayOff: new MeshBasicMaterial({ map: textures.atlas, color: 0x9a9ea3 }),
      glow: new MeshBasicMaterial({ color: GLOW.color, transparent: true, opacity: GLOW.high, depthWrite: false }),
    };
    // Under the decks: each building's own, lit by its light map (full daylight colours; the map dims them).
    const lights = decks.map((d) => deckLight(d));
    const insides = lights.map((light) => ({
      concreteIn: deckLitMaterial({ color: 0xb4b8bd }, light),
      floorIn: deckLitMaterial({ map: textures.floor }, light),
      atlasIn: deckLitMaterial({ map: textures.atlas, alphaTest: 0.5, side: DoubleSide }, light),
      metalIn: deckLitMaterial({ color: 0x6d737a }, light),
      lineIn: deckLitMaterial({ color: 0xf2c230 }, light),
      ceiling: deckLitMaterial({ map: textures.ceiling, color: 0xd4d8dd }, light),
    }));
    const materialFor = (deck: number, m: DeckMaterial): Material => (INSIDE.includes(m) ? insides[deck][m as keyof (typeof insides)[number]] : shared[m]!);
    const glowMaterial = new PointsMaterial({ map: textures.glow, color: LAMP_GLOW.color, size: LAMP_GLOW.size, sizeAttenuation: true, transparent: true, opacity: LAMP_GLOW.opacity, depthWrite: false, blending: AdditiveBlending, toneMapped: false });
    const root = new Group();
    const casters: Mesh[] = [];
    const bays = decks.map(() => ({ on: [] as Mesh[], off: [] as Mesh[] }));
    const geometries: BufferGeometry[] = [];
    decks.forEach((deck, i) => {
      const { layers } = deckMeshOf(deck);
      for (const [m, layer] of Object.entries(layers) as [DeckMaterial, DeckLayer][]) {
        const g = geometryOf(layer);
        geometries.push(g);
        const material = materialFor(i, m);
        const mesh = new Mesh(g, material);
        // The lit materials take shadows; the unlit ones (inside, the lamps, the bays) can't.
        mesh.receiveShadow = material instanceof MeshLambertMaterial;
        if (m === 'glow') mesh.renderOrder = 2;
        if (CASTS.includes(m)) casters.push(mesh);
        if (m === 'bayOn' || m === 'glow') bays[i].on.push(mesh);
        if (m === 'bayOff') bays[i].off.push(mesh);
        if (m === 'bayOn' || m === 'bayOff' || m === 'glow') mesh.visible = false;
        root.add(mesh);
      }
      // A soft glow under each ceiling lamp.
      if (deck.lamps.length) {
        const pts = new Float32Array(deck.lamps.flatMap((l) => [l.p[0], levelY(l.k + 1) - DECK.slab - LAMP_GLOW.below, -l.p[1]]));
        const g = new BufferGeometry();
        g.setAttribute('position', new BufferAttribute(pts, 3));
        g.computeBoundingSphere();
        geometries.push(g);
        const glows = new Points(g, glowMaterial);
        glows.renderOrder = 3;
        root.add(glows);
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
    const choose = (deck: number, m: PropMaterial, inside: boolean): Material => (m === 'lamp' ? shared.lamp! : inside ? insides[deck][`${m}In` as 'atlasIn' | 'metalIn'] : shared[m]!);
    const instances: { mesh: InstancedMesh; props: number[] }[] = [];
    for (const [key, members] of groups) {
      const [deck, look, where] = key.split('|');
      for (const part of models.get(look) ?? []) {
        const mesh = new InstancedMesh(part.geometry, choose(Number(deck), part.material, where === 'in'), members.length);
        mesh.receiveShadow = where === 'out' && part.material !== 'lamp';
        if (look === 'lamp' && part.material !== 'lamp') casters.push(mesh);
        instances.push({ mesh, props: members });
        root.add(mesh);
      }
    }
    for (const parts of models.values()) for (const part of parts) geometries.push(part.geometry);
    const materials = [...Object.values(shared), ...insides.flatMap((x) => Object.values(x)), glowMaterial].filter((m): m is Material => m !== undefined);
    return { root, materials, glow: shared.glow as MeshBasicMaterial, textures, lights, casters, bays, geometries, list, instances, version: -1, shown: '' };
  }, [map]);

  useEffect(
    () => () => {
      for (const g of built.geometries) g.dispose();
      for (const m of built.materials) m.dispose();
      for (const t of Object.values(built.textures)) t.dispose();
      for (const l of built.lights) l.texture.dispose();
      for (const { mesh } of built.instances) mesh.dispose();
    },
    [built],
  );
  useEffect(() => setShadows(built.casters, shadows), [built, shadows]);
  // The light maps, baked a building at a time once the decks are up (each takes a moment).
  const invalidate = useThree((st) => st.invalidate);
  useEffect(() => bakeInTurn(built.lights, invalidate), [built, invalidate]);

  const scratch = useMemo(() => ({ m: new Matrix4(), q: new Quaternion(), p: new Vector3(), one: new Vector3(1, 1, 1), up: new Vector3(0, 1, 0) }), []);
  useFrame(({ clock, invalidate }) => {
    if (update(built, props, game, scratch, clock.elapsedTime)) invalidate();
  });

  return <primitive object={built.root} />;
}

type Built = {
  glow: MeshBasicMaterial;
  bays: { on: Mesh[]; off: Mesh[] }[];
  list: { p: [number, number]; rot: number; y: number }[];
  instances: { mesh: InstancedMesh; props: number[] }[];
  version: number;
  shown: string;
};

/** Bakes the light maps one at a time, a short wait apart; returns the clean-up. */
function bakeInTurn(lights: DeckLight[], redraw: () => void): () => void {
  let i = 0;
  let timer = 0;
  const next = () => {
    const light = lights[i++];
    if (!light) return;
    light.bake();
    redraw();
    timer = window.setTimeout(next, 40);
  };
  timer = window.setTimeout(next, 300);
  return () => window.clearTimeout(timer);
}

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
  const glow = built.glow;
  glow.opacity = GLOW.low + (GLOW.high - GLOW.low) * (0.5 + 0.5 * Math.sin(time * GLOW.rate));
  return changed;
}
