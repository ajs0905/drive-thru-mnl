/**
 * The cops' hits on the new car physics: what a strike (kamote/tactics.ts `PUSH`) adds to
 * the cars' own weights and speeds. A push where the cop touches the player's car, not a
 * spin or a shove set on it: into the rear corner it swings the tail out and the car turns
 * round its front, into the doors it goes sideways. While it's being turned its assists let
 * go for a moment (physics/car.ts `knocked`), then hold again, so countersteering catches
 * it. The player into a cop's rear corner turns the cop round too, by the hit alone.
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import type { MoveName } from '../kamote/ai/moves';
import { PUSH, pushAt } from '../kamote/tactics';
import { knockedAbout } from '../physics/playerCar';
import { rollPush } from './takedownBodies';

/** A body's nose and left on the ground (three.js x, z; length 1). */
function axes(b: RAPIER.RigidBody): { fx: number; fz: number; lx: number; lz: number } {
  const r = b.rotation();
  const [x, z] = [2 * (r.x * r.z + r.w * r.y), 1 - 2 * (r.x * r.x + r.y * r.y)];
  const l = Math.hypot(x, z) || 1;
  const [fx, fz] = [x / l, z / l];
  return { fx, fz, lx: fz, lz: -fx };
}

/** Where along `b` (m ahead of its middle) `other` is touching it (the middle of the last step's contacts), or null. */
export function touchAlong(world: RAPIER.World, b: RAPIER.RigidBody, other: RAPIER.RigidBody): number | null {
  const [t, a] = [b.translation(), axes(b)];
  let [sum, n] = [0, 0];
  for (let i = 0; i < b.numColliders(); i++) {
    for (let j = 0; j < other.numColliders(); j++) {
      world.contactPair(b.collider(i), other.collider(j), (m) => {
        for (let k = 0; k < m.numSolverContacts(); k++) {
          const p = m.solverContactPoint(k);
          if (!p) continue;
          sum += (p.x - t.x) * a.fx + (p.z - t.z) * a.fz;
          n++;
        }
      });
    }
  }
  return n > 0 ? sum / n : null;
}

/** Pushes `b` at its center of mass's height, `along` m ahead of its middle: `ahead` and `left` m/s of its own weight. */
function pushCar(b: RAPIER.RigidBody, along: number, ahead: number, left: number) {
  const [t, c, a, m] = [b.translation(), b.worldCom(), axes(b), b.mass()];
  b.applyImpulseAtPoint({ x: (a.fx * ahead + a.lx * left) * m, y: 0, z: (a.fz * ahead + a.lz * left) * m }, { x: t.x + a.fx * along, y: c.y, z: t.z + a.fz * along }, true);
}

/** A cop's strike landing: `side`, the side of the player's car the cop is on (+1 its left), at alert `level`. */
export function landStrike(world: RAPIER.World, cop: RAPIER.RigidBody, player: RAPIER.RigidBody, move: MoveName, side: number, level: number) {
  const at = touchAlong(world, player, cop) ?? 0;
  if (move === 'pit') {
    // Where it touches, but at least a little behind the middle: a PIT always turns the car.
    pushCar(player, Math.min(at, PUSH.pit.behind), 0, -side * pushAt(PUSH.pit.push, level));
    knockedAbout(player, pushAt(PUSH.pit.loose, level));
  } else if (move === 'ram') {
    pushCar(player, at * PUSH.ram.share, 0, -side * pushAt(PUSH.ram.push, level));
    rollPush(player, side * pushAt(PUSH.ram.roll, level));
  } else if (move === 'swipe') pushCar(player, at * PUSH.swipe.share, 0, -side * pushAt(PUSH.swipe.push, level));
  else if (move === 'shunt') pushCar(player, PUSH.shunt.at, pushAt(PUSH.shunt.push, level), -side * pushAt(PUSH.shunt.aside, level));
}

/** The player's car just hit a cop: into its rear corner, the hit turns the cop round, its assists letting go for a moment. */
export function playerHitsCop(world: RAPIER.World, player: RAPIER.RigidBody, cop: RAPIER.RigidBody) {
  const at = touchAlong(world, cop, player);
  if (at === null || at > PUSH.corner.behind) return;
  const [a, t, p] = [axes(cop), cop.translation(), player.translation()];
  const left = (p.x - t.x) * a.lx + (p.z - t.z) * a.lz;
  const along = (p.x - t.x) * a.fx + (p.z - t.z) * a.fz;
  // From beside it, not from right behind.
  if (Math.abs(left) < PUSH.corner.aside * Math.abs(along)) return;
  knockedAbout(cop, PUSH.corner.loose);
}
