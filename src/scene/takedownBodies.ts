/**
 * Kamote Mode's big hits on the physics bodies (kamote/takedowns.ts has the numbers): a
 * PIT's spin, a ram's shove and roll, a hard crash's roll, a parked or traffic car rolled
 * by the player's hit, and whether a cop car is touching the player's.
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import { KNOCK_ROLL, knockRoll } from '../car/parked';
import { rolledOnPurpose } from '../physics/playerCar';

/** The body's nose direction on the ground (three.js x and z, length 1). */
function nose(body: RAPIER.RigidBody): [number, number] {
  const r = body.rotation();
  const fx = 2 * (r.x * r.z + r.w * r.y);
  const fz = 1 - 2 * (r.x * r.x + r.y * r.y);
  const l = Math.hypot(fx, fz) || 1;
  return [fx / l, fz / l];
}

/** A parked or traffic car hit by the player's car moving at (dx, dz) (three.js, m/s): rolled by how hard and side-on the hit was (car/parked.ts `knockRoll`, by `curve`). Returns the roll given (rad/s). */
export function knockOver(body: RAPIER.RigidBody, dx: number, dz: number, curve = KNOCK_ROLL): number {
  const [fx, fz] = nose(body);
  const roll = knockRoll(dx, dz, fx, fz, curve);
  rollPush(body, roll);
  return roll;
}

/** A roll push (rad/s about the nose-to-tail axis; + tips the top to the car's right). */
export function rollPush(body: RAPIER.RigidBody, amount: number) {
  if (!amount) return;
  const [fx, fz] = nose(body);
  const w = body.angvel();
  body.setAngvel({ x: w.x + fx * amount, y: w.y, z: w.z + fz * amount }, true);
  rolledOnPurpose(body);
}

/** Keeps a car rolling at `amount` rad/s at least (as `rollPush`'s way round), whatever it's pressed against. */
export function holdRoll(body: RAPIER.RigidBody, amount: number) {
  const [fx, fz] = nose(body);
  const w = body.angvel();
  const now = w.x * fx + w.z * fz;
  rollPush(body, amount > 0 ? Math.max(0, amount - now) : Math.min(0, amount - now));
}

/** A shove sideways (m/s; `side` +1 to the car's right, -1 to its left). */
export function shove(body: RAPIER.RigidBody, side: number, speed: number) {
  const [fx, fz] = nose(body);
  // The car's right on the ground: its nose turned a quarter clockwise seen from above.
  const [rx, rz] = [-fz, fx];
  const v = body.linvel();
  body.setLinvel({ x: v.x + rx * side * speed, y: v.y, z: v.z + rz * side * speed }, true);
}

/** A spin (rad/s about the vertical; + turns the nose left). */
export function spin(body: RAPIER.RigidBody, amount: number) {
  const w = body.angvel();
  body.setAngvel({ x: w.x, y: w.y + amount, z: w.z }, true);
}

/** Is `collider` pressed against any of `body`'s colliders (in the last step's contacts)? */
export function touchingBody(world: RAPIER.World, collider: RAPIER.Collider, body: RAPIER.RigidBody): boolean {
  for (let i = 0; i < body.numColliders(); i++) {
    let yes = false;
    world.contactPair(collider, body.collider(i), (m) => {
      if (m.numSolverContacts() > 0) yes = true;
    });
    if (yes) return true;
  }
  return false;
}
