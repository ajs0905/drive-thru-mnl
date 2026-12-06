/**
 * The light posts on the parking decks' open top decks (Kamote Mode, K4): one piece each, so
 * the car can knock them over like the street furniture. Their models (a concrete plinth
 * with hazard stripes, an 8-sided steel pole, the arm, the lamp head and its lit lens, all
 * drawn as instances by ParkingDecks.tsx) and their physics bodies (made by the shared
 * pool, parkedPool.ts, when the player gets near: asleep on their spot until hit).
 *
 * Model space: the post's foot at the origin, the arm reaching along +x.
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import { BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, PlaneGeometry } from 'three';
import { yawForHeading } from '../car/spawn';
import type { DeckPost } from '../geometry/parkingDecks';
import { DECK_ATLAS, DECK_POST } from '../geometry/parkingMesh';
import type { PoolOptions } from './parkedPool';

/** A post as the pool sees it: its heading is the arm's direction less a quarter turn (the pool turns +z to a heading, the model reaches along +x). */
export interface PostItem {
  p: [number, number];
  rot: number;
  y: number;
}

export const postItem = (d: DeckPost): PostItem => ({ p: [d.p[0], d.p[1]], rot: d.rot - Math.PI / 2, y: d.y });

export const POST_POOL: PoolOptions<PostItem> = {
  radius: 35,
  margin: 10,
  max: 16,
  restSleep: 3,
  createBody: (rapier, world, item, groundY) => createPostBody(rapier, world, item, groundY),
};

export function createPostBody(rapier: typeof RAPIER, world: RAPIER.World, item: PostItem, groundY: number): RAPIER.RigidBody {
  const yaw = yawForHeading(item.rot);
  const body = world.createRigidBody(
    rapier.RigidBodyDesc.dynamic()
      .setTranslation(item.p[0], groundY, -item.p[1])
      .setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
      .setLinearDamping(0.3)
      .setAngularDamping(0.5)
      .setCanSleep(true),
  );
  const { plinth, plinthHeight, pole, mass } = DECK_POST;
  world.createCollider(rapier.ColliderDesc.cuboid(plinth / 2, plinthHeight / 2, plinth / 2).setTranslation(0, plinthHeight / 2 + 0.01, 0).setMass(mass * 0.7).setFriction(0.7).setRestitution(0.1), body);
  world.createCollider(rapier.ColliderDesc.cuboid(0.09, pole / 2, 0.09).setTranslation(0, plinthHeight + pole / 2, 0).setMass(mass * 0.3).setFriction(0.5).setRestitution(0.1), body);
  body.sleep();
  return body;
}

/** Several geometries as one (positions and normals only). */
function joined(parts: BufferGeometry[]): BufferGeometry {
  const flat = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  const size = flat.reduce((n, g) => n + g.getAttribute('position').count, 0);
  const [position, normal] = [new Float32Array(size * 3), new Float32Array(size * 3)];
  let at = 0;
  for (const g of flat) {
    position.set(g.getAttribute('position').array as Float32Array, at * 3);
    normal.set(g.getAttribute('normal').array as Float32Array, at * 3);
    at += g.getAttribute('position').count;
  }
  for (const g of [...parts, ...flat]) g.dispose();
  const out = new BufferGeometry();
  out.setAttribute('position', new BufferAttribute(position, 3));
  out.setAttribute('normal', new BufferAttribute(normal, 3));
  out.computeBoundingSphere();
  return out;
}

/** The post's three parts, one per material: the plinth (atlas: hazard stripes), the steel (pole, arm, head), the lens (lit). */
export function postGeometries(): { plinth: BufferGeometry; metal: BufferGeometry; lens: BufferGeometry } {
  const { plinth: size, plinthHeight, pole, arm } = DECK_POST;
  const plinth = new BoxGeometry(size, plinthHeight, size);
  const uv = plinth.getAttribute('uv');
  const c = DECK_ATLAS.stop;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, c[0] + uv.getX(i) * (c[2] - c[0]), c[1] + uv.getY(i) * (c[3] - c[1]));
  plinth.translate(0, plinthHeight / 2, 0);
  const top = plinthHeight + pole;
  const rod = new CylinderGeometry(0.07, 0.11, pole, 8, 1, true).translate(0, plinthHeight + pole / 2, 0);
  const reach = new BoxGeometry(arm, 0.09, 0.09).translate(arm / 2, top - 0.07, 0);
  const head = new BoxGeometry(0.75, 0.27, 0.34).translate(arm + 0.05, top - 0.12, 0);
  const lens = new PlaneGeometry(0.6, 0.26).rotateX(Math.PI / 2).translate(arm + 0.05, top - 0.26, 0);
  return { plinth, metal: joined([rod, reach, head]), lens };
}
