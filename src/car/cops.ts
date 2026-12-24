/**
 * The police cars of Kamote Mode: seven models (public/models/cops, made by tools/cops)
 * and their handling. Sizes and wheel spots are measured from the model files
 * (tests/copModels.test.ts checks they still match); the tuning starts from the Sedan's
 * and follows each car's ratings (COP_RATINGS), so a faster, grippier or heavier car is
 * faster, grippier or heavier in the physics too (src/car/cops.test.ts).
 *
 * Engine force stays about as close to what the rear tires can take as the Sedan's (drive
 * force per rear wheel over frictionSlip x a quarter of the weight, about 1.05 to 1.15):
 * much more and the rear wheels spin and lose side grip at every launch. Top speed is
 * where the engine runs out (it fades toward `topSpeed`) against the drag, about 0.83 to
 * 0.87 of `topSpeed`.
 *
 * Each model has a lighter `-far` version for cops far from the camera (COP_LOD), and a
 * roof light bar (car/sirens.ts): red and blue, or all blue on the Highway Sedan, the Heavy
 * SUV, the Ram Pickup and the Armored Truck.
 *
 * The hatchback and the sedans are the light ones, that a player can shove out of the way; the
 * SUVs, the pickup and the truck aren't.
 *
 * The models are written at COP_SCALE of their designed size (tools/cops/build.py SCALE), so
 * they sit with the traffic and the player's cars; the sizes below are the designed ones,
 * and `cop` scales them the same way. Masses and handling stay as tuned.
 *
 * Like the player's cars they're drawn as they sit at rest: the springs give under the weight,
 * so the model and its boxes are that much higher in the car's frame (tools/cops/build.py
 * `sag`), or the bodies would ride 8 to 9 cm too low.
 */
import { GRAVITY, SEDAN, type CarSpec, type Tuning, type WheelSpec } from './spec';

export type CopId = 'patrol-sedan' | 'patrol-hatch' | 'highway-sedan' | 'light-suv' | 'heavy-suv' | 'ram-pickup' | 'armored-truck';

export const COP_IDS: CopId[] = ['patrol-sedan', 'patrol-hatch', 'highway-sedan', 'light-suv', 'heavy-suv', 'ram-pickup', 'armored-truck'];

/** The SUVs, the pickup and the truck: hitting harder than the sedans and harder to shove. */
export function isSuv(id: CopId): boolean {
  return id === 'light-suv' || id === 'heavy-suv' || id === 'ram-pickup' || id === 'armored-truck';
}

/** What each car is like, 1 to 5: top speed, grip in corners, and how hard it hits (its momentum). */
export const COP_RATINGS: Record<CopId, { speed: number; grip: number; ramming: number }> = {
  'patrol-sedan': { speed: 2, grip: 3, ramming: 2 },
  'patrol-hatch': { speed: 3, grip: 4, ramming: 1 },
  'highway-sedan': { speed: 5, grip: 5, ramming: 3 },
  'light-suv': { speed: 3, grip: 3, ramming: 4 },
  'heavy-suv': { speed: 4, grip: 2, ramming: 5 },
  'ram-pickup': { speed: 4, grip: 1, ramming: 5 },
  'armored-truck': { speed: 3, grip: 1, ramming: 5 },
};

/** Names for the HUD and docs. */
export const COP_NAMES: Record<CopId, string> = {
  'patrol-sedan': 'Patrol Sedan',
  'patrol-hatch': 'EV Hatchback',
  'highway-sedan': 'Highway Sedan',
  'light-suv': 'Light SUV',
  'heavy-suv': 'Heavy SUV',
  'ram-pickup': 'Ram Pickup',
  'armored-truck': 'Armored Truck',
};

/** The models' share of their designed size (tools/cops/build.py SCALE). */
export const COP_SCALE = 0.95;

/** From this far from the camera (m), a cop is drawn with its lighter `-far` model. */
export const COP_LOD = { far: 60 };

/** Wheel centers from the model: track half width, front and rear axle (z), and the rear's track where it isn't the front's. */
function wheels(track: number, front: number, rear: number, rearTrack = track): WheelSpec[] {
  return [
    { name: 'wheelFL', x: track, z: front, front: true },
    { name: 'wheelFR', x: -track, z: front, front: true },
    { name: 'wheelRL', x: rearTrack, z: rear, front: false },
    { name: 'wheelRR', x: -rearTrack, z: rear, front: false },
  ];
}

/**
 * A cop's spec, from its designed sizes (scaled by COP_SCALE here). The chassis box runs
 * from `bottom` to `top` (m above the road at rest), a bit inside the body like the Sedan's;
 * brakes and reverse scale with mass, so a heavy car still stops (the brake values are
 * impulses).
 */
function cop(id: CopId, size: { halfWidth: number; halfLength: number; bottom: number; top: number }, car: Omit<CarSpec, 'id' | 'model' | 'halfExtents' | 'colliderY' | 'wheelY' | 'tuning'>, tuning: Partial<Tuning>): CarSpec {
  const scale = car.mass / SEDAN.mass;
  const base = SEDAN.tuning;
  const k = COP_SCALE;
  const sag = GRAVITY / (4 * (tuning.suspensionStiffness ?? base.suspensionStiffness));
  const round = (v: number) => Math.round(v * k * 10000) / 10000;
  return {
    id,
    model: `models/cops/${id}.glb`,
    farModel: `models/cops/${id}-far.glb`,
    sirens: true,
    ...car,
    centerOfMassY: round(car.centerOfMassY),
    wheelRadius: round(car.wheelRadius),
    wheels: car.wheels.map((w) => ({ ...w, x: round(w.x), z: round(w.z) })),
    halfExtents: [round(size.halfWidth), round((size.top - size.bottom) / 2), round(size.halfLength)],
    colliderY: Math.round((round((size.top + size.bottom) / 2) + sag) * 10000) / 10000,
    wheelY: round(car.wheelRadius),
    tuning: {
      ...base,
      reverseForce: Math.round(base.reverseForce * scale),
      brake: Math.round(base.brake * scale),
      handbrake: Math.round(base.handbrake * scale),
      ...tuning,
    },
  };
}

export const COPS: Record<CopId, CarSpec> = {
  // Alerts 1 and 2: a little quicker than the Sedan, and about as easy to shake off.
  'patrol-sedan': cop(
    'patrol-sedan',
    { halfWidth: 0.95, halfLength: 2.2, bottom: 0.4, top: 1.55 },
    { mass: 1250, centerOfMassY: 0.45, wheelRadius: 0.349, wheels: wheels(0.8726, 1.3675, -1.3675) },
    { engineForce: 8800, topSpeed: 40, frictionSlip: 1.35, upshift: [8.5, 16, 23, 31.5] },
  ),
  // Joins them at alert 2: a small electric car, light and quick through corners, and the easiest to shove.
  'patrol-hatch': cop(
    'patrol-hatch',
    { halfWidth: 0.92, halfLength: 2.2, bottom: 0.36, top: 1.5 },
    { mass: 1150, centerOfMassY: 0.44, wheelRadius: 0.335, wheels: wheels(0.845, 1.38, -1.46) },
    { engineForce: 8600, topSpeed: 43, frictionSlip: 1.45, sideFriction: 1.08, steerRate: 2.4, upshift: [9, 17, 25, 34] },
  ),
  // Alerts 3 and 4: the same body, but the fastest of them and the one that corners best.
  'highway-sedan': cop(
    'highway-sedan',
    { halfWidth: 0.95, halfLength: 2.25, bottom: 0.4, top: 1.55 },
    { mass: 1450, centerOfMassY: 0.43, wheelRadius: 0.349, wheels: wheels(0.8726, 1.3675, -1.3675), blueSirens: true },
    { engineForce: 12200, topSpeed: 49, frictionSlip: 1.6, sideFriction: 1.15, steerRate: 2.45, downforce: 2.8, upshift: [10, 19, 28, 39] },
  ),
  // Alert 3's rammers: heavier, rides higher, leans more.
  'light-suv': cop(
    'light-suv',
    { halfWidth: 0.98, halfLength: 2.36, bottom: 0.48, top: 1.72 },
    { mass: 1900, centerOfMassY: 0.52, wheelRadius: 0.385, wheels: wheels(0.89, 1.4, -1.4) },
    { engineForce: 13000, topSpeed: 43, frictionSlip: 1.3, maxSteer: 0.52, steerRate: 2.0, suspensionStiffness: 28, suspensionTravel: 0.24, downforce: 3.2, upshift: [8.5, 16, 24, 33] },
  ),
  // Alert 4's rammers, and every chaser at alert 5 (kamote/ai/pace.ts has them corner better there): heavy, strong in a straight line, slow to turn.
  'heavy-suv': cop(
    'heavy-suv',
    { halfWidth: 0.99, halfLength: 2.42, bottom: 0.48, top: 1.72 },
    { mass: 2350, centerOfMassY: 0.54, wheelRadius: 0.4, wheels: wheels(0.89, 1.4, -1.4), blueSirens: true },
    { engineForce: 15500, topSpeed: 47, frictionSlip: 1.2, maxSteer: 0.48, steerRate: 1.8, suspensionStiffness: 28, suspensionTravel: 0.24, downforce: 3.9, upshift: [8.5, 16, 25, 35] },
  ),
  // One of the chasers at alert 5 (cornering better there, as the Heavy SUV does): a big pickup that leans on you and won't be moved.
  'ram-pickup': cop(
    'ram-pickup',
    { halfWidth: 1.0, halfLength: 2.78, bottom: 0.52, top: 1.8 },
    { mass: 2900, centerOfMassY: 0.58, wheelRadius: 0.46, wheels: wheels(0.95, 1.68, -1.66), blueSirens: true },
    { engineForce: 18500, topSpeed: 47.5, frictionSlip: 1.15, maxSteer: 0.46, steerRate: 1.7, suspensionStiffness: 28, suspensionTravel: 0.26, downforce: 4.4, upshift: [8.5, 16, 25, 35] },
  ),
  // Alert 5's rammer: it only goes one way, fast, and wrecks your car if it meets you head on (kamote/takedowns.ts `TOTAL`).
  'armored-truck': cop(
    'armored-truck',
    { halfWidth: 1.22, halfLength: 3.05, bottom: 0.52, top: 2.4 },
    { mass: 3800, centerOfMassY: 0.68, wheelRadius: 0.58, wheels: wheels(1.06, 1.85, -1.85, 1.12), blueSirens: true },
    { engineForce: 24000, topSpeed: 45.5, frictionSlip: 1.15, maxSteer: 0.42, steerRate: 1.5, suspensionStiffness: 28, suspensionTravel: 0.26, downforce: 5.4, upshift: [8.5, 16, 25, 35] },
  ),
};

/** The cop with this id (from `?drive=`), or null if there's none. */
export function copById(id: string | null | undefined): CarSpec | null {
  return id && (COP_IDS as string[]).includes(id) ? COPS[id as CopId] : null;
}

/**
 * Spots for a row of parked cops behind a car at (x, z) in three.js space facing `yaw`
 * (`?cops`): one after another, `gap` meters apart, starting `first` meters back, all
 * facing the same way. Returns [x, z, yaw] each.
 */
export function lineupSpots(x: number, z: number, yaw: number, count: number, first = 12, gap = 7): [number, number, number][] {
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  return Array.from({ length: count }, (_, i) => {
    const back = first + i * gap;
    return [x - fx * back, z - fz * back, yaw];
  });
}
