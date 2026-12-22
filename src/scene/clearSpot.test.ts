/**
 * Keeping cars out of each other (clearSpot.ts) in the real physics engine: a car stuck in
 * another is pushed out, and a car at speed goes through props the way the solver knocks
 * them, instead of being stopped dead by the push.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { PARKED_BODY, TRAFFIC_BODY } from '../car/parked';
import { copBody, notACar, separate } from './clearSpot';

beforeAll(async () => {
  await RAPIER.init();
});

const DT = 1 / 60;

function world() {
  const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  w.integrationParameters.dt = DT;
  w.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.3, 0).setFriction(0.8));
  return w;
}

/** A car-sized box (the player's car, a parked car) on the ground at `z`, facing +z. */
function carBox(w: RAPIER.World, z: number, userData?: string) {
  const b = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.25, z).setCcdEnabled(true));
  w.createCollider(RAPIER.ColliderDesc.cuboid(0.92, 0.55, 2.2).setTranslation(0, 0.55, 0).setMass(1100).setFriction(0.3), b);
  if (userData) b.userData = userData;
  return b;
}

const noCops = copBody(new Set());

describe('separate, cars only', () => {
  it('skips props and debris, not traffic, parked cars or cops', () => {
    const w = world();
    const prop = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic());
    w.createCollider(RAPIER.ColliderDesc.cuboid(0.2, 0.2, 0.2), prop);
    const parked = carBox(w, 10, PARKED_BODY);
    const traffic = carBox(w, 20, TRAFFIC_BODY);
    const cop = carBox(w, 30);
    const skip = notACar(copBody(new Set([cop.collider(0).handle])));
    expect([prop, parked, traffic, cop].map(skip)).toEqual([true, false, false, false]);
  });

  it("shares the speed two cars close in at by their weights, instead of stopping both dead", () => {
    const w = world();
    const car = carBox(w, 0);
    const parked = carBox(w, 4, PARKED_BODY);
    car.setLinvel({ x: 0, y: 0, z: 25 }, true);
    // One step to find the contact, 40 cm in; then it's pushed out.
    w.step();
    car.setLinvel({ x: 0, y: 0, z: 25 }, true);
    parked.setLinvel({ x: 0, y: 0, z: 0 }, true);
    expect(separate(w, car, notACar(noCops))).toBe(true);
    expect(car.linvel().z).toBeCloseTo(12.5, 0);
    expect(parked.linvel().z).toBeCloseTo(12.5, 0);
  });

  it('lets a car at 80 km/h knock a prop aside instead of stopping it dead', () => {
    const w = world();
    const car = carBox(w, 0);
    const speed = 22;
    const prop = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0.6, 0.2, 2.6 + speed * 0.5));
    w.createCollider(RAPIER.ColliderDesc.cuboid(0.9, 0.4, 0.4).setTranslation(0, 0.41, 0).setMass(180).setFriction(0.7), prop);
    prop.sleep();
    car.setLinvel({ x: 0, y: 0, z: speed }, true);
    let lowest = Infinity;
    for (let i = 0; i < 90; i++) {
      separate(w, car, notACar(noCops));
      w.step();
      const v = car.linvel();
      lowest = Math.min(lowest, Math.hypot(v.x, v.z));
    }
    expect(lowest).toBeGreaterThan(6);
    expect(prop.translation().z).toBeGreaterThan(2.6 + speed * 0.5 + 1);
  });

  it('still pushes a car out of a parked car it is stuck in', () => {
    const w = world();
    const car = carBox(w, 0);
    const parked = carBox(w, 3.6, PARKED_BODY); // 0.8 m inside each other, both still
    let moved = false;
    for (let i = 0; i < 2; i++) {
      moved = separate(w, car, notACar(noCops)) || moved;
      w.step();
    }
    expect(moved).toBe(true);
    expect(parked.translation().z - car.translation().z).toBeGreaterThan(4.3);
  });
});
