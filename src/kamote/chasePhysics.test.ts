/**
 * A chase's cop in the real physics engine (flat ground, same setup as car/vehicle.test.ts):
 * the Patrol Sedan, driven by pursuit.ts, pulls up behind a stopped Sedan close enough to
 * bust it, without ramming it.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DriveInput } from '../car/controls';
import { COPS } from '../car/cops';
import { headingOfDirection } from '../car/spawn';
import { SEDAN, type CarSpec } from '../car/spec';
import { chassisCollider, newDriveState, setupWheels, stepVehicle } from '../car/vehicle';
import { CHASE } from './chase';
import { pursue } from './ai/brain';
import { newDriver } from './ai/driver';

const DT = 1 / 60;

beforeAll(async () => {
  await RAPIER.init();
});

function addCar(world: RAPIER.World, spec: CarSpec, z: number) {
  const t = spec.tuning;
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.4, z).setAngularDamping(t.angularDamping).setLinearDamping(t.linearDamping).setCcdEnabled(true).setCanSleep(false));
  world.createCollider(chassisCollider(RAPIER, spec), body);
  const vc = world.createVehicleController(body);
  setupWheels(vc, spec);
  return { spec, body, vc, state: newDriveState() };
}

/** Map pose of a body: three.js z is map -y; the map heading from its forward (+z) axis. */
function pose(body: RAPIER.RigidBody, speed: number) {
  const t = body.translation();
  const r = body.rotation();
  return { p: [t.x, -t.z] as [number, number], heading: headingOfDirection(2 * (r.x * r.z + r.w * r.y), 1 - 2 * (r.x * r.x + r.y * r.y)), speed };
}

describe('a chase in Rapier', () => {
  it('the cop pulls up behind a stopped car, close enough to bust it, without ramming it', () => {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.createCollider(RAPIER.ColliderDesc.cuboid(5000, 0.5, 5000).setTranslation(0, -0.3, 0));
    const player = addCar(world, SEDAN, 60);
    const cop = addCar(world, COPS['patrol-sedan'], 0);
    const driver = newDriver();
    const input: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    const hold: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };
    let closest = Infinity;
    for (let i = 0; i < 20 * 60; i++) {
      const c = pose(cop.body, cop.vc.currentVehicleSpeed());
      const p = pose(player.body, player.vc.currentVehicleSpeed());
      pursue(driver, c, p, true, cop.spec.tuning.topSpeed, DT, input);
      stepVehicle(cop.vc, cop.body, cop.spec, cop.state, input, DT, false);
      stepVehicle(player.vc, player.body, player.spec, player.state, hold, DT);
      world.step();
      if (i > 60) closest = Math.min(closest, Math.hypot(c.p[0] - p.p[0], c.p[1] - p.p[1]));
    }
    const c = cop.body.translation();
    const p = player.body.translation();
    const distance = Math.hypot(c.x - p.x, c.z - p.z);
    expect(distance).toBeLessThan(CHASE.bustNear);
    expect(closest).toBeGreaterThan(COPS['patrol-sedan'].halfExtents[2] + SEDAN.halfExtents[2]); // the boxes never touched
    expect(Math.abs(cop.vc.currentVehicleSpeed())).toBeLessThan(1);
    expect(Math.abs(p.z - 60)).toBeLessThan(0.5); // the player wasn't shoved
  });
});
