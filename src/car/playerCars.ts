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
 * tuned on). Engine force is set against what the rear tires can take (drive force per rear
 * wheel over frictionSlip x a quarter of the weight, see car/cops.ts): under 1 pulls away
 * gently, about 1.1 is the Sedan's and the Supercar's hard launch. Brakes, reverse and the
 * handbrake scale with mass.
 *
 * - Hot Hatch (the free starter, unupgraded): slower than the Sedan (119 km/h) and gentle
 *   off the line, but light and quick to turn.
 * - Compact Coupe: quicker (144 km/h), with a looser rear that swings out on the throttle.
 * - Supercar: the fastest, low and planted, about an Interceptor's top speed (187 km/h).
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
    { halfWidth: 0.91, halfLength: 2.13, bottom: 0.46, top: 1.07 },
    {
      mass: 1100,
      cabin: { halfExtents: [0.79, 0.31, 1.55], y: 1.38, z: -0.47 },
      centerOfMassY: 0.5,
      wheelRadius: 0.3312,
      wheels: wheels([0.7806, 1.2701], [0.7842, -1.4097]),
      reverseLamp: [0.482, 0.879, -2.082],
    },
    { engineForce: 6400, topSpeed: 33, frictionSlip: 1.35, steerRate: 2.4, upshift: [7, 13, 19, 26] },
  ),
  'compact-coupe': player(
    'compact-coupe',
    { halfWidth: 0.91, halfLength: 2.14, bottom: 0.46, top: 1.02 },
    {
      mass: 1250,
      cabin: { halfExtents: [0.77, 0.28, 1.45], y: 1.3, z: -0.49 },
      centerOfMassY: 0.5,
      wheelRadius: 0.3312,
      wheels: wheels([0.7847, 1.3982], [0.7956, -1.3958]),
      reverseLamp: [0.369, 0.815, -2.076],
    },
    { engineForce: 8100, topSpeed: 40, frictionSlip: 1.35, sustainGrip: 0.3, driftYaw: 2.0, driftPush: 6, upshift: [8, 15, 23, 31] },
  ),
  supercar: player(
    'supercar',
    { halfWidth: 0.93, halfLength: 2.21, bottom: 0.47, top: 0.95 },
    {
      mass: 1450,
      cabin: { halfExtents: [0.79, 0.23, 1.47], y: 1.19, z: -0.18 },
      centerOfMassY: 0.47,
      wheelRadius: 0.345,
      wheels: wheels([0.8052, 1.28], [0.7884, -1.4275]),
      reverseLamp: [0.274, 0.854, -2.183],
    },
    { engineForce: 12500, topSpeed: 52, frictionSlip: 1.6, sideFriction: 1.15, steerRate: 2.5, downforce: 3, upshift: [10, 19, 28, 37, 45] },
  ),
};

export const PLAYER_CAR_IDS = Object.keys(PLAYER_CARS) as PlayerCarId[];

/** The starter, and what an unknown id drives. */
export const STARTER: PlayerCarId = 'hot-hatch';

/** The player's car with this id, if there is one (for `?drive=`, testing a car without buying it). */
export function playerCarById(id: string | null | undefined): CarSpec | undefined {
  return id && Object.hasOwn(PLAYER_CARS, id) ? PLAYER_CARS[id as PlayerCarId] : undefined;
}

/** The spec of the player's car with this id (the save's `car`), the starter for anything else. */
export function playerSpec(id: string | null | undefined): CarSpec {
  return playerCarById(id) ?? PLAYER_CARS[STARTER];
}
