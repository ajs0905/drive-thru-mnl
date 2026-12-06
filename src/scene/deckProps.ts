/**
 * What the car can knock over in the parking decks (Kamote Mode, K4; placed by
 * geometry/parkingDecks.ts `props`), one piece each like the street furniture: the light
 * posts on the open top decks, the SLOW and level signs on their posts by the ramps, and
 * the boom gates' arms (standing up: the gates are open). Their models, drawn as instances
 * by ParkingDecks.tsx, and their physics bodies, made by the shared pool (parkedPool.ts)
 * when the player gets near: asleep on their spot until hit.
 *
 * Model space: the foot at the origin; a light post's arm reaches along +x, a sign faces
 * +x, a gate's arm stands up with its striped faces toward +x (its lane).
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import { BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, PlaneGeometry } from 'three';
import { yawForHeading } from '../car/spawn';
import { DECK, type DeckProp, type DeckPropKind } from '../geometry/parkingDecks';
import { DECK_ATLAS, type AtlasRect } from '../geometry/parkingMesh';
import type { PoolOptions } from './parkedPool';

/** The light post: a concrete plinth and the pole (m), and its mass (kg). */
export const DECK_POST = { plinth: 0.55, plinthHeight: 0.5, pole: 5.5, arm: 2.2, mass: 120 };

/** The signs: plate width and height, its middle's height (m), by look. */
const SIGNS: Record<string, { cell: AtlasRect; w: number; h: number; y: number }> = {
  slow: { cell: DECK_ATLAS.slow, w: 1.4, h: 0.7, y: 1.9 },
  P1: { cell: DECK_ATLAS.P[0], w: 1.1, h: 1.1, y: 2 },
  P2: { cell: DECK_ATLAS.P[1], w: 1.1, h: 1.1, y: 2 },
  P3: { cell: DECK_ATLAS.P[2], w: 1.1, h: 1.1, y: 2 },
  P4: { cell: DECK_ATLAS.P[3], w: 1.1, h: 1.1, y: 2 },
};
const SIGN_MASS = 25;
const GATE_MASS = 12;
/** How far behind the plate a sign's post stands (m). */
const SIGN_POST = 0.08;

/** A prop as the pool sees it: its heading is its `rot` less a quarter turn (the pool turns +z to a heading, the models face +x). */
export interface PropItem {
  p: [number, number];
  rot: number;
  y: number;
  kind: DeckPropKind;
  look: string;
}

export const propItem = (d: DeckProp): PropItem => ({ p: [d.p[0], d.p[1]], rot: d.rot - Math.PI / 2, y: d.y, kind: d.kind, look: d.look });

export const DECK_PROP_POOL: PoolOptions<PropItem> = {
  radius: 35,
  margin: 10,
  max: 24,
  restSleep: 3,
  createBody: (rapier, world, item, groundY) => createPropBody(rapier, world, item, groundY),
};

export function createPropBody(rapier: typeof RAPIER, world: RAPIER.World, item: PropItem, groundY: number): RAPIER.RigidBody {
  const yaw = yawForHeading(item.rot);
  const body = world.createRigidBody(
    rapier.RigidBodyDesc.dynamic()
      .setTranslation(item.p[0], groundY, -item.p[1])
      .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
      .setLinearDamping(0.3)
      .setAngularDamping(0.5)
      .setCanSleep(true),
  );
  const box = (hx: number, hy: number, hz: number, x: number, y: number, mass: number) =>
    world.createCollider(rapier.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, 0).setMass(mass).setFriction(0.6).setRestitution(0.1), body);
  if (item.kind === 'lamp') {
    const { plinth, plinthHeight, pole, mass } = DECK_POST;
    box(plinth / 2, plinthHeight / 2, plinth / 2, 0, plinthHeight / 2 + 0.01, mass * 0.7);
    box(0.09, pole / 2, 0.09, 0, plinthHeight + pole / 2, mass * 0.3);
  } else if (item.kind === 'sign') {
    const s = SIGNS[item.look] ?? SIGNS.slow;
    const top = s.y + s.h / 2;
    box(0.05, top / 2, 0.05, -SIGN_POST, top / 2 + 0.01, SIGN_MASS * 0.6);
    box(0.03, s.h / 2, s.w / 2, 0, s.y, SIGN_MASS * 0.4);
  } else {
    const len = DECK.gateArm.length;
    box(0.06, len / 2, 0.06, 0, len / 2 + 0.01, GATE_MASS);
  }
  body.sleep();
  return body;
}

/** Several geometries as one (positions and normals, and uvs if every one has them). */
function joined(parts: BufferGeometry[]): BufferGeometry {
  const flat = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  const size = flat.reduce((n, g) => n + g.getAttribute('position').count, 0);
  const withUv = flat.every((g) => g.getAttribute('uv'));
  const [position, normal, uv] = [new Float32Array(size * 3), new Float32Array(size * 3), new Float32Array(size * 2)];
  let at = 0;
  for (const g of flat) {
    position.set(g.getAttribute('position').array as Float32Array, at * 3);
    normal.set(g.getAttribute('normal').array as Float32Array, at * 3);
    if (withUv) uv.set(g.getAttribute('uv').array as Float32Array, at * 2);
    at += g.getAttribute('position').count;
  }
  for (const g of new Set([...parts, ...flat])) g.dispose();
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(position, 3));
  out.setAttribute('normal', new BufferAttribute(normal, 3));
  if (withUv) out.setAttribute('uv', new BufferAttribute(uv, 2));
  out.computeBoundingSphere();
  return out;
}

/** Maps a box's (or plane's) uvs onto one atlas cell. */
function onCell<T extends BufferGeometry>(g: T, c: AtlasRect): T {
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, c[0] + uv.getX(i) * (c[2] - c[0]), c[1] + uv.getY(i) * (c[3] - c[1]));
  return g;
}

/** Which material a part of a prop's model takes. */
export type PropMaterial = 'atlas' | 'metal' | 'lamp';

/** Each look's model, as parts by material. */
export function propModels(): Map<string, { geometry: BufferGeometry; material: PropMaterial }[]> {
  const out = new Map<string, { geometry: BufferGeometry; material: PropMaterial }[]>();
  // The light post: a concrete plinth with hazard stripes, an 8-sided steel pole, the arm, the lamp head and its lit lens.
  const { plinth: size, plinthHeight, pole, arm } = DECK_POST;
  const top = plinthHeight + pole;
  out.set('lamp', [
    { geometry: onCell(new BoxGeometry(size, plinthHeight, size), DECK_ATLAS.stop).translate(0, plinthHeight / 2, 0), material: 'atlas' },
    {
      geometry: joined([
        new CylinderGeometry(0.07, 0.11, pole, 8, 1, true).translate(0, plinthHeight + pole / 2, 0),
        new BoxGeometry(arm, 0.09, 0.09).translate(arm / 2, top - 0.07, 0),
        new BoxGeometry(0.75, 0.27, 0.34).translate(arm + 0.05, top - 0.12, 0),
      ]),
      material: 'metal',
    },
    { geometry: new PlaneGeometry(0.6, 0.26).rotateX(Math.PI / 2).translate(arm + 0.05, top - 0.26, 0), material: 'lamp' },
  ]);
  // The signs: the plate (facing +x), its plain back (so it doesn't read backwards from behind), on a steel post just behind it.
  for (const [look, s] of Object.entries(SIGNS)) {
    const top = s.y + s.h / 2;
    out.set(look, [
      { geometry: onCell(new PlaneGeometry(s.w, s.h), s.cell).rotateY(Math.PI / 2).translate(0, s.y, 0), material: 'atlas' },
      { geometry: joined([new BoxGeometry(0.1, top, 0.1).translate(-SIGN_POST, top / 2, 0), new PlaneGeometry(s.w, s.h).rotateY(-Math.PI / 2).translate(-0.03, s.y, 0)]), material: 'metal' },
    ]);
  }
  // The gate's arm, standing up: the striped boom (its length along the cell), turned upright.
  const len = DECK.gateArm.length;
  out.set('gate', [{ geometry: onCell(new BoxGeometry(len, 0.12, 0.12), DECK_ATLAS.boom).rotateZ(Math.PI / 2).translate(0, len / 2, 0), material: 'atlas' }]);
  return out;
}
