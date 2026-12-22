/**
 * A car's four bars in the Showroom, out of 10, worked out from how it drives
 * (physics/handling.ts) so they can't drift from it: its pull in second gear for its
 * weight, top speed, how hard its tires hold in a corner, and how hard it brakes.
 */
import type { Handling } from '../physics/handling';

export interface Rating {
  name: string;
  value: number;
}

const score = (n: number) => Math.max(1, Math.min(10, Math.round(n)));

/** The corner the tires are rated in (m/s, about 80 km/h: some of the grip is downforce). */
const CORNER = 22;

export function ratings({ mass, wheelRadius, engine, tires, aero, brakes }: Handling): Rating[] {
  const pull = (engine.torque * engine.final * engine.gears[1]) / wheelRadius / mass;
  const grip = (tires.front.grip + tires.rear.grip) / 2 + (aero.downforce * CORNER ** 2) / (mass * 9.81);
  return [
    { name: 'Acceleration', value: score(pull * 0.8 + 0.4) },
    { name: 'Top speed', value: score((engine.top * 3.6) / 22) },
    { name: 'Handling', value: score((grip - 0.55) * 10) },
    { name: 'Brakes', value: score(brakes.force / mass - 4.6) },
  ];
}
