/**
 * The player's cars, the ones in the CARS tab (game/cars.ts): three of IceMaan's free low
 * poly cars, converted by tools/cars/build.py (public/models/cars). Sizes, wheel spots and
 * the reverse lamps are measured from the model files (tests/playerModels.test.ts checks
 * they still match).
 *
 * Heights are in the car's frame, where the models are drawn as the cars sit at rest: the
 * springs give by `restLift` under the weight, so the ground is that far above the origin
 * (tools/cars/build.py SAG) and `wheelY` is the wheel radius (springs unloaded).
 *
 * The handling starts from the Sedan's (car/spec.ts, the test car the drive physics was
 * tuned on). Engine force stays about as close to what the rear tires can take as the
 * Sedan's (drive force per rear wheel over frictionSlip x a quarter of the weight, about
 * 1.05 to 1.15, see car/cops.ts); brakes, reverse and the handbrake scale with mass.
 *
 * - Hot Hatch (the free starter): about the Sedan's pace, lighter and quicker to turn.
 * - Compact Coupe: faster, with a looser rear that swings out on the throttle.
 * - Supercar: the fastest, low and planted, about an Interceptor's top speed.
 */
import { SEDAN, type CarSpec, type Tuning, type WheelSpec } from './spec';

export type PlayerCarId = 'hot-hatch' | 'compact-coupe' | 'supercar';

/** Wheel centers from the model: track half widths and axles (z), front and rear. */
function wheels(front: [number, number], rear: [number, number]): WheelSpec[] {
  return [
    { name: 'wheelFL', x: front[0], z: front[1], front: true },
    { name: 'wheelFR', x: -front[0], z: front[1], front: true },
    { name: 'wheelRL', x: rear[0], z: rear[1], front: false },
    { name: 'wheelRR', x: -rear[0], z: rear[1], front: false },
  ];
}

/**
 * A player car's spec. The chassis box runs from `bottom` to `top` (m, in the car's frame:
 * from about the middle of the wheels to the bottom of the windows), a bit inside the body
 * like the Sedan's; the cabin box covers the glass up to the roof, so nothing ends up on it.
 */
function player(
  id: PlayerCarId,
  size: { halfWidth: number; halfLength: number; bottom: number; top: number },
  car: Omit<CarSpec, 'id' | 'model' | 'halfExtents' | 'colliderY' | 'wheelY' | 'tuning'>,
  tuning: Partial<Tuning>,
): CarSpec {
  const scale = car.mass / SEDAN.mass;
  const base = SEDAN.tuning;
  return {
    id,
    model: `models/cars/${id}.glb`,
    ...car,
    halfExtents: [size.halfWidth, (size.top - size.bottom) / 2, size.halfLength],
    colliderY: (size.top + size.bottom) / 2,
    wheelY: car.wheelRadius,
    tuning: {
      ...base,
      reverseForce: Math.round(base.reverseForce * scale),
      brake: Math.round(base.brake * scale),
      handbrake: Math.round(base.handbrake * scale),
      ...tuning,
    },
  };
}

export const PLAYER_CARS: Record<PlayerCarId, CarSpec> = {
  'hot-hatch': player(
    'hot-hatch',
    { halfWidth: 0.83, halfLength: 2.07, bottom: 0.44, top: 1.01 },
    {
      mass: 1100,
      cabin: { halfExtents: [0.72, 0.29, 1.5], y: 1.3, z: -0.45 },
      centerOfMassY: 0.47,
      wheelRadius: 0.312,
      wheels: wheels([0.7035, 1.2322], [0.7068, -1.3676]),
      reverseLamp: [0.431, 0.831, -2.02],
    },
    { engineForce: 7700, topSpeed: 38, frictionSlip: 1.35, steerRate: 2.4, upshift: [8, 15, 22, 30] },
  ),
  'compact-coupe': player(
    'compact-coupe',
    { halfWidth: 0.83, halfLength: 2.07, bottom: 0.44, top: 0.96 },
    {
      mass: 1250,
      cabin: { halfExtents: [0.7, 0.27, 1.4], y: 1.23, z: -0.47 },
      centerOfMassY: 0.47,
      wheelRadius: 0.312,
      wheels: wheels([0.7075, 1.3565], [0.7175, -1.3541]),
      reverseLamp: [0.328, 0.771, -2.015],
    },
    { engineForce: 9200, topSpeed: 44, frictionSlip: 1.35, sustainGrip: 0.3, driftYaw: 2.0, driftPush: 6, upshift: [9, 17, 25, 34] },
  ),
  supercar: player(
    'supercar',
    { halfWidth: 0.85, halfLength: 2.14, bottom: 0.45, top: 0.9 },
    {
      mass: 1450,
      cabin: { halfExtents: [0.72, 0.22, 1.43], y: 1.12, z: -0.17 },
      centerOfMassY: 0.44,
      wheelRadius: 0.325,
      wheels: wheels([0.7256, 1.2418], [0.7103, -1.3849]),
      reverseLamp: [0.241, 0.807, -2.12],
    },
    { engineForce: 12500, topSpeed: 52, frictionSlip: 1.6, sideFriction: 1.15, steerRate: 2.5, downforce: 3, upshift: [10, 19, 28, 37, 45] },
  ),
};

export const PLAYER_CAR_IDS = Object.keys(PLAYER_CARS) as PlayerCarId[];

/** The starter, and what an unknown id drives. */
export const STARTER: PlayerCarId = 'hot-hatch';

/** The spec of the player's car with this id (the save's `car`), the starter for anything else. */
export function playerSpec(id: string | null | undefined): CarSpec {
  return id && Object.hasOwn(PLAYER_CARS, id) ? PLAYER_CARS[id as PlayerCarId] : PLAYER_CARS[STARTER];
}
