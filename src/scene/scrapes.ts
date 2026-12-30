/** Where a car's body scrapes along something hard (carFx.ts): walls and anything else that stands still, and other cars. */
import type RAPIER from '@dimforge/rapier3d-compat';
import type { Scrape } from './carFx';

/** Lighter things than this (kg) are props (signs, bins, lamps, barriers): they spark when they're hit, not all the way along. The lightest ones (cones) don't. */
const HEAVY = 400;
const LIGHTEST = 10;
/** A contact leaning more than this is the ground or a curb's top, not a wall. */
const FLAT = 0.6;

/** The last step's touches of body `b` (made of `colliders`), one for each thing it touches, into `out`. */
export function scrapesOf(world: RAPIER.World, b: RAPIER.RigidBody, colliders: readonly RAPIER.Collider[], out: Scrape[]): Scrape[] {
  out.length = 0;
  const [v, w, c] = [b.linvel(), b.angvel(), b.worldCom()];
  const q = b.rotation();
  const going = Math.hypot(v.x, v.z);
  // The car's left (its +x), flat.
  const [lx, lz] = [1 - 2 * (q.y * q.y + q.z * q.z), 2 * (q.x * q.z - q.w * q.y)];
  for (const own of colliders) {
    world.contactPairsWith(own, (other) => {
      const o = other.parent();
      if (o === b) return;
      const still = !o || o.isFixed();
      const prop = !still && o.mass() < HEAVY;
      if (prop && o.mass() < LIGHTEST) return;
      let [x, y, z, nx, nz, n] = [0, 0, 0, 0, 0, 0];
      let [ahead, sx, sy, sz] = [-Infinity, 0, 0, 0];
      world.contactPair(own, other, (m, flipped) => {
        const a = m.normal();
        if (Math.abs(a.y) > FLAT) return;
        const way = flipped ? 1 : -1;
        for (let k = 0; k < m.numSolverContacts(); k++) {
          const p = m.solverContactPoint(k);
          if (!p) continue;
          [x, y, z, nx, nz, n] = [x + p.x, y + p.y, z + p.z, nx + way * a.x, nz + way * a.z, n + 1];
          const f = p.x * v.x + p.z * v.z;
          if (f > ahead) [ahead, sx, sy, sz] = [f, p.x, p.y, p.z];
        }
      });
      const l = Math.hypot(nx, nz);
      if (!n || l < 1e-6) return;
      [x, y, z, nx, nz] = [x / n, y / n, z / n, nx / l, nz / l];
      // How fast that point of the car goes past the other thing, along it.
      const u = still ? null : o.linvel();
      const rvx = v.x + w.y * (z - c.z) - w.z * (y - c.y) - (u?.x ?? 0);
      const rvz = v.z + w.x * (y - c.y) - w.y * (x - c.x) - (u?.z ?? 0);
      const into = rvx * nx + rvz * nz;
      out.push({ x, y, z, nx, nz, vx: rvx - into * nx, vz: rvz - into * nz, ox: u?.x ?? 0, oz: u?.z ?? 0, going, sx, sy, sz, wall: still, prop: prop ? o.handle : null, left: (x - c.x) * lx + (z - c.z) * lz > 0 });
    });
  }
  return out;
}
