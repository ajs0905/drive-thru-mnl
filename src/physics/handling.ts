/**
 * How each car drives in the new car model (physics/car.ts): its body for collisions, its
 * suspension, tires, engine and gears, drive layout, brakes, aero, assists and drift help.
 * The size and wheel layout come from the car's spec (car/playerCars.ts, car/cops.ts), the
 * rest is set here. Starting points toward the feel targets in the plan, to tune on the test
 * track. Pure numbers.
 *
 * Car frame, as in car/spec.ts: +y up, +z forward, +x to the car's left; the origin on the
 * road under the middle of the car, at rest.
 */
import { COPS, type CopId } from '../car/cops';
import { PARKED_MODELS } from '../car/parked';
import { PLAYER_CARS, type PlayerCarId } from '../car/playerCars';
import { SEDAN, type CarSpec, type WheelName } from '../car/spec';
import type { TireCurve } from './tire';

export type DriveLayout = 'fwd' | 'rwd' | 'awd';

export interface Handling {
  id: string;
  /** The model to draw (under the site's base URL), and whether its light bar is blue. */
  model: string;
  blueSirens?: boolean;
  sirens?: boolean;
  mass: number;
  wheels: { name: WheelName; x: number; z: number; front: boolean }[];
  wheelRadius: number;
  /** Wheel centers' height over the road at rest (m). */
  wheelY: number;
  /**
   * The body for collisions, in the car frame (m over the road at rest): a lower box from
   * `bottom` to `top`, the size of the drawn body, and a cabin box over it. Rounded by
   * `round` at the edges, so glancing hits slide off instead of catching.
   */
  body: { halfWidth: number; halfLength: number; bottom: number; top: number; round: number; cabin?: { halfWidth: number; halfLength: number; top: number; z: number } };
  /** Center of mass over the road (m) and ahead of the middle (m), and how much more the body resists turning than a plain box of its size. */
  cgHeight: number;
  cgZ: number;
  inertia: number;
  /** Its tires and dampers never overdo it (car.ts `CALM`): for the stiff, grippy cars, which rocked by themselves after a knock. */
  calm?: boolean;
  suspension: {
    /** Spring length with no load (m): the ray from each wheel's top mount reaches this plus the wheel radius. */
    free: number;
    /** How far it can compress from free before the bump stop (m). */
    travel: number;
    /** Ride frequency, front and rear (Hz): how stiff, for the weight on it. */
    hz: [number, number];
    /** Damping as a share of critical, and its multipliers compressing (`bump`) and extending (`rebound`): firmer going up, so a wheel takes a curb at once, softer coming down. */
    damping: number;
    bump: number;
    rebound: number;
    /** Anti-roll bars, front and rear (N per m of difference between the two sides). */
    antiRoll: [number, number];
    /** Tire forces act this share of the way up from the road to the center of mass (1: no body roll from cornering). */
    raise: number;
    /** How many rays feel each tire's shape (car.ts `TIRE_RAYS`: 9 for the player's car, 3 for the others, which costs less). */
    rays: 1 | 3 | 5 | 9;
  };
  steering: {
    /** Front wheel angle at full lock at a standstill and at `fast` m/s (rad). */
    lock: number;
    lockFast: number;
    fast: number;
    /** How fast the wheels turn to the input and back (rad/s). */
    rate: number;
    back: number;
  };
  tires: { front: TireCurve; rear: TireCurve };
  engine: {
    /** Peak torque (Nm), and the engine's speeds (rpm): idle, peak torque, redline. */
    torque: number;
    idle: number;
    peak: number;
    red: number;
    gears: number[];
    final: number;
    reverse: number;
    /** Shift up and down at these engine speeds (rpm); the drive drops during a shift (s). */
    up: number;
    down: number;
    shift: number;
    /** Speed (m/s) where the drive fades out: its top speed, and backing up. */
    top: number;
    reverseTop: number;
  };
  drive: { layout: DriveLayout; /** AWD: the share to the front. */ front: number };
  brakes: { /** Braking force at full pedal, all wheels together (N); the front's share; the handbrake on the rear (N). */ force: number; front: number; handbrake: number };
  aero: { /** Drag, N per (m/s)^2; downforce, N per (m/s)^2. */ drag: number; downforce: number };
  /**
   * The assists, 0 (off) to 1: stops spins, stops wheelspin, steers into slides; and `steady`,
   * the share of a hit's sudden pitch and roll taken out (as if the hit landed at the center
   * of mass's height), so a hit spins or shoves a car but doesn't flip it.
   */
  assists: {
    stability: number;
    traction: number;
    countersteer: number;
    abs: boolean;
    steady: number;
    /** At speed, the front wheels never turn past the angle where they grip best (0 off, 1 fully). */
    steer: number;
    /** Out of a drift, the rear grips more the more it slides (up to 35% more), so a slide settles instead of spinning: 0 off, 1 the most. */
    yawControl: number;
    /** Off the gas or on the brakes, swings the car into a corner like the old car (physics/car.ts `TURN_IN`): 0 off, 1 fully. */
    turnIn: number;
  };
  /**
   * The drift (physics/car.ts `DRIFT`): the handbrake takes the rear's sideways grip down to
   * `rearGrip` (a share), and let go it comes back at `recover` a second. In drift mode only,
   * the gas keeps a drift's speed (`keep`, m/s^2).
   */
  drift: { rearGrip: number; recover: number; keep: number };
  /**
   * The player's cars: the handbrake drags the rear tires instead of locking them, since a locked wheel has no
   * bite sideways and glides on like on ice. `bite`: the share of the rear's sideways grip it leaves; `kick`: how
   * hard the tail steps out when it's pulled (rad/s^2); `drag`: how much it slows the car on top of its tires (m/s^2);
   * `back`: how fast the grip returns once let go (a second).
   * The cops still lock theirs, for their U-turns.
   */
  handbrake?: { bite: number; kick: number; drag: number; back: number };
  feel: Feel;
}

/** A car's character: what the helping hands and a slide do, which was once the same for every car. */
export interface Feel {
  /** Its share of the extra turning every car gets (car/turning.ts; 0: only what its tires give). */
  turn: number;
  /** The stability help lets it turn as hard as this many g; what's over it is taken for a spin. */
  corner: number;
  /** In a corner the gas counts this many times in a tire's grip budget: at 1 it pulls out of corners without running wide, the more the wider it goes. */
  gas: number;
  /** The tail stepping out on the gas in a corner: the share of the rear's sideways grip full gas takes at low speed (`car.ts` `TAIL`). It stays a slide of a few degrees, never a drift. */
  tail: number;
  /** How slippery the rear is in a handbrake drift (a share, slow and at speed), and the grip the handbrake leaves it at speed. */
  loose: [number, number];
  handbrakeFast: number;
  /** A drift's end: how fast it fades (a second), how hard it straightens with the steering let go, and how hard turning deeper into it is held back (1: as it comes). */
  fade: number;
  straighten: number;
  settle: number;
}

/** As every car came at first; the cops and the traffic still do. */
const FEEL: Feel = { turn: 1, corner: 1.2, gas: 1.5, tail: 0, loose: [0.6, 0.25], handbrakeFast: 0.65, fade: 2, straighten: 2.5, settle: 1 };

const tire = (grip: number, peakDeg: number, slide: number, falloff = 1.6, load = 0.12): TireCurve => ({ grip, peak: (peakDeg * Math.PI) / 180, slide, falloff, load });

/**
 * The body and wheels from a car's spec (sizes measured from its model), the drawn body a
 * little wider and longer than the old box. The old specs' heights are over the car's origin
 * with the wheels hanging free (the old car sagged `restLift` under it); here the origin is
 * on the road at rest, with the wheels standing on it, as the models are drawn.
 */
function fromSpec(spec: CarSpec) {
  const [hx, hy, hz] = spec.halfExtents;
  const top = spec.colliderY + hy;
  const cabin = spec.cabin
    ? { halfWidth: spec.cabin.halfExtents[0], halfLength: spec.cabin.halfExtents[2], top: spec.cabin.y + spec.cabin.halfExtents[1], z: spec.cabin.z }
    : undefined;
  return {
    model: spec.model,
    sirens: spec.sirens,
    blueSirens: spec.blueSirens,
    mass: spec.mass,
    wheels: spec.wheels.map((w) => ({ name: w.name, x: w.x, z: w.z, front: w.front })),
    wheelRadius: spec.wheelRadius,
    wheelY: spec.wheelY,
    body: { halfWidth: hx + 0.04, halfLength: hz + 0.05, bottom: 0.17, top, round: 0.06, cabin },
  };
}

const SUSPENSION: Handling['suspension'] = { free: 0.32, travel: 0.2, hz: [1.7, 1.85], damping: 0.34, bump: 1.3, rebound: 0.8, antiRoll: [9000, 6000], raise: 0.55, rays: 9 };
const STEERING: Handling['steering'] = { lock: 0.6, lockFast: 0.2, fast: 42, rate: 3.2, back: 5 };

function car(spec: CarSpec, rest: Omit<Handling, 'id' | 'feel' | keyof ReturnType<typeof fromSpec>> & { id?: string; feel?: Partial<Feel> }): Handling {
  return { id: spec.id, ...fromSpec(spec), ...rest, feel: { ...FEEL, ...rest.feel } };
}

/** Springs and steering for the tall, heavy ones: soft, held up by strong anti-roll bars, and slower to turn. */
const TALL_SUSPENSION: Handling['suspension'] = { ...SUSPENSION, hz: [1.45, 1.6], antiRoll: [20000, 16000], raise: 0.75 };

/**
 * The player's cars. Each has its own character from its weight, drive and gearing: front-wheel
 * drive runs a little wide, rear-wheel drive swings its tail a little, all-wheel drive pulls
 * away hardest and holds on. None is a drifter: they all drift on the handbrake.
 */
export const PLAYER_HANDLING: Record<PlayerCarId, Handling> = {
  // The starter: front-wheel drive, forgiving and grippy, understeers a little at the limit.
  'hot-hatch': car(PLAYER_CARS['hot-hatch'], {
    cgHeight: 0.5,
    cgZ: 0.22,
    inertia: 1.15,
    suspension: { ...SUSPENSION, antiRoll: [11000, 7000] },
    steering: { ...STEERING, lock: 0.62, rate: 3.7 },
    tires: { front: tire(1.15, 7, 0.8), rear: tire(1.19, 7.5, 0.82) },
    engine: { torque: 150, idle: 900, peak: 4200, red: 6600, gears: [4.26, 2.66, 1.96, 1.6, 1.35], final: 4.428, reverse: 3.6, up: 6300, down: 3000, shift: 0.16, top: 35, reverseTop: 9 },
    drive: { layout: 'fwd', front: 1 },
    brakes: { force: 12000, front: 0.68, handbrake: 9000 },
    aero: { drag: 0.42, downforce: 0.15 },
    assists: { stability: 0.6, traction: 1, countersteer: 0.5, abs: true, steady: 0.85, steer: 1, yawControl: 0.5, turnIn: 1 },
    drift: { rearGrip: 0.3, recover: 1.6, keep: 1.5 },
    handbrake: { bite: 0.42, kick: 4, drag: 3, back: 7 },
    feel: { fade: 6, straighten: 6 },
  }),
  // Heavy, long and slow: the least grip, and it leans.
  jeepney: car(PLAYER_CARS.jeepney, {
    cgHeight: 0.62,
    cgZ: 0.2,
    inertia: 1.15,
    suspension: { ...TALL_SUSPENSION, antiRoll: [13000, 10000], raise: 0.15 },
    steering: { ...STEERING, lock: 0.62, lockFast: 0.17, rate: 2.1 },
    tires: { front: tire(0.98, 8, 0.82), rear: tire(1.02, 8, 0.82) },
    engine: { torque: 385, idle: 700, peak: 2400, red: 4200, gears: [4.6, 2.75, 1.85, 1.35, 1.05], final: 3.848, reverse: 3.8, up: 3900, down: 1800, shift: 0.26, top: 30.3, reverseTop: 7 },
    drive: { layout: 'rwd', front: 0 },
    brakes: { force: 18500, front: 0.6, handbrake: 14000 },
    aero: { drag: 0.8, downforce: 0 },
    assists: { stability: 0.7, traction: 1, countersteer: 0.5, abs: true, steady: 0.85, steer: 1, yawControl: 0.6, turnIn: 0.7 },
    drift: { rearGrip: 0.35, recover: 1.6, keep: 1.2 },
    handbrake: { bite: 0.48, kick: 3, drag: 3, back: 6 },
    feel: { corner: 1.05, gas: 1.6, fade: 6, straighten: 6 },
  }),
  // A delivery van: tall and narrow, but lighter and handier than the jeepney.
  'fb-van': car(PLAYER_CARS['fb-van'], {
    cgHeight: 0.58,
    cgZ: 0.3,
    inertia: 1.15,
    suspension: { ...TALL_SUSPENSION, antiRoll: [12000, 9500], raise: 0.25 },
    steering: { ...STEERING, lock: 0.64, lockFast: 0.18, rate: 2.6 },
    tires: { front: tire(1.02, 8, 0.82), rear: tire(1.06, 8, 0.82) },
    engine: { torque: 270, idle: 800, peak: 2800, red: 4800, gears: [4.5, 2.7, 1.85, 1.38, 1.1], final: 4.056, reverse: 3.8, up: 4500, down: 2100, shift: 0.22, top: 32, reverseTop: 8 },
    drive: { layout: 'rwd', front: 0 },
    brakes: { force: 14500, front: 0.62, handbrake: 11000 },
    aero: { drag: 0.65, downforce: 0 },
    assists: { stability: 0.7, traction: 1, countersteer: 0.5, abs: true, steady: 0.85, steer: 1, yawControl: 0.6, turnIn: 0.8 },
    drift: { rearGrip: 0.35, recover: 1.6, keep: 1.2 },
    handbrake: { bite: 0.48, kick: 3, drag: 3, back: 6 },
    feel: { fade: 6, straighten: 6 },
  }),
  // A rally sedan: all-wheel drive, so it digs out of corners where the others spin a tire.
  'compact-coupe': car(PLAYER_CARS['compact-coupe'], {
    cgHeight: 0.48,
    cgZ: 0.12,
    inertia: 1.1,
    suspension: { ...SUSPENSION, antiRoll: [12000, 9000] },
    steering: { ...STEERING, lock: 0.64 },
    tires: { front: tire(1.18, 7, 0.82), rear: tire(1.22, 7, 0.82) },
    engine: { torque: 292, idle: 900, peak: 4000, red: 6800, gears: [4.3, 2.7, 2.05, 1.68, 1.42, 1.24], final: 4.212, reverse: 3.6, up: 6500, down: 3200, shift: 0.13, top: 41.7, reverseTop: 9 },
    drive: { layout: 'awd', front: 0.45 },
    brakes: { force: 15300, front: 0.64, handbrake: 11000 },
    aero: { drag: 0.42, downforce: 0.3 },
    assists: { stability: 0.6, traction: 0.95, countersteer: 0.5, abs: true, steady: 0.85, steer: 1, yawControl: 0.5, turnIn: 1 },
    drift: { rearGrip: 0.3, recover: 1.6, keep: 2 },
    handbrake: { bite: 0.44, kick: 4, drag: 3, back: 7 },
    feel: { corner: 1.35, gas: 1, loose: [0.45, 0.2], handbrakeFast: 0.7, fade: 6.5, straighten: 6, settle: 1.3 },
  }),
  // Light and rear-wheel drive: the liveliest to turn, with a tail that follows the gas.
  'sports-coupe': car(PLAYER_CARS['sports-coupe'], {
    calm: true,
    cgHeight: 0.45,
    cgZ: 0.02,
    inertia: 1.05,
    suspension: { ...SUSPENSION, hz: [1.85, 2], antiRoll: [12000, 8000] },
    steering: { ...STEERING, lock: 0.65, rate: 4 },
    tires: { front: tire(1.23, 7, 0.8), rear: tire(1.26, 7, 0.8) },
    engine: { torque: 255, idle: 900, peak: 5200, red: 7600, gears: [4.3, 2.75, 2.1, 1.74, 1.48, 1.29], final: 4.32, reverse: 3.6, up: 7300, down: 3600, shift: 0.12, top: 43.7, reverseTop: 9 },
    drive: { layout: 'rwd', front: 0 },
    brakes: { force: 14000, front: 0.63, handbrake: 5000 },
    aero: { drag: 0.38, downforce: 0.35 },
    assists: { stability: 0.5, traction: 0.95, countersteer: 0.5, abs: true, steady: 0.85, steer: 1, yawControl: 0.35, turnIn: 1 },
    drift: { rearGrip: 0.3, recover: 1.4, keep: 2.1 },
    handbrake: { bite: 0.4, kick: 5.5, drag: 2.5, back: 5 },
    feel: { tail: 0.15, loose: [0.75, 0.42], handbrakeFast: 0.55, fade: 4, straighten: 4, settle: 0.9 },
  }),
  // Heavy with a big slow-turning engine: strong from low speed, less keen to change direction.
  'muscle-car': car(PLAYER_CARS['muscle-car'], {
    calm: true,
    cgHeight: 0.48,
    cgZ: 0.1,
    inertia: 1.12,
    suspension: { ...SUSPENSION, antiRoll: [12000, 8000], raise: 0.35 },
    steering: { ...STEERING, lock: 0.62, rate: 2.7 },
    tires: { front: tire(1.2, 7, 0.8), rear: tire(1.27, 7, 0.8) },
    engine: { torque: 540, idle: 800, peak: 3800, red: 6600, gears: [3.7, 2.4, 1.8, 1.45, 1.22, 1.06], final: 3.78, reverse: 3.3, up: 6300, down: 3000, shift: 0.14, top: 47.4, reverseTop: 9 },
    drive: { layout: 'rwd', front: 0 },
    brakes: { force: 18500, front: 0.64, handbrake: 13000 },
    aero: { drag: 0.42, downforce: 0.4 },
    assists: { stability: 0.6, traction: 0.96, countersteer: 0.5, abs: true, steady: 0.85, steer: 1, yawControl: 0.5, turnIn: 0.9 },
    drift: { rearGrip: 0.3, recover: 1.6, keep: 2 },
    handbrake: { bite: 0.42, kick: 4, drag: 3, back: 6 },
    feel: { gas: 1.6, tail: 0.3, loose: [0.7, 0.35], fade: 5, straighten: 5 },
  }),
  // Fast and sharp: lots of grip, and settled when it does slide.
  supercar: car(PLAYER_CARS.supercar, {
    calm: true,
    cgHeight: 0.42,
    cgZ: -0.12,
    inertia: 1.05,
    suspension: { ...SUSPENSION, hz: [2.0, 2.15], damping: 0.4, travel: 0.16, antiRoll: [14000, 11000], raise: 0.6 },
    steering: { ...STEERING, lock: 0.58, lockFast: 0.18, fast: 50, rate: 4.2 },
    tires: { front: tire(1.3, 6.5, 0.76), rear: tire(1.34, 6.5, 0.76) },
    engine: { torque: 505, idle: 1000, peak: 5500, red: 8200, gears: [4.38, 2.85, 2.2, 1.82, 1.57, 1.39], final: 3.888, reverse: 3.6, up: 7900, down: 4200, shift: 0.09, top: 51.4, reverseTop: 10 },
    drive: { layout: 'rwd', front: 0 },
    brakes: { force: 17500, front: 0.62, handbrake: 11000 },
    aero: { drag: 0.36, downforce: 0.8 },
    assists: { stability: 0.6, traction: 0.97, countersteer: 0.5, abs: true, steady: 0.85, steer: 1, yawControl: 0.55, turnIn: 1 },
    drift: { rearGrip: 0.5, recover: 3, keep: 1.8 },
    handbrake: { bite: 0.5, kick: 3.5, drag: 3.5, back: 9 },
    feel: { corner: 1.5, gas: 1.3, loose: [0.35, 0.1], handbrakeFast: 0.8, fade: 8, straighten: 7, settle: 2 },
  }),
  // The best at everything: all-wheel drive, the lightest for its power, the most downforce.
  hypercar: car(PLAYER_CARS.hypercar, {
    calm: true,
    cgHeight: 0.4,
    cgZ: -0.1,
    inertia: 1.05,
    suspension: { ...SUSPENSION, hz: [2.1, 2.25], damping: 0.42, travel: 0.16, antiRoll: [15000, 12000], raise: 0.6 },
    steering: { ...STEERING, lock: 0.58, lockFast: 0.18, fast: 52, rate: 4.6 },
    tires: { front: tire(1.38, 6.5, 0.78), rear: tire(1.42, 6.5, 0.78) },
    engine: { torque: 540, idle: 1000, peak: 5200, red: 8400, gears: [4.2, 2.8, 2.15, 1.78, 1.53, 1.35], final: 3.726, reverse: 3.6, up: 8100, down: 4200, shift: 0.07, top: 55.2, reverseTop: 10 },
    drive: { layout: 'awd', front: 0.38 },
    brakes: { force: 17600, front: 0.6, handbrake: 11000 },
    aero: { drag: 0.34, downforce: 1 },
    assists: { stability: 0.65, traction: 0.97, countersteer: 0.5, abs: true, steady: 0.85, steer: 1, yawControl: 0.6, turnIn: 1 },
    drift: { rearGrip: 0.55, recover: 3.5, keep: 1.8 },
    handbrake: { bite: 0.52, kick: 3, drag: 3.5, back: 10 },
    feel: { corner: 1.65, gas: 1.15, loose: [0.3, 0.08], handbrakeFast: 0.85, fade: 9, straighten: 8, settle: 2.2 },
  }),
};

/**
 * The cops, with steady assists and cheaper wheels (3 rays a tire). A chase sets their top
 * speed and pull to the player's car (kamote/ai/pace.ts, car.ts `pace`) and their weight to
 * their job (kamote/takedowns.ts `WEIGHT`, car.ts `weight`); `engine.top` is their own. Only
 * a light hold on a hit's roll (`steady`), so a hard hit can roll them, and no turn-in help:
 * their driving brakes into corners on its own (with it they got stuck at walls more).
 */
const COP_ASSISTS: Handling['assists'] = { stability: 0.85, traction: 0.9, countersteer: 0.6, abs: true, steady: 0.25, steer: 1, yawControl: 0.7, turnIn: 0 };
const COP_DRIFT: Handling['drift'] = { rearGrip: 0.3, recover: 1.6, keep: 1.2 };
/** They get most of the player's extra turning (their level adds its own, kamote/ai/pace.ts `turn`). */
const COP_FEEL: Partial<Feel> = { turn: 0.85 };
const SUV_SUSPENSION: Handling['suspension'] = { ...SUSPENSION, hz: [1.4, 1.5], antiRoll: [22000, 16000], raise: 0.65, rays: 3 };
export const COP_HANDLING: Record<CopId, Handling> = {
  'patrol-sedan': car(COPS['patrol-sedan'], {
    calm: true,
    cgHeight: 0.52,
    cgZ: 0.1,
    inertia: 1.15,
    suspension: { ...SUSPENSION, rays: 3 },
    steering: STEERING,
    tires: { front: tire(1.1, 7, 0.8), rear: tire(1.12, 7, 0.8) },
    engine: { torque: 250, idle: 900, peak: 4500, red: 6800, gears: [3.2, 2.1, 1.45, 1.1, 0.88], final: 3.9, reverse: 3.1, up: 6500, down: 2800, shift: 0.18, top: COPS['patrol-sedan'].tuning.topSpeed, reverseTop: 10 },
    drive: { layout: 'rwd', front: 0 },
    brakes: { force: 13500, front: 0.65, handbrake: 10000 },
    aero: { drag: 0.42, downforce: 0.2 },
    assists: COP_ASSISTS,
    drift: COP_DRIFT,
    feel: COP_FEEL,
  }),
  // Light and quick on its feet, its motor and battery low down.
  'patrol-hatch': car(COPS['patrol-hatch'], {
    calm: true,
    cgHeight: 0.47,
    cgZ: 0,
    inertia: 1.1,
    suspension: { ...SUSPENSION, rays: 3 },
    steering: { ...STEERING, rate: 3.5 },
    tires: { front: tire(1.13, 7, 0.8), rear: tire(1.15, 7, 0.8) },
    engine: { torque: 235, idle: 900, peak: 4200, red: 6800, gears: [3.2, 2.1, 1.45, 1.1, 0.88], final: 3.9, reverse: 3.1, up: 6500, down: 2800, shift: 0.12, top: COPS['patrol-hatch'].tuning.topSpeed, reverseTop: 10 },
    drive: { layout: 'fwd', front: 1 },
    brakes: { force: 12500, front: 0.65, handbrake: 9500 },
    aero: { drag: 0.4, downforce: 0.2 },
    assists: COP_ASSISTS,
    drift: COP_DRIFT,
    feel: COP_FEEL,
  }),
  // The fastest of them, and the one that corners best.
  'highway-sedan': car(COPS['highway-sedan'], {
    calm: true,
    cgHeight: 0.5,
    cgZ: 0.1,
    inertia: 1.12,
    suspension: { ...SUSPENSION, hz: [1.85, 2.0], antiRoll: [12000, 8000], rays: 3 },
    steering: { ...STEERING, rate: 3.6 },
    tires: { front: tire(1.18, 7, 0.8), rear: tire(1.2, 7, 0.8) },
    engine: { torque: 330, idle: 900, peak: 4800, red: 7000, gears: [3.2, 2.1, 1.5, 1.15, 0.92], final: 3.9, reverse: 3.1, up: 6700, down: 3000, shift: 0.15, top: COPS['highway-sedan'].tuning.topSpeed, reverseTop: 10 },
    drive: { layout: 'rwd', front: 0 },
    brakes: { force: 15000, front: 0.65, handbrake: 11000 },
    aero: { drag: 0.38, downforce: 0.35 },
    assists: COP_ASSISTS,
    drift: COP_DRIFT,
    feel: COP_FEEL,
  }),
  // Rams: heavier, rides higher, leans more.
  'light-suv': car(COPS['light-suv'], {
    calm: true,
    cgHeight: 0.66,
    cgZ: 0.1,
    inertia: 1.2,
    suspension: { ...SUV_SUSPENSION, antiRoll: [18000, 13000] },
    steering: { ...STEERING, lock: 0.55, rate: 2.8 },
    tires: { front: tire(1.05, 8, 0.8), rear: tire(1.07, 8, 0.8) },
    engine: { torque: 420, idle: 800, peak: 4000, red: 6200, gears: [3.4, 2.2, 1.5, 1.12, 0.88], final: 3.7, reverse: 3.2, up: 5900, down: 2500, shift: 0.2, top: COPS['light-suv'].tuning.topSpeed, reverseTop: 9 },
    drive: { layout: 'awd', front: 0.4 },
    brakes: { force: 20000, front: 0.65, handbrake: 13000 },
    aero: { drag: 0.55, downforce: 0.1 },
    assists: { ...COP_ASSISTS, stability: 0.9 },
    drift: COP_DRIFT,
    feel: COP_FEEL,
  }),
  'heavy-suv': car(COPS['heavy-suv'], {
    calm: true,
    cgHeight: 0.72,
    cgZ: 0.1,
    inertia: 1.2,
    suspension: SUV_SUSPENSION,
    steering: { ...STEERING, lock: 0.52, rate: 2.6 },
    tires: { front: tire(1.02, 8, 0.8), rear: tire(1.04, 8, 0.8) },
    engine: { torque: 560, idle: 800, peak: 4000, red: 6000, gears: [3.4, 2.2, 1.5, 1.12, 0.88], final: 3.7, reverse: 3.2, up: 5700, down: 2400, shift: 0.22, top: COPS['heavy-suv'].tuning.topSpeed, reverseTop: 9 },
    drive: { layout: 'awd', front: 0.4 },
    brakes: { force: 25000, front: 0.65, handbrake: 16000 },
    aero: { drag: 0.6, downforce: 0.1 },
    assists: { ...COP_ASSISTS, stability: 0.9 },
    drift: COP_DRIFT,
    feel: COP_FEEL,
  }),
  // Big and hard to move; at alert 5 on the sedans' tires (`COP_CHASERS`).
  'ram-pickup': car(COPS['ram-pickup'], {
    calm: true,
    cgHeight: 0.78,
    cgZ: 0.15,
    inertia: 1.25,
    suspension: { ...SUV_SUSPENSION, antiRoll: [26000, 18000] },
    steering: { ...STEERING, lock: 0.5, rate: 2.4 },
    tires: { front: tire(1.0, 8, 0.8), rear: tire(1.02, 8, 0.8) },
    engine: { torque: 700, idle: 800, peak: 3800, red: 5800, gears: [3.4, 2.2, 1.5, 1.12, 0.88], final: 3.7, reverse: 3.2, up: 5500, down: 2300, shift: 0.22, top: COPS['ram-pickup'].tuning.topSpeed, reverseTop: 9 },
    drive: { layout: 'awd', front: 0.4 },
    brakes: { force: 30000, front: 0.65, handbrake: 19000 },
    aero: { drag: 0.65, downforce: 0.1 },
    assists: { ...COP_ASSISTS, stability: 0.92 },
    drift: COP_DRIFT,
    feel: COP_FEEL,
  }),
  // The truck: only goes one way, fast.
  'armored-truck': car(COPS['armored-truck'], {
    calm: true,
    cgHeight: 0.88,
    cgZ: 0.05,
    inertia: 1.2,
    suspension: { ...SUV_SUSPENSION, antiRoll: [36000, 26000] },
    steering: { ...STEERING, lock: 0.46, rate: 2.1 },
    tires: { front: tire(1.0, 8, 0.8), rear: tire(1.03, 8, 0.8) },
    engine: { torque: 1100, idle: 800, peak: 3600, red: 5600, gears: [3.4, 2.2, 1.5, 1.12, 0.9], final: 3.9, reverse: 3.2, up: 5300, down: 2200, shift: 0.24, top: COPS['armored-truck'].tuning.topSpeed, reverseTop: 8 },
    drive: { layout: 'awd', front: 0.4 },
    brakes: { force: 39000, front: 0.62, handbrake: 25000 },
    aero: { drag: 0.85, downforce: 0.1 },
    assists: { ...COP_ASSISTS, stability: 0.95 },
    drift: COP_DRIFT,
    feel: COP_FEEL,
  }),
};

const asChaser = (h: Handling): Handling => ({ ...h, tires: COP_HANDLING['highway-sedan'].tires, steering: COP_HANDLING['highway-sedan'].steering });
/** From level 5 the Heavy SUVs and the pickups are the chasers: the Highway Sedan's tires and steering (kamote/ai/pace.ts `PACE.suvsFrom`). */
export const COP_CHASERS: Partial<Record<CopId, Handling>> = { 'heavy-suv': asChaser(COP_HANDLING['heavy-suv']), 'ram-pickup': asChaser(COP_HANDLING['ram-pickup']) };

/** Traffic on the test track: the plain sedan, calm. */
export const TRAFFIC_HANDLING: Handling = car(SEDAN, {
  feel: { turn: 0 },
  cgHeight: 0.55,
  cgZ: 0.1,
  inertia: 1.15,
  suspension: { ...SUSPENSION, hz: [1.3, 1.4], damping: 0.35, rays: 3 },
  steering: STEERING,
  tires: { front: tire(1.0, 7, 0.8), rear: tire(1.02, 7, 0.8) },
  engine: { torque: 180, idle: 800, peak: 4000, red: 6200, gears: [3.3, 2.0, 1.35, 1.0, 0.8], final: 3.9, reverse: 3.1, up: 5600, down: 2400, shift: 0.25, top: 38, reverseTop: 8 },
  drive: { layout: 'fwd', front: 1 },
  brakes: { force: 12000, front: 0.68, handbrake: 8000 },
  aero: { drag: 0.45, downforce: 0.1 },
  assists: { stability: 0.9, traction: 1, countersteer: 0.5, abs: true, steady: 0.85, steer: 1, yawControl: 0.8, turnIn: 0 },
  drift: { rearGrip: 0.3, recover: 1.6, keep: 0.6 },
});

/**
 * The traffic on the streets (car/parked.ts `PARKED_MODELS`, in that order; the models share
 * their wheels): each body's height at the hood, its cabin, how high its weight sits and its
 * axles, measured from the models (tests/trafficModels.test.ts).
 */
const TRAFFIC_WHEEL = { radius: 0.35, x: 0.83 };
const TRAFFIC_SHAPES: { hood: number; cabin: { top: number; halfLength: number; z: number }; cg: number; front: number; rear: number }[] = [
  { hood: 1.05, cabin: { top: 1.7, halfLength: 1.05, z: -0.2 }, cg: 0.55, front: 1.37, rear: -1.37 },
  { hood: 1.05, cabin: { top: 1.7, halfLength: 1.3, z: -0.5 }, cg: 0.55, front: 1.37, rear: -1.37 },
  { hood: 1.2, cabin: { top: 1.93, halfLength: 1.35, z: -0.65 }, cg: 0.64, front: 1.37, rear: -1.37 },
  { hood: 1.3, cabin: { top: 1.87, halfLength: 0.65, z: 0.35 }, cg: 0.66, front: 1.37, rear: -1.37 },
  { hood: 1.3, cabin: { top: 2.28, halfLength: 2.1, z: -0.4 }, cg: 0.74, front: 1.53, rear: -1.87 },
  { hood: 1.05, cabin: { top: 1.7, halfLength: 1.05, z: -0.2 }, cg: 0.55, front: 1.37, rear: -1.37 },
];

/**
 * Each traffic model's handling, for once it's been hit (scene/trafficBodies.ts): plain tires
 * and soft springs, everything that goes with weight scaled to the model's own (they're light),
 * and only some of a hit's roll held (`steady`), so a hard hit into the side can put one over.
 */
export const STREET_HANDLING: Handling[] = PARKED_MODELS.map((m, i) => {
  const shape = TRAFFIC_SHAPES[i];
  const k = m.mass / TRAFFIC_HANDLING.mass;
  const x = TRAFFIC_WHEEL.x;
  const wheel = (name: WheelName, side: number, z: number, front: boolean) => ({ name, x: x * side, z, front });
  return {
    ...TRAFFIC_HANDLING,
    id: `traffic-${m.name}`,
    model: 'models/parked-cars.glb',
    mass: m.mass,
    wheels: [wheel('wheelFL', 1, shape.front, true), wheel('wheelFR', -1, shape.front, true), wheel('wheelRL', 1, shape.rear, false), wheel('wheelRR', -1, shape.rear, false)],
    wheelRadius: TRAFFIC_WHEEL.radius,
    wheelY: TRAFFIC_WHEEL.radius,
    body: { halfWidth: m.size[1] / 2, halfLength: m.size[0] / 2, bottom: 0.17, top: shape.hood, round: 0.06, cabin: { halfWidth: m.size[1] / 2 - 0.13, ...shape.cabin } },
    cgHeight: shape.cg,
    cgZ: (shape.front + shape.rear) / 2 + 0.1,
    // One ray a tire: a hit car only slides along the road for a moment, it needn't climb curbs neatly.
    suspension: { ...TRAFFIC_HANDLING.suspension, rays: 1, antiRoll: [TRAFFIC_HANDLING.suspension.antiRoll[0] * k, TRAFFIC_HANDLING.suspension.antiRoll[1] * k] },
    engine: { ...TRAFFIC_HANDLING.engine, torque: TRAFFIC_HANDLING.engine.torque * k },
    brakes: { ...TRAFFIC_HANDLING.brakes, force: TRAFFIC_HANDLING.brakes.force * k, handbrake: TRAFFIC_HANDLING.brakes.handbrake * k },
    assists: { ...TRAFFIC_HANDLING.assists, stability: 0.4, steady: 0.4 },
  };
});

export const handlingFor = (id: string): Handling => (PLAYER_HANDLING as Record<string, Handling>)[id] ?? (COP_HANDLING as Record<string, Handling>)[id] ?? PLAYER_HANDLING['hot-hatch'];

/** Wheelbase (m) and the share of the weight on the front wheels at rest (from where the center of mass sits between the axles). */
export function axles(h: Handling): { base: number; front: number; rear: number; frontShare: number } {
  const front = Math.max(...h.wheels.filter((w) => w.front).map((w) => w.z));
  const rear = Math.min(...h.wheels.filter((w) => !w.front).map((w) => w.z));
  return { base: front - rear, front, rear, frontShare: (h.cgZ - rear) / (front - rear) };
}

/** A box of the car's body, car frame: its center and half sizes. */
export interface BodyBox {
  center: [number, number, number];
  half: [number, number, number];
}

/**
 * The collision body as boxes, car frame. In a hit Rapier pushes where the boxes touch, so
 * the box that reaches the nose and tail (the bumpers) sits around the center of mass's
 * height: a hit shoves or spins the car instead of tipping it up. Under it a floor box nearly
 * as long (props and curbs can't slip under the car), over it the hood and trunk box, and
 * the cabin. The first box is the main one (the engines put the mass on it).
 */
export function bodyBoxes(h: Handling): BodyBox[] {
  const { halfWidth: hw, halfLength: hl, bottom, top, cabin } = h.body;
  const low = Math.max(bottom + 0.08, h.cgHeight - 0.2);
  const high = Math.min(top - 0.04, h.cgHeight + 0.24);
  const box = (y0: number, y1: number, halfLength: number, z = 0, halfWidth = hw): BodyBox => ({ center: [0, (y0 + y1) / 2, z], half: [halfWidth, (y1 - y0) / 2, halfLength] });
  const boxes = [box(low, high, hl), box(bottom, low, hl - 0.04)];
  if (top > high + 0.04) boxes.push(box(high, top, hl - 0.22));
  if (cabin && cabin.top > top + 0.04) boxes.push(box(top, cabin.top, cabin.halfLength, cabin.z, cabin.halfWidth));
  return boxes;
}

/** The body's rotational inertia (kg m^2, about its own x, y, z) from its size and mass. */
export function inertiaOf(h: Handling): [number, number, number] {
  const w = h.body.halfWidth * 2;
  const l = h.body.halfLength * 2;
  const t = (h.body.cabin?.top ?? h.body.top) - h.body.bottom;
  const k = (h.mass / 12) * h.inertia;
  return [k * (t * t + l * l), k * (w * w + l * l), k * (w * w + t * t)];
}
