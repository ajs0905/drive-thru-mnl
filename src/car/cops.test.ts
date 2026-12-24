/**
 * The cop cars' specs: their tuning follows their ratings, and in the real physics engine
 * (same setup as vehicle.test.ts) each one sits on its wheels, drives straight, stops,
 * corners without rolling over, and the faster-rated ones really are faster.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DriveInput } from './controls';
import { COP_IDS, COP_RATINGS, copById, COPS, lineupSpots, type CopId } from './cops';
import { PLAYER_CARS, STARTER } from './playerCars';
import { restLift, SEDAN, type CarSpec } from './spec';
import { chassisCollider, chassisInertia, newDriveState, setupWheels, stepVehicle } from './vehicle';

const DT = 1 / 60;

beforeAll(async () => {
  await RAPIER.init();
});

/** Pairs of cops where the first is rated higher than the second for `key`. */
function rankedPairs(key: 'speed' | 'grip' | 'ramming'): [CopId, CopId][] {
  return COP_IDS.flatMap((a) => COP_IDS.filter((b) => COP_RATINGS[a][key] > COP_RATINGS[b][key]).map((b): [CopId, CopId] => [a, b]));
}

describe('cop specs', () => {
  it('follow their ratings: faster ones have a higher top speed, grippier ones grip harder, harder hitters carry more momentum', () => {
    for (const [a, b] of rankedPairs('speed')) expect(COPS[a].tuning.topSpeed, `${a} > ${b}`).toBeGreaterThan(COPS[b].tuning.topSpeed);
    for (const [a, b] of rankedPairs('grip')) expect(COPS[a].tuning.frictionSlip, `${a} > ${b}`).toBeGreaterThan(COPS[b].tuning.frictionSlip);
    const momentum = (id: CopId) => COPS[id].mass * COPS[id].tuning.topSpeed;
    for (const [a, b] of rankedPairs('ramming')) expect(momentum(a), `${a} > ${b}`).toBeGreaterThan(momentum(b));
  });

  it("are all at least as quick as the Sedan and the player's starter, so the slowest cop can still keep up", () => {
    for (const id of COP_IDS) expect(COPS[id].tuning.topSpeed).toBeGreaterThanOrEqual(Math.max(SEDAN.tuning.topSpeed, PLAYER_CARS[STARTER].tuning.topSpeed));
  });

  it("don't push the rear tires much harder than the Sedan does (or they'd spin at every launch)", () => {
    const load = (s: CarSpec) => s.tuning.engineForce / 2 / (s.tuning.frictionSlip * (s.mass * 9.81) / 4);
    for (const id of COP_IDS) expect(load(COPS[id]), id).toBeLessThan(load(SEDAN) * 1.15);
  });

  it('brake about as hard as the Sedan for their weight', () => {
    for (const id of COP_IDS) {
      const s = COPS[id];
      expect(s.tuning.brake / s.mass).toBeCloseTo(SEDAN.tuning.brake / SEDAN.mass, 2);
      expect(s.tuning.handbrake / s.mass).toBeCloseTo(SEDAN.tuning.handbrake / SEDAN.mass, 2);
    }
  });

  it('have their mass low in the chassis, and turn harder than they roll', () => {
    for (const id of COP_IDS) {
      const s = COPS[id];
      const [ix, iy, iz] = chassisInertia(s);
      expect(iy, id).toBeGreaterThan(ix);
      expect(ix, id).toBeGreaterThan(iz);
      expect(s.centerOfMassY, id).toBeLessThan(s.colliderY);
      expect(s.colliderY - s.halfExtents[1], id).toBeGreaterThan(0.3); // chassis bottom clear of the road
    }
  });

  it('use their own models, with a far version, their own lamps and a light bar', () => {
    for (const id of COP_IDS) {
      expect(COPS[id].id).toBe(id);
      expect(COPS[id].model).toBe(`models/cops/${id}.glb`);
      expect(COPS[id].farModel).toBe(`models/cops/${id}-far.glb`);
      expect(COPS[id].sirens).toBe(true);
    }
    // All blue light bars tell the cars from level 3 on from the ones they share a body with.
    expect(COP_IDS.filter((id) => COPS[id].blueSirens)).toEqual(['highway-sedan', 'heavy-suv', 'ram-pickup', 'armored-truck']);
  });

  it('are found by id for ?drive=, and nothing else is', () => {
    expect(copById('highway-sedan')).toBe(COPS['highway-sedan']);
    expect(copById('heavy-suv')).toBe(COPS['heavy-suv']);
    for (const bad of [null, undefined, '', 'sedan', 'LIGHT-SUV', 'tuner', 'toString', '__proto__']) expect(copById(bad)).toBeNull();
  });

  it('line up one behind the other behind the start, facing the same way', () => {
    const yaw = Math.PI / 2; // facing +x
    const spots = lineupSpots(100, 50, yaw, 3, 10, 5);
    expect(spots.map(([x, z, y]) => [Math.round(x * 1000) / 1000, Math.round(z * 1000) / 1000, y])).toEqual([
      [90, 50, yaw],
      [85, 50, yaw],
      [80, 50, yaw],
    ]);
  });
});

function makeCop(spec: CarSpec, speed = 0) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
  world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.3, 0)); // ground top at 0.2, as in Drive.tsx
  const t = spec.tuning;
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.4, 0).setAngularDamping(t.angularDamping).setLinearDamping(t.linearDamping).setCcdEnabled(true).setCanSleep(false),
  );
  world.createCollider(chassisCollider(RAPIER, spec), body);
  const vc = world.createVehicleController(body);
  setupWheels(vc, spec);
  const car = { spec, world, body, vc, state: newDriveState(), maxTilt: 0, time: 0 };
  drive(car, {}, 1); // settle on the springs
  if (speed) {
    body.setLinvel({ x: 0, y: 0, z: speed }, true);
    car.state.lastVel = null; // a speed set from outside isn't a crash
  }
  return car;
}

type Cop = ReturnType<typeof makeCop>;

function drive(car: Cop, partial: Partial<DriveInput>, seconds: number) {
  const input: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false, ...partial };
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    stepVehicle(car.vc, car.body, car.spec, car.state, input, DT, false);
    car.world.step();
    car.time += DT;
    const r = car.body.rotation();
    const up = 1 - 2 * (r.x * r.x + r.z * r.z);
    car.maxTilt = Math.max(car.maxTilt, (Math.acos(Math.min(1, up)) * 180) / Math.PI);
  }
  return car.vc.currentVehicleSpeed();
}

describe.each(COP_IDS)('the %s in Rapier', (id) => {
  const spec = COPS[id];

  it('rests on all four wheels with the springs partly compressed, at its resting height', () => {
    const car = makeCop(spec);
    expect([0, 1, 2, 3].every((i) => car.vc.wheelIsInContact(i))).toBe(true);
    const len = car.vc.wheelSuspensionLength(0)!;
    expect(len).toBeGreaterThan(0.08);
    expect(len).toBeLessThan(spec.tuning.suspensionRest);
    expect(car.body.translation().y - 0.2).toBeCloseTo(restLift(spec), 1);
  });

  it('reaches 100 km/h within 10 seconds, in a straight line, and tops out under its top speed', () => {
    const car = makeCop(spec);
    let t100 = Infinity;
    for (let s = 0; s < 20 * 60 && t100 === Infinity; s++) if (drive(car, { throttle: 1 }, DT) >= 100 / 3.6) t100 = car.time - 1;
    expect(t100).toBeLessThan(10);
    expect(drive(car, { throttle: 1 }, 30)).toBeLessThan(spec.tuning.topSpeed);
    expect(Math.abs(car.body.translation().x)).toBeLessThan(1);
    expect(car.maxTilt).toBeLessThan(5);
  });

  it('stops from 90 km/h within 50 m', () => {
    const car = makeCop(spec, 25);
    const z0 = car.body.translation().z;
    while (car.body.linvel().z > 0.5 && car.time < 12) drive(car, { brake: 1 }, DT);
    expect(car.body.translation().z - z0).toBeLessThan(50);
  });

  it('corners hard at 90 km/h without rolling over', () => {
    const car = makeCop(spec, 25);
    drive(car, { throttle: 0.5, steer: 1 }, 3);
    expect(car.body.angvel().y).toBeGreaterThan(0); // turning left
    expect(car.maxTilt).toBeLessThan(20);
    const r = car.body.rotation();
    expect(1 - 2 * (r.x * r.x + r.z * r.z)).toBeGreaterThan(0.9); // still upright
  });
});

describe('cops in Rapier, against each other', () => {
  it('top out in the order of their speed ratings', () => {
    const top = Object.fromEntries(COP_IDS.map((id) => [id, drive(makeCop(COPS[id]), { throttle: 1 }, 40)])) as Record<CopId, number>;
    for (const [a, b] of rankedPairs('speed')) expect(top[a], `${a} (${top[a].toFixed(1)}) > ${b} (${top[b].toFixed(1)})`).toBeGreaterThan(top[b]);
  });
});
