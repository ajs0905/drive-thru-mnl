import { describe, expect, it } from 'vitest';
import { ARCH_ROOM, seatBody, type TuckedWheel } from './archRoom';
import { PLAYER_CARS, type PlayerCarId } from './playerCars';

const wheelsOf = (id: PlayerCarId, up: (front: boolean, left: boolean) => number): TuckedWheel[] => PLAYER_CARS[id].wheels.map((w) => ({ x: w.x, z: w.z, front: w.front, up: up(w.front, w.x > 0) }));

describe('room for the wheels in the arches', () => {
  it('leaves the body alone while everything fits', () => {
    expect(seatBody(ARCH_ROOM.hypercar, wheelsOf('hypercar', () => 0), 0.005, 0.01)).toEqual({ pitch: 0.005, roll: 0.01, up: 0 });
    expect(seatBody(undefined, wheelsOf('hypercar', () => 0.2), 0.06, 0)).toEqual({ pitch: 0.06, roll: 0, up: 0 });
  });

  it('never lets a wheel up through the body, however hard the nose goes down', () => {
    for (const id of Object.keys(PLAYER_CARS) as PlayerCarId[]) {
      for (const up of [0, 0.04, 0.1, 0.2])
        for (const pitch of [-0.0675, 0, 0.0675])
          for (const roll of [-0.09, 0, 0.09]) {
            const wheels = wheelsOf(id, (front) => (front ? up : up / 2));
            const b = seatBody(ARCH_ROOM[id], wheels, pitch, roll);
            for (const w of wheels) expect(w.up + w.z * b.pitch - w.x * b.roll - b.up, id).toBeLessThanOrEqual(ARCH_ROOM[id][w.front ? 0 : 1] + 1e-9);
            expect(Math.abs(b.pitch)).toBeLessThanOrEqual(Math.abs(pitch));
            expect(b.up).toBeLessThan(0.3);
          }
    }
  });
});
