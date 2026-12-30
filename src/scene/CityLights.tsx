/**
 * The street lights at work: the lit lens under each head, its glow, the lit air under it and
 * its pool on the road. Four instanced draws for every light on the map (a fifth for its reflection when the road is wet), and none by day.
 * A light that's been knocked over goes out.
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { BufferAttribute, BufferGeometry, Color, Group, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3, type Material } from 'three';
import type { Dressing } from '../map/types';
import type { MovedProps } from './Dressing';
import { coneMaterial, glowMaterial, GROUND_TURN, lampsOn, lightQuad, poolMaterial, ROAD_LIGHT_Y, streakMaterial } from './lightMaterials';
import { LOOK } from './look';
import { STYLE } from './lightStyle';
import { WEATHER } from './weather';
import { LENS, streetLights } from './streetLights';

/** The posts stand on the sidewalk (Dressing.tsx), the lens stands this far out of its head, and the glow's middle is this far under it (m). */
const [FOOT, DEEP, GLOW] = [0.1, 0.055, 0.1];
/** The lens unlit and lit. */
const [OFF, ON] = [new Color('#8d8a7c'), new Color('#fff0cf')];

/** A flat strip with its lower edges cut back, 1 x 1 x 1, hanging down from y = 0. */
function lensGeometry(): BufferGeometry {
  const ring = (x: number, y: number, z: number) => [
    [-x, y, -z],
    [x, y, -z],
    [x, y, z],
    [-x, y, z],
  ];
  const [top, low] = [ring(0.5, 0, 0.5), ring(0.46, -1, 0.4)];
  const points: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => points.push(...a, ...b, ...c, ...a, ...c, ...d);
  quad(low[0], low[1], low[2], low[3]);
  for (let i = 0; i < 4; i++) quad(top[i], top[(i + 1) % 4], low[(i + 1) % 4], low[i]);
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
  return g;
}

function build(pieces: Dressing[], moved?: MovedProps) {
  const lights = streetLights(pieces);
  const [quad, strip] = [lightQuad(4), lensGeometry()];
  const lensMaterial = new MeshBasicMaterial({ toneMapped: false, side: 2 });
  const layer = (geometry: BufferGeometry, material: Material, order: number) => {
    const m = new InstancedMesh(geometry, material, lights.length);
    m.frustumCulled = false;
    m.renderOrder = order;
    return m;
  };
  const layers = [layer(strip, lensMaterial, 0), layer(quad, glowMaterial(), 2), layer(quad, coneMaterial(), 2), layer(quad, poolMaterial(), GROUND_TURN.light), layer(quad, streakMaterial(), 2)];
  const warm = new Color(...STYLE.streak);
  lights.forEach((_, i) => layers[4].setColorAt(i, warm));
  const [q, none, at, size, up] = [new Quaternion(), new Quaternion(), new Vector3(), new Vector3(), new Vector3(0, 1, 0)];
  const places = lights.map(({ piece, kind, x, z }) => {
    const L = LENS[kind];
    const y = piece.y ?? 0;
    const under = FOOT + L.under + y;
    const big = kind === 'streetlight';
    const s = big ? 1.35 : 0.85;
    return [
      new Matrix4().compose(at.set(x, under + 0.005, z), q.setFromAxisAngle(up, piece.rot), size.set(L.long, DEEP, L.wide)),
      new Matrix4().compose(at.set(x, under - GLOW, z), none, size.set(s, s, s)),
      new Matrix4().compose(at.set(x, under - DEEP, z), none, size.set(big ? 4.2 : 2.4, 1, 1)),
      edged(onRoad(x, ROAD_LIGHT_Y + y, z, L.pool, piece.tilt), piece, L.out),
      new Matrix4().compose(at.set(x, under - GLOW, z), none, size.set(2.6, under - GLOW - y - ROAD_LIGHT_Y, 1)),
    ];
  });
  const group = new Group();
  group.add(...layers);
  return { group, layers, places, lensMaterial, knock: lights.map((l) => moved?.knockOf.get(l.piece) ?? -1) };
}

/** A light's spot on the road, leaning with it on a ramp. */
const onRoad = (x: number, y: number, z: number, r: number, [east, north] = [0, 0]) => new Matrix4().set(r, 0, 0, x, east * r, 1, -north * r, y, 0, 0, r, z, 0, 0, 0, 1);

/** Up on a deck the light ends where the road does (lightMaterials.ts `poolMaterial`): the lamp stands on the one edge, the other is `far` from it. */
function edged(m: Matrix4, piece: Dressing, out: number): Matrix4 {
  const on = piece.far ? [Math.cos(piece.rot), -Math.sin(piece.rot), out + 0.2, piece.far - out] : [0, 0, 0, 0];
  on.forEach((v, i) => (m.elements[4 + i] = v));
  return m;
}

const gone = new Matrix4().makeScale(0, 0, 0);

/** Puts every light in its place; the ones knocked over nowhere. */
function place({ layers, places, knock }: ReturnType<typeof build>, moved?: MovedProps) {
  places.forEach((matrices, i) => {
    const down = knock[i] >= 0 && moved?.knock.moved.has(knock[i]);
    matrices.forEach((m, k) => layers[k].setMatrixAt(i, down ? gone : m));
  });
  for (const l of layers) l.instanceMatrix.needsUpdate = true;
}

export function CityLights({ pieces, moved }: { pieces: Dressing[]; moved?: MovedProps }) {
  const built = useMemo(() => build(pieces, moved), [pieces, moved]);
  useEffect(
    () => () => {
      for (const l of built.layers) {
        l.geometry.dispose();
        (l.material as Material).dispose();
        l.dispose();
      }
    },
    [built],
  );
  const state = useMemo(() => ({ built: null as typeof built | null, down: -1, look: -1 }), []);
  useFrame(() => update(built, state, moved));
  return <primitive object={built.group} />;
}

/** Off by day; otherwise the lenses as bright as the hour asks, and a light just knocked over taken out. */
function update(built: ReturnType<typeof build>, state: { built: typeof built | null; down: number; look: number }, moved?: MovedProps) {
  const on = lampsOn();
  built.group.visible = on;
  if (!on) return;
  built.layers[4].visible = WEATHER.wet > 0;
  const down = moved ? countDown(built.knock, moved) : 0;
  if (state.built !== built || state.down !== down) place(built, moved);
  if (state.look !== LOOK.version) built.lensMaterial.color.copy(OFF).lerp(ON, Math.min(1, LOOK.now.lamps * 1.4));
  Object.assign(state, { built, down, look: LOOK.version });
}

/** How many street lights are down (the pieces knocked over are few, the lights many). */
function countDown(knock: number[], moved: MovedProps): number {
  if (moved.knock.moved.size === 0) return 0;
  return knock.reduce((n, k) => n + (k >= 0 && moved.knock.moved.has(k) ? 1 : 0), 0);
}
