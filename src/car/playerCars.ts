/**
 * The player's cars, the ones in the Showroom (game/cars.ts), all our own models
 * (public/models/cars). Sizes and wheel spots are measured from the model files
 * (tests/playerModels.test.ts checks they still match). They're drawn 8% over their real
 * size (the jeepney and the van 4%), as the traffic and the cops are. Each is named after its plate, MNL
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
    { halfWidth: 0.92, halfLength: 2.02, bottom: 0.48, top: 1.14 },
    {
      mass: 1100,
      cabin: { halfExtents: [0.76, 0.26, 1.44], y: 1.4, z: -0.4 },
      centerOfMassY: 0.5,
      wheelRadius: 0.351,
      wheels: wheels([0.8122, 1.3041], [0.8294, -1.4607]),
    },
    { engineForce: 6400, topSpeed: 33, frictionSlip: 1.35, steerRate: 2.4, upshift: [7, 13, 19, 26] },
  ),
  jeepney: player(
    'jeepney',
    { halfWidth: 1, halfLength: 2.98, bottom: 0.52, top: 1.41 },
    {
      mass: 2100,
      cabin: { halfExtents: [0.89, 0.36, 2.12], y: 1.78, z: -0.71 },
      centerOfMassY: 0.68,
      wheelRadius: 0.3848,
      wheels: wheels([0.8112, 2.2382], [0.884, -1.3311]),
    },
    { engineForce: 9000, topSpeed: 29, frictionSlip: 1.3, maxSteer: 0.5, steerRate: 1.8, upshift: [5, 10, 16, 23] },
  ),
  'fb-van': player(
    'fb-van',
    { halfWidth: 0.93, halfLength: 2.69, bottom: 0.5, top: 1.53 },
    {
      mass: 1500,
      cabin: { halfExtents: [0.9, 0.4, 2.13], y: 1.92, z: -0.68 },
      centerOfMassY: 0.62,
      wheelRadius: 0.364,
      wheels: wheels([0.7821, 1.9366], [0.7987, -1.2718]),
    },
    { engineForce: 7000, topSpeed: 31, frictionSlip: 1.3, steerRate: 2, upshift: [6, 11, 17, 24] },
  ),
  'compact-coupe': player(
    'compact-coupe',
    { halfWidth: 0.92, halfLength: 2.31, bottom: 0.49, top: 1.15 },
    {
      mass: 1400,
      cabin: { halfExtents: [0.82, 0.25, 1.44], y: 1.4, z: -0.29 },
      centerOfMassY: 0.5,
      wheelRadius: 0.365,
      wheels: wheels([0.823, 1.4186], [0.823, -1.4704]),
    },
    { engineForce: 9400, topSpeed: 40, frictionSlip: 1.4, sideFriction: 1.05, upshift: [8, 15, 23, 31] },
  ),
  'sports-coupe': player(
    'sports-coupe',
    { halfWidth: 0.92, halfLength: 2.15, bottom: 0.48, top: 1.05 },
    {
      mass: 1250,
      cabin: { halfExtents: [0.8, 0.22, 1.24], y: 1.26, z: -0.4 },
      centerOfMassY: 0.48,
      wheelRadius: 0.351,
      wheels: wheels([0.8143, 1.3753], [0.8143, -1.4057]),
    },
    { engineForce: 8700, topSpeed: 42, frictionSlip: 1.4, sideFriction: 1.05, steerRate: 2.4, upshift: [8, 16, 24, 33] },
  ),
  'muscle-car': player(
    'muscle-car',
    { halfWidth: 1.02, halfLength: 2.41, bottom: 0.49, top: 1.11 },
    {
      mass: 1650,
      cabin: { halfExtents: [0.92, 0.24, 1.26], y: 1.34, z: -0.26 },
      centerOfMassY: 0.5,
      wheelRadius: 0.3618,
      wheels: wheels([0.864, 1.517], [0.864, -1.4206]),
    },
    { engineForce: 12600, topSpeed: 46, frictionSlip: 1.45, sideFriction: 1.05, upshift: [9, 17, 26, 36] },
  ),
  supercar: player(
    'supercar',
    { halfWidth: 0.99, halfLength: 2.25, bottom: 0.51, top: 0.99 },
    {
      mass: 1450,
      cabin: { halfExtents: [0.82, 0.22, 0.93], y: 1.2, z: 0.15 },
      centerOfMassY: 0.46,
      wheelRadius: 0.378,
      wheels: wheels([0.851, 1.3937], [0.8424, -1.546]),
    },
    { engineForce: 12500, topSpeed: 52, frictionSlip: 1.6, sideFriction: 1.15, steerRate: 2.5, downforce: 3, upshift: [10, 19, 28, 37, 45] },
  ),
  hypercar: player(
    'hypercar',
    { halfWidth: 0.98, halfLength: 2.21, bottom: 0.5, top: 0.98 },
    {
      mass: 1350,
      cabin: { halfExtents: [0.84, 0.21, 1.05], y: 1.18, z: -0.02 },
      centerOfMassY: 0.45,
      wheelRadius: 0.3704,
      wheels: wheels([0.8402, 1.31], [0.8489, -1.5304]),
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
