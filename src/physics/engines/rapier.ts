/**
 * The car model on Rapier: the test track's whole world (`rapierWorld`), and a car body's
 * colliders and wheel rays on any Rapier body (`carOnBody`, what the game uses for the
 * player's car). Rapier is passed in, so this runs in the browser and in Node (tests, the
 * headless measurements).
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import type { WheelHit } from '../car';
import { bodyBoxes } from '../handling';
import { put, putSub, spare, type Vec3 } from '../vec';
import { boxQuat, type Body, type BoxDef, type CarBody, type CarBodyDef, type LooseDef, type PhysWorld } from '../world';

type Rapier = typeof RAPIER;

function bodyOf(b: RAPIER.RigidBody): Body {
  return {
    position: () => b.translation(),
    rotation: () => b.rotation(),
    linvel: () => b.linvel(),
    angvel: () => b.angvel(),
    applyImpulse: (j, at) => b.applyImpulseAtPoint(j, at, true),
    applyTorqueImpulse: (t) => b.applyTorqueImpulse(t, true),
    setPose: (p, q) => {
      b.setTranslation(p, true);
      b.setRotation(q, true);
    },
    setVelocity: (v, w) => {
      b.setLinvel(v, true);
      b.setAngvel(w, true);
    },
  };
}

export function rapierWorld(R: Rapier): PhysWorld {
  const world = new R.World({ x: 0, y: -9.81, z: 0 });
  const box = (d: BoxDef) =>
    R.ColliderDesc.cuboid(d.half.x, d.half.y, d.half.z)
      .setFriction(d.friction ?? 0.6)
      .setRestitution(d.restitution ?? 0.05);
  return {
    engine: 'rapier',
    addFixed(d) {
      world.createCollider(box(d).setTranslation(d.center.x, d.center.y, d.center.z).setRotation(boxQuat(d.yaw, d.pitch)));
    },
    addLoose(d: LooseDef) {
      const b = world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(d.center.x, d.center.y, d.center.z)
          .setRotation(boxQuat(d.yaw, d.pitch))
          .setLinearDamping(d.damping?.[0] ?? 0.1)
          .setAngularDamping(d.damping?.[1] ?? 0.3)
          .setCcdEnabled(d.ccd ?? false),
      );
      world.createCollider(box(d).setMass(d.mass), b);
      if (d.asleep) b.sleep();
      return bodyOf(b);
    },
    addCar(def: CarBodyDef, at: Vec3, yaw: number): CarBody {
      const b = world.createRigidBody(
        R.RigidBodyDesc.dynamic()
          .setTranslation(at.x, at.y, at.z)
          .setRotation(boxQuat(yaw))
          .setLinearDamping(0)
          .setAngularDamping(0.05)
          .setCanSleep(false),
      );
      return carOnBody(R, world, b, def).body;
    },
    step(dt) {
      world.timestep = dt;
      world.step();
    },
    dispose() {
      world.free();
    },
  };
}

/**
 * A car meets what it's about to run into this far ahead of it at most (m, by how fast the
 * two close in): at 90 km/h it goes 42 cm in a step, so without it it's that deep inside
 * before anything pushes back. It also keeps the fastest cop (a good 400 km/h catching up)
 * from passing through a wall, so no car on the new physics has Rapier's own continuous
 * collision detection on: that took 85% of the engine's time in a chase.
 */
const PREDICT = 2.5;

/**
 * A car's body boxes (handling.ts `bodyBoxes`; the first carries the car's mass, the others
 * none) on a Rapier body, and the car model's view of it (`CarBody`): its wheel rays only
 * meet fixed, solid things (the ground, roads, decks, curbs; never another car, a prop or a
 * trigger). `colliders` to remove them again.
 */
export function carOnBody(R: Rapier, world: RAPIER.World, b: RAPIER.RigidBody, def: CarBodyDef): { body: CarBody; colliders: RAPIER.Collider[] } {
  const h = def.handling;
  const round = h.body.round;
  b.setSoftCcdPrediction(PREDICT);
  const colliders = bodyBoxes(h).map((box, i) => {
    const [x, y, z] = box.half;
    const r = Math.min(round, x * 0.9, y * 0.9, z * 0.9);
    const desc = R.ColliderDesc.roundCuboid(x - r, y - r, z - r, r)
      .setTranslation(box.center[0], box.center[1], box.center[2])
      .setFriction(0.3)
      .setRestitution(0.05);
    // The center of mass is given in the collider's own frame: the car's, less where the box sits.
    const com = { x: def.com.x - box.center[0], y: def.com.y - box.center[1], z: def.com.z - box.center[2] };
    if (i === 0) desc.setMassProperties(def.mass, com, { x: def.inertia[0], y: def.inertia[1], z: def.inertia[2] }, { x: 0, y: 0, z: 0, w: 1 });
    else desc.setDensity(0);
    return world.createCollider(desc, b);
  });
  const ray = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
  const along = spare();
  const flags = R.QueryFilterFlags.ONLY_FIXED | R.QueryFilterFlags.EXCLUDE_SENSORS;
  return {
    colliders,
    body: {
      ...bodyOf(b),
      com: () => b.worldCom(),
      castDown(from: Vec3, dir: Vec3, len: number, hit: WheelHit): WheelHit | null {
        ray.origin = from;
        ray.dir = dir;
        const met = world.castRayAndGetNormal(ray, len, true, flags);
        if (!met) return null;
        hit.distance = met.timeOfImpact;
        put(hit.normal, met.normal.x, met.normal.y, met.normal.z);
        return hit;
      },
      clear(from: Vec3, to: Vec3): boolean {
        ray.origin = from;
        ray.dir = putSub(along, to, from);
        return world.castRay(ray, 1, true, flags) === null;
      },
    },
  };
}
