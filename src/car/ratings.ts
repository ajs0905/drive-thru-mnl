/**
 * A car's four bars in the Showroom, out of 10, worked out from its tuning (spec.ts) so
 * they can't drift from how it drives: power for its weight, top speed, how quickly and
 * firmly it turns, and how hard its tires can brake.
 */
import type { CarSpec } from './spec';

export interface Rating {
  name: string;
  value: number;
}

const score = (n: number) => Math.max(1, Math.min(10, Math.round(n)));

export function ratings({ mass, tuning: t }: CarSpec): Rating[] {
  const grip = t.frictionSlip * t.sideFriction;
  // How easily the tail stays out: the test car's 0.35 counts as none.
  const loose = Math.max(0, 0.35 - t.sustainGrip) * 12;
  return [
    { name: 'Acceleration', value: score((t.engineForce / mass - 3) * 1.43) },
    { name: 'Top speed', value: score((t.topSpeed * 3.6) / 22) },
    { name: 'Handling', value: score(grip * t.steerRate * 1.77 - loose) },
    { name: 'Brakes', value: score((t.frictionSlip - 0.7) * 7.7) },
  ];
}
