/** The walls that stop a car's headlights, and the shade it's in, in a real physics world. */
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { BEAM_SIDE, CarSurroundings } from './carSurroundings';
import { setLook } from './look';
import { mixLooks } from './looks';

beforeAll(() => RAPIER.init());

/** A city of one wall 8 m ahead (+z) of a car at the origin, `tall` m high. */
function city(tall: number) {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const wall = world.createCollider(RAPIER.ColliderDesc.cuboid(50, tall, 0.1).setTranslation(0, 0, 8.1));
  world.step();
  return { current: wall };
}
const look = (walls: { current: RAPIER.Collider }, dir: [number, number], shade = false) => {
  const around = new CarSurroundings();
  for (let i = 0; i < 120; i++) around.update(RAPIER, walls, 0, 0, 0, dir[0], dir[1], 2, true, shade, 1 / 60);
  return around;
};

describe('the walls round a car', () => {
  it('stop its headlights: one over the distance from the bumper, the same all across a wall it faces', () => {
    const { walls } = look(city(5), [0, 1]);
    for (const w of walls) expect(1 / w).toBeCloseTo(6, 1);
  });

  it('are nearer on the side it turns toward them', () => {
    const a = Math.PI / 4;
    const { walls } = look(city(5), [Math.sin(a), Math.cos(a)]);
    // Turned toward +x: its left (+x turned back, -z) points along the wall away from it, its right at the wall... by the plane's own sums.
    const k = (side: number) => (Math.cos(a) - Math.sin(a) * side) / (8 - 2 * Math.cos(a));
    expect(walls[0]).toBeCloseTo(k(BEAM_SIDE), 1);
    expect(walls[1]).toBeCloseTo(k(0), 1);
    expect(walls[2]).toBeCloseTo(k(-BEAM_SIDE), 1);
  });

  it('leave the light alone with nothing ahead', () => {
    expect(look(city(5), [0, -1]).walls).toEqual([0, 0, 0]);
  });

  it('shade it when they stand between it and the sun, only where buildings throw shadows', () => {
    setLook(mixLooks({ from: 'day', to: 'day', t: 0 }));
    const behind = new RAPIER.World({ x: 0, y: 0, z: 0 });
    const block = { current: behind.createCollider(RAPIER.ColliderDesc.cuboid(400, 200, 400).setTranslation(-430, 0, 0)) };
    behind.step();
    expect(look(block, [0, 1], true).sun).toBeLessThan(0.01);
    expect(look(block, [0, 1], false).sun).toBe(1);
  });
});
