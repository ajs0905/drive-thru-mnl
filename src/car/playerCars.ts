/**
 * The player's cars, the ones in the Showroom (game/cars.ts), all our own models
 * (public/models/cars). Sizes and wheel spots are measured from the model files
 * (tests/playerModels.test.ts checks they still match). Each is named after its plate, MNL
 * and a number.
 *
 * Heights are in the car's frame, where the models are drawn as the cars sit at rest: the
 * springs give by `restLift` under the weight, so the ground is that far above the origin
 * and `wheelY` is the wheel radius (springs unloaded).
 *
 * How they drive is in physics/handling.ts. The numbers here (engine force, top speed, grip)
 * are for the old ray-cast car (`?oldphysics`, car/vehicle.ts), and for the shares a chase's
 * cops are paced by (kamote/ai/pace.ts). They start from the Sedan's (car/spec.ts, the test
 * car the old physics was tuned on). Engine force is set against what the rear tires can
 * take (drive force per rear wheel over frictionSlip x a quarter of the weight, see
 * car/cops.ts): under 1 pulls away gently, about 1.1 is a hard launch. Brakes, reverse and
 * the handbrake scale with mass.
 *
 * - `hot-hatch` (MNL 01, the free starter): light and quick to turn, not fast.
 * - `jeepney` (MNL 14) and `fb-van` (MNL 13): slow, heavy and tall, slower than the starter.
 * - `compact-coupe` (MNL 10): a rally sedan with all-wheel drive.
 * - `sports-coupe` (MNL 06): light, with its power in the back wheels.
 * - `muscle-car` (MNL 09): heavy and strong, with its power in the back wheels.
 * - `supercar` (MNL 12): fast, low and planted.
 * - `hypercar` (MNL 11): the fastest, with all-wheel drive.
 *
 * The starter, `compact-coupe` and `supercar` kept the ids of the cars they replaced, so a
 * save that owned one of those owns the new one.
 */
import { SEDAN, type CarSpec, type Tuning, type WheelSpec } from './spec';

export type PlayerCarId = 'hot-hatch' | 'jeepney' | 'fb-van' | 'compact-coupe' | 'sports-coupe' | 'muscle-car' | 'supercar' | 'hypercar';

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
    { halfWidth: 0.85, halfLength: 1.87, bottom: 0.45, top: 1.06 },
    {
      mass: 1100,
      cabin: { halfExtents: [0.7, 0.24, 1.33], y: 1.3, z: -0.37 },
      centerOfMassY: 0.5,
      wheelRadius: 0.325,
      wheels: wheels([0.752, 1.2075], [0.768, -1.3525]),
    },
    { engineForce: 6400, topSpeed: 33, frictionSlip: 1.35, steerRate: 2.4, upshift: [7, 13, 19, 26] },
  ),
  jeepney: player(
    'jeepney',
    { halfWidth: 0.96, halfLength: 2.87, bottom: 0.5, top: 1.36 },
    {
      mass: 2100,
      cabin: { halfExtents: [0.86, 0.35, 2.04], y: 1.71, z: -0.68 },
      centerOfMassY: 0.68,
      wheelRadius: 0.37,
      wheels: wheels([0.78, 2.1521], [0.85, -1.2799]),
    },
    { engineForce: 9000, topSpeed: 29, frictionSlip: 1.3, maxSteer: 0.5, steerRate: 1.8, upshift: [5, 10, 16, 23] },
  ),
  'fb-van': player(
    'fb-van',
    { halfWidth: 0.89, halfLength: 2.59, bottom: 0.48, top: 1.47 },
    {
      mass: 1500,
      cabin: { halfExtents: [0.87, 0.38, 2.05], y: 1.85, z: -0.65 },
      centerOfMassY: 0.62,
      wheelRadius: 0.35,
      wheels: wheels([0.752, 1.8621], [0.768, -1.2229]),
    },
    { engineForce: 7000, topSpeed: 31, frictionSlip: 1.3, steerRate: 2, upshift: [6, 11, 17, 24] },
  ),
  'compact-coupe': player(
    'compact-coupe',
    { halfWidth: 0.85, halfLength: 2.14, bottom: 0.46, top: 1.07 },
    {
      mass: 1400,
      cabin: { halfExtents: [0.76, 0.23, 1.33], y: 1.3, z: -0.27 },
      centerOfMassY: 0.5,
      wheelRadius: 0.338,
      wheels: wheels([0.762, 1.3135], [0.762, -1.3615]),
    },
    { engineForce: 9400, topSpeed: 40, frictionSlip: 1.4, sideFriction: 1.05, upshift: [8, 15, 23, 31] },
  ),
  'sports-coupe': player(
    'sports-coupe',
    { halfWidth: 0.85, halfLength: 1.99, bottom: 0.45, top: 0.98 },
    {
      mass: 1250,
      cabin: { halfExtents: [0.74, 0.2, 1.15], y: 1.17, z: -0.37 },
      centerOfMassY: 0.48,
      wheelRadius: 0.325,
      wheels: wheels([0.754, 1.2734], [0.754, -1.3016]),
    },
    { engineForce: 8700, topSpeed: 42, frictionSlip: 1.4, sideFriction: 1.05, steerRate: 2.4, upshift: [8, 16, 24, 33] },
  ),
  'muscle-car': player(
    'muscle-car',
    { halfWidth: 0.94, halfLength: 2.23, bottom: 0.46, top: 1.03 },
    {
      mass: 1650,
      cabin: { halfExtents: [0.85, 0.22, 1.17], y: 1.25, z: -0.24 },
      centerOfMassY: 0.5,
      wheelRadius: 0.335,
      wheels: wheels([0.8, 1.4046], [0.8, -1.3154]),
    },
    { engineForce: 12600, topSpeed: 46, frictionSlip: 1.45, sideFriction: 1.05, upshift: [9, 17, 26, 36] },
  ),
  supercar: player(
    'supercar',
    { halfWidth: 0.92, halfLength: 2.08, bottom: 0.48, top: 0.92 },
    {
      mass: 1450,
      cabin: { halfExtents: [0.76, 0.2, 0.86], y: 1.12, z: 0.14 },
      centerOfMassY: 0.46,
      wheelRadius: 0.35,
      wheels: wheels([0.788, 1.2905], [0.78, -1.4315]),
    },
    { engineForce: 12500, topSpeed: 52, frictionSlip: 1.6, sideFriction: 1.15, steerRate: 2.5, downforce: 3, upshift: [10, 19, 28, 37, 45] },
  ),
  hypercar: player(
    'hypercar',
    { halfWidth: 0.91, halfLength: 2.05, bottom: 0.47, top: 0.91 },
    {
      mass: 1350,
      cabin: { halfExtents: [0.78, 0.19, 0.97], y: 1.1, z: -0.02 },
      centerOfMassY: 0.45,
      wheelRadius: 0.343,
      wheels: wheels([0.778, 1.213], [0.786, -1.417]),
    },
    { engineForce: 13100, topSpeed: 55, frictionSlip: 1.75, sideFriction: 1.2, steerRate: 2.6, downforce: 3.5, upshift: [11, 21, 31, 41, 49] },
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
