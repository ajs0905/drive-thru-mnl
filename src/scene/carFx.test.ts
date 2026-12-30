import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { PLAYER_CAR_IDS } from '../car/playerCars';
import { PIPES } from '../car/nitro';
import { BACKFIRE, slideOf, type Scrape, type SlideInput } from './carFx';
import { scrapesOf } from './scrapes';

const ROLLING: SlideInput = { speed: 20, slip: 0, slowing: 0, brake: 0, front: false, contact: true, slipping: false, gas: 0, handbrake: false };
const slide = (w: Partial<SlideInput>) => slideOf({ ...ROLLING, ...w }, { mark: 0, smoke: 0 });

describe('tire marks and smoke', () => {
  it('leaves nothing on a normal drive', () => {
    for (const w of [{}, { gas: 1 }, { slip: 0.08 }, { brake: 0.4, slowing: 5 }]) expect(slide(w)).toEqual({ mark: 0, smoke: 0 });
  });

  it('marks and smokes in a drift, the back more than the front', () => {
    const back = slide({ slip: 0.5 });
    const front = slide({ slip: -0.5, front: true });
    expect(back.mark).toBeGreaterThan(0.9);
    expect(back.smoke).toBeGreaterThan(0.9);
    expect(front.mark).toBeLessThan(back.mark / 2);
    expect(front.smoke).toBeLessThan(back.smoke / 2);
  });

  it('leaves dark lines turning hard, and a wisp of smoke off the back in the hardest turns', () => {
    const corner = slide({ speed: 17, turning: 24 });
    expect(corner.mark).toBeGreaterThan(0.7);
    expect(corner.smoke).toBeLessThan(0.05);
    const hardest = slide({ speed: 25, turning: 32 });
    expect(hardest.smoke).toBeGreaterThan(0.25);
    expect(hardest.smoke).toBeLessThan(0.45);
    expect(slide({ speed: 25, turning: 32, front: true }).smoke).toBe(0);
    // Not in an easy turn, nor a slow one.
    expect(slide({ speed: 25, turning: 12 }).mark).toBe(0);
    expect(slide({ speed: 8, turning: 24 }).mark).toBe(0);
  });

  it('marks for hard braking and the handbrake', () => {
    expect(slide({ brake: 1, slowing: 11, front: true }).mark).toBeGreaterThan(0.6);
    expect(slide({ handbrake: true }).mark).toBeGreaterThan(0.6);
    expect(slide({ handbrake: true, front: true }).mark).toBe(0);
  });

  it("doesn't take a crash for braking", () => {
    expect(slide({ slowing: 60 })).toEqual({ mark: 0, smoke: 0 });
  });

  it('marks where a tire spins away from a stop, on the gas only', () => {
    expect(slide({ speed: 5, slipping: true, gas: 1 }).mark).toBeGreaterThan(0.7);
    expect(slide({ speed: 5, slipping: true })).toEqual({ mark: 0, smoke: 0 });
    expect(slide({ speed: 25, slipping: true, gas: 1 }).mark).toBe(0);
  });

  it('leaves nothing in the air or standing still', () => {
    expect(slide({ slip: 0.5, contact: false })).toEqual({ mark: 0, smoke: 0 });
    expect(slide({ slip: 0.5, speed: 1 })).toEqual({ mark: 0, smoke: 0 });
  });
});

describe('backfire', () => {
  it('only goes to cars whose pipes are known', () => {
    for (const id of Object.keys(BACKFIRE)) {
      expect(PLAYER_CAR_IDS).toContain(id);
      expect(PIPES[id as keyof typeof PIPES]?.length).toBeGreaterThan(0);
    }
  });
});

describe('scrapes', () => {
  beforeAll(async () => {
    await RAPIER.init();
  });

  /** A 2 x 4 m box going north (+z) at 20 m/s next to something on its left (+x), pushed into it. */
  function rub(next: (world: RAPIER.World) => void, vx = 1.5): Scrape[] {
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = 1 / 60;
    world.createCollider(RAPIER.ColliderDesc.cuboid(200, 0.5, 200).setTranslation(0, -0.5, 0).setFriction(0));
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.5, 0).setLinvel(vx, 0, 20));
    const own = world.createCollider(RAPIER.ColliderDesc.cuboid(1, 0.5, 2).setMass(1200).setFriction(0), body);
    next(world);
    const out: Scrape[] = [];
    for (let i = 0; i < 12; i++) {
      world.step();
      if (scrapesOf(world, body, [own], out).length) break;
    }
    const seen = out.map((t) => ({ ...t }));
    world.free();
    return seen;
  }

  it('finds a wall: where, which side, how fast along it', () => {
    const [t, ...more] = rub((w) => void w.createCollider(RAPIER.ColliderDesc.cuboid(0.5, 2, 100).setTranslation(1.55, 2, 0)));
    expect(more).toEqual([]);
    expect(t.wall).toBe(true);
    expect(t.left).toBe(true);
    expect(t.x).toBeCloseTo(1.05, 1);
    expect(t.nx).toBeCloseTo(-1, 2);
    expect(t.vz).toBeCloseTo(20, 0);
    expect(Math.abs(t.vx)).toBeLessThan(0.1);
    // It sparks from the front of what touches.
    expect(t.sz).toBeGreaterThan(t.z);
  });

  const beside = (mass: number, vz: number) => (w: RAPIER.World) => {
    const b = w.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(2.05, 0.5, 0).setLinvel(0, 0, vz));
    w.createCollider(RAPIER.ColliderDesc.cuboid(1, 0.5, 2).setMass(mass).setFriction(0), b);
  };

  it('finds a car, and how it moves itself', () => {
    const [t] = rub(beside(1200, 18));
    expect(t.wall).toBe(false);
    expect(t.vz).toBeCloseTo(2, 0);
    expect(t.oz).toBeCloseTo(18, 0);
    expect(t.going).toBeGreaterThan(19);
  });

  it('finds a prop it knocks into, to spark once, and leaves out cones and the road', () => {
    const [t] = rub(beside(30, 0));
    expect(t.prop).not.toBeNull();
    expect(t.wall).toBe(false);
    expect(t.going).toBeGreaterThan(15);
    expect(rub(beside(1200, 18))[0].prop).toBeNull();
    expect(rub(beside(4, 0))).toEqual([]);
    expect(rub(() => {})).toEqual([]);
  });
});
