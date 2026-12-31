/**
 * Keeping cars out of each other, on the physics bodies.
 *
 * - `spotFree`: is a car-sized box at a reset or respawn spot clear of anything that moves
 *   (traffic, parked cars, the cops, the player's car), for the reset spot search
 *   (car/resetSpot.ts `free`), so a reset never puts a car inside another.
 * - `separate`: a car sunk into another more than the solver lets through (two cops
 *   squeezing the player, a cop respawned onto a car) is pushed back out along the contact,
 *   each taking half when both can move, and the speed they close in at shared by their
 *   weights (it was taken off both, so a fast hit stopped the player dead). Only
 *   other cars (`notACar` as its skip): a car at speed sinks that far into a prop in one
 *   step, and the push then stopped it dead, as if the prop were a wall.
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import { hypot2 } from '../map/hypot';
import { isCarBody } from '../car/parked';
import type { ResetPose } from '../car/vehicle';

export const CLEAR = {
  /** The box checked at a spot (half sizes, m: across, up, along), a car with a little room round it, standing on the road. */
  half: [1.2, 0.8, 2.7] as const,
  lift: 0.9,
  /** Sunk deeper than this (m) into another body, a car is pushed out to `keep` m in. */
  deep: 0.15,
  keep: 0.03,
};

/** A check for the reset spot search: true when nothing that moves (but `self`) is in a car-sized box at the pose. */
export function spotFree(world: RAPIER.World, rapier: typeof RAPIER, self?: RAPIER.RigidBody): (pose: ResetPose) => boolean {
  const shape = new rapier.Cuboid(CLEAR.half[0], CLEAR.half[1], CLEAR.half[2]);
  return (pose) => {
    let taken = false;
    world.intersectionsWithShape(
      { x: pose.x, y: pose.y + CLEAR.lift, z: pose.z },
      { x: 0, y: Math.sin(pose.yaw / 2), z: 0, w: Math.cos(pose.yaw / 2) },
      shape,
      (c) => {
        const body = c.parent();
        if (c.isSensor() || !body || body.isFixed() || (self && body.handle === self.handle)) return true;
        taken = true;
        return false;
      },
    );
    return !taken;
  };
}

/** A cop car's body, by its chassis collider (the drive session's `copColliders`). */
export const copBody = (copColliders: ReadonlySet<number>) => (o: RAPIER.RigidBody) => o.numColliders() > 0 && copColliders.has(o.collider(0).handle);

/**
 * `separate`'s skip for a car: everything that isn't another car (traffic, parked cars, the
 * cops by `isCop`). Props, debris and roadblock pieces are left to the solver, which knocks
 * them aside.
 */
export const notACar = (isCop: (o: RAPIER.RigidBody) => boolean) => (o: RAPIER.RigidBody) => !isCarBody(o.userData) && !isCop(o);

/**
 * Pushes `body` and whatever moving body it's sunk into (more than `CLEAR.deep`) apart,
 * across the ground only: half each when the other is dynamic, all of it on `body` when
 * the other can't be pushed (a traffic car in the flow). `skip`: bodies left alone.
 * Returns whether it moved anything.
 */
export function separate(world: RAPIER.World, body: RAPIER.RigidBody, skip?: (other: RAPIER.RigidBody) => boolean): boolean {
  // The deepest contact with each other body (over all of `body`'s colliders), then the pushes, after the contact queries.
  const deepest = new Map<number, { other: RAPIER.RigidBody; depth: number; nx: number; nz: number }>();
  for (let i = 0; i < body.numColliders(); i++) {
    const own = body.collider(i);
    world.contactPairsWith(own, (other) => {
      const ob = other.parent();
      if (!ob || ob.isFixed() || ob.handle === body.handle || other.isSensor() || skip?.(ob)) return;
      world.contactPair(own, other, (m, flipped) => {
        for (let k = 0; k < m.numContacts(); k++) {
          const depth = -m.contactDist(k);
          if (depth <= (deepest.get(ob.handle)?.depth ?? CLEAR.deep)) continue;
          // The manifold's normal points from its first collider to its second: from `own` to `other` unless flipped.
          const n = m.normal();
          deepest.set(ob.handle, { other: ob, depth, nx: flipped ? -n.x : n.x, nz: flipped ? -n.z : n.z });
        }
      });
    });
  }
  let moved = false;
  for (const { other, depth, nx, nz } of deepest.values()) {
    const flat = hypot2(nx, nz);
    if (flat < 0.3) continue;
    const [ux, uz] = [nx / flat, nz / flat];
    const share = other.isDynamic() ? 0.5 : 1;
    const out = (depth - CLEAR.keep) * share;
    move(body, -ux * out, -uz * out);
    if (other.isDynamic()) move(other, ux * out, uz * out);
    // Closing in on each other still: both at the speed they'd share by weight.
    const [v, o] = [body.linvel(), other.linvel()];
    const [mine, theirs] = [v.x * ux + v.z * uz, o.x * ux + o.z * uz];
    if (mine > theirs) {
      const [m, k] = [body.mass(), other.isDynamic() ? other.mass() : Infinity];
      const shared = k === Infinity ? theirs : (mine * m + theirs * k) / (m + k);
      body.setLinvel({ x: v.x + ux * (shared - mine), y: v.y, z: v.z + uz * (shared - mine) }, true);
      if (k !== Infinity) other.setLinvel({ x: o.x + ux * (shared - theirs), y: o.y, z: o.z + uz * (shared - theirs) }, true);
    }
    moved = true;
  }
  return moved;
}

/** Moves a body over the ground (m, three.js x and z). */
function move(b: RAPIER.RigidBody, dx: number, dz: number) {
  const t = b.translation();
  b.setTranslation({ x: t.x + dx, y: t.y, z: t.z + dz }, true);
}
