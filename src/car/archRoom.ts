/**
 * Room for the wheels in the arches: how far each player's car's front and rear wheels can come up into
 * the body (m) before the tire shows through the hood or a fender, at any steering, measured on the
 * models. A hard landing, braking or a crash push the nose down further than that:
 * then the drawn body leans less, and what's still too much lifts it off its wheels, which stay on the
 * road (`seatBody`). For looks only: the physics body stays where it is. Pure.
 */
import type { PlayerCarId } from './playerCars';

/** Front and rear (m). */
export const ARCH_ROOM: Record<PlayerCarId, [number, number]> = {
  'hot-hatch': [0.13, 0.18],
  jeepney: [0.18, 0.28],
  'fb-van': [0.2, 0.3],
  'compact-coupe': [0.055, 0.07],
  'sports-coupe': [0.072, 0.18],
  'muscle-car': [0.2, 0.3],
  supercar: [0.025, 0.23],
  hypercar: [0.045, 0.14],
};

/** The lean keeps at least this share of itself; past that the body goes up instead. */
export const KEEP_LEAN = 0.5;

/** A wheel in the car's frame: left and ahead (m), and how far it's up from where it stands at rest (m). */
export interface TuckedWheel {
  x: number;
  z: number;
  front: boolean;
  up: number;
}

/** How to draw the body with its wheels where they are: its pitch and roll (car/bodyMotion.ts), and how far up (m). */
export function seatBody(room: readonly [number, number] | undefined, wheels: readonly TuckedWheel[], pitch: number, roll: number): { pitch: number; roll: number; up: number } {
  if (!room) return { pitch, roll, up: 0 };
  let share = 1;
  for (const w of wheels) {
    const down = w.z * pitch - w.x * roll;
    const left = room[w.front ? 0 : 1] - w.up;
    if (down > 0 && down > left) share = Math.min(share, Math.max(KEEP_LEAN, left / down));
  }
  let up = 0;
  for (const w of wheels) up = Math.max(up, w.up + (w.z * pitch - w.x * roll) * share - room[w.front ? 0 : 1]);
  return { pitch: pitch * share, roll: roll * share, up };
}
