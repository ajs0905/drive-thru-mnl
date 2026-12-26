/**
 * Chase camera: behind and above the car, looking a little ahead of it. The camera's
 * direction trails the car's (it swings around in corners instead of being bolted on),
 * but its position is always computed from where the car is now, so it never falls
 * behind at speed. It pulls back a little as the car speeds up, for a sense of speed.
 *
 * It also reacts, subtly, to how hard the car speeds up or slows down: it hangs back up
 * to about a meter under full throttle and eases in about a meter under hard braking,
 * and the view widens a few degrees at speed. That makes acceleration, braking and
 * gear shifts readable on screen.
 *
 * Crashes stop the car in a fraction of a second, which would yank all of that at once
 * (the camera jumped about 2 m in and zoomed in a 79 km/h crash). So the camera follows
 * a smoothed speed, reads at most hard braking's worth of deceleration, and shows a
 * crash with a short shake instead. Three.js space throughout (y up).
 *
 * Under a low ceiling (a parking deck's slab above the car or the camera: the drive looks
 * with a ray up), it comes in close and low (`LOW_CEILING`, `lowCeilingView`), easing in
 * and out, and stays under the ceiling.
 *
 * Looking back (held, `viewDirection`): the same view turned round, in front of the car
 * looking back past it at what's behind, at once and back at once when let go.
 */
import type { CarSpec } from './spec';

export type Vec3 = [number, number, number];

export interface ChaseView {
  position: Vec3;
  lookAt: Vec3;
}

export const CHASE = {
  /** Distance behind the car and height above it at a standstill. */
  distance: 6.2,
  height: 2.4,
  /** Extra distance and height per m/s of speed, up to `maxSpeed`. */
  distancePerSpeed: 0.065,
  heightPerSpeed: 0.016,
  maxSpeed: 38,
  /** How far ahead of the car and how high it looks. */
  lookAhead: 3,
  lookHeight: 1.1,
  /** How quickly the camera's direction follows the car's (per second; higher is stiffer). */
  turnRate: 4,
  /** Extra distance per m/s^2 of forward acceleration, capped: back when speeding up, in when braking. */
  pullPerAccel: 0.13,
  maxPullBack: 0.8,
  maxPullIn: 1.0,
  /** How quickly the pull follows the acceleration (per second). */
  pullRate: 3,
  /** Most acceleration the pull reads (m/s^2): about hard braking; a crash counts as no more than that. */
  maxAccel: 12,
  /** How quickly the speed the camera uses (distance, field of view) follows the car's (per second). */
  speedRate: 2,
  /** Crash shake: how far the camera jolts (m) at full strength, how fast it dies out (per second), and the speed change (m/s) of a full-strength crash. */
  shake: 0.16,
  shakeDecay: 7,
  shakeImpact: 15,
  /** Field of view (degrees) at a standstill, and how much it widens per m/s up to `maxSpeed`. */
  fov: 50,
  fovPerSpeed: 0.18,
  /**
   * When a wall is between the car and the camera, the camera moves in front of it:
   * `clipMargin` meters short of the wall, never closer than `minDistance` to the car,
   * snapping in at once and easing back out at `clipRelease` per second.
   */
  clipMargin: 0.4,
  minDistance: 1.5,
  clipRelease: 3,
  /**
   * Pressed in closer than `liftFrom` meters (backing up to a wall), the camera rises
   * `liftPerMeter` for every meter closer, so it looks down over the roof instead of
   * ending up inside the car's body (which is behind the roof line up to about 2.3 m).
   */
  liftFrom: 3,
  liftPerMeter: 0.9,
  /** The camera's view line starts this high above the car's base (about its roof). */
  focusHeight: 1.3,
};

/**
 * Under a low ceiling: a ceiling counts when a ray up from `from` m above the car (or
 * above where the camera would be) meets one within `probe` m. The camera then comes in to
 * `distance` m behind and `height` m up (looking at `lookHeight` m), never closer than
 * `margin` m under the ceiling, easing in and out at `rate` per second.
 */
export const LOW_CEILING = { from: 1.2, probe: 3.1, margin: 0.5, distance: 5.4, height: 2, lookHeight: 1.1, rate: 5 };

/**
 * The chase view `view` under a low ceiling (three.js y of its underside), `t` of the way
 * (0: the usual view, 1: all the way in). The car faces ground direction (fx, fz).
 */
export function lowCeilingView(view: ChaseView, car: Vec3, fx: number, fz: number, ceiling: number, t: number, room: Room = NO_ROOM): ChaseView {
  const L = LOW_CEILING;
  const k = Math.max(0, Math.min(1, t));
  if (k === 0) return view;
  const len = Math.hypot(fx, fz) || 1;
  const [dx, dz] = [fx / len, fz / len];
  const mix = (a: Vec3, b: Vec3): Vec3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  const low = roomier({ position: [car[0] - dx * L.distance, car[1] + L.height, car[2] - dz * L.distance], lookAt: [car[0] + dx * CHASE.lookAhead, car[1] + L.lookHeight, car[2] + dz * CHASE.lookAhead] }, dx, dz, room);
  const position = mix(view.position, low.position);
  const lookAt = mix(view.lookAt, low.lookAt);
  position[1] -= Math.max(0, position[1] - (ceiling - L.margin)) * k;
  return { position, lookAt };
}

/** More room for a long or tall car: the camera this much further back, and higher (m). */
export interface Room {
  back: number;
  up: number;
}
const NO_ROOM: Room = { back: 0, up: 0 };

/** The room a car needs: a van or a jeepney is longer and taller than the cars the view was set on (half length and roof, m), and would fill it. */
export const ROOMY = { half: 2.45, roof: 1.65, back: 1.4, look: 0.45 };
export function roomFor(car: Pick<CarSpec, 'halfExtents' | 'colliderY' | 'cabin'>): Room {
  const roof = car.cabin ? car.cabin.y + car.cabin.halfExtents[1] : car.colliderY + car.halfExtents[1];
  return { back: Math.max(0, car.halfExtents[2] - ROOMY.half) * ROOMY.back, up: Math.max(0, roof - ROOMY.roof) };
}

/** `view` with that room, facing ground direction (fx, fz); it looks a little higher too. */
export function roomier(view: ChaseView, fx: number, fz: number, room: Room): ChaseView {
  if (room.back === 0 && room.up === 0) return view;
  const len = Math.hypot(fx, fz) || 1;
  const [[x, y, z], [lx, ly, lz]] = [view.position, view.lookAt];
  return { position: [x - (fx / len) * room.back, y + room.up, z - (fz / len) * room.back], lookAt: [lx, ly + room.up * ROOMY.look, lz] };
}

/**
 * How far along the line from the car to the camera the camera goes this frame: all the
 * way (`full`) when nothing is in between, else just in front of the wall at `hit`.
 * Moves in at once (never shows the inside of a wall) and back out smoothly.
 */
export function clipDistance(current: number, hit: number | null, full: number, dt: number): number {
  const goal = hit === null ? full : Math.min(full, Math.max(CHASE.minDistance, hit - CHASE.clipMargin));
  if (goal <= current) return goal;
  return Math.min(goal, current + (goal - current) * damp(CHASE.clipRelease, dt));
}

/**
 * Something low between the car and the camera (another car behind, a bank of earth when it drives down one): the
 * camera goes up over it instead of through it, `step` m at a time to `most`, as far as a ball of `ball` m gets by.
 * It rises at `up` a second and comes back down at `down`.
 */
export const RISE = { step: 0.5, most: 4, ball: 0.35, up: 9, down: 1.8 };

/** How much higher the camera has to be (m) to see over what's in the way: the first height that isn't `blocked`, or the most if they all are. */
export function riseOver(blocked: (up: number) => boolean): number {
  for (let up = 0; up < RISE.most; up += RISE.step) if (!blocked(up)) return up;
  return RISE.most;
}

/** The camera's rise a step later: up quickly, down slowly (so it doesn't bob as cars go by). */
export const stepRise = (now: number, goal: number, dt: number) => now + (goal - now) * damp(goal > now ? RISE.up : RISE.down, dt);

/** How much higher the camera goes (m) when a wall has pressed it in to `clip` meters from the car's roof. */
export function compressedLift(clip: number): number {
  return Math.max(0, CHASE.liftFrom - clip) * CHASE.liftPerMeter;
}

/** Extra distance behind the car (m) for its forward acceleration (m/s^2): positive is farther. */
export function cameraPull(forwardAccel: number): number {
  const a = Math.max(-CHASE.maxAccel, Math.min(CHASE.maxAccel, forwardAccel));
  return Math.max(-CHASE.maxPullIn, Math.min(CHASE.maxPullBack, a * CHASE.pullPerAccel));
}

/** Shake strength (0..1) for a crash that changed the car's speed by `dv` m/s. */
export function crashShake(dv: number): number {
  return Math.min(1, Math.max(0, dv / CHASE.shakeImpact));
}

/** Camera jolt (m: sideways, up) for a shake strength at a time (s): a quick, uneven wobble. */
export function shakeOffset(strength: number, time: number): [number, number] {
  const a = strength * CHASE.shake;
  if (a === 0) return [0, 0];
  return [
    a * (0.7 * Math.sin(time * 41) + 0.3 * Math.sin(time * 67 + 1.3)),
    a * (0.7 * Math.sin(time * 53 + 0.7) + 0.3 * Math.sin(time * 79)),
  ];
}

/** Field of view (degrees) at a speed. */
export function speedFov(speed: number): number {
  return CHASE.fov + Math.min(Math.abs(speed), CHASE.maxSpeed) * CHASE.fovPerSpeed;
}

/** Share of the way to move toward a goal this frame, for exponential smoothing at any frame rate. */
export function damp(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * Math.max(0, dt));
}

/**
 * Camera position and look-at point for a car at `car`, facing the ground direction
 * (fx, fz), at a speed (m/s), with `pull` meters of extra distance (see cameraPull).
 */
export function chaseView(car: Vec3, fx: number, fz: number, speed: number, pull = 0): ChaseView {
  const len = Math.hypot(fx, fz) || 1;
  const [dx, dz] = [fx / len, fz / len];
  const s = Math.min(Math.abs(speed), CHASE.maxSpeed);
  const back = CHASE.distance + CHASE.distancePerSpeed * s + pull;
  const up = CHASE.height + CHASE.heightPerSpeed * s;
  return {
    position: [car[0] - dx * back, car[1] + up, car[2] - dz * back],
    lookAt: [car[0] + dx * CHASE.lookAhead, car[1] + CHASE.lookHeight, car[2] + dz * CHASE.lookAhead],
  };
}

/** The ground direction the view is built along: the camera's own, or turned round while looking back. */
export function viewDirection(dir: [number, number], lookBack: boolean): [number, number] {
  return lookBack ? [-dir[0], -dir[1]] : dir;
}

/**
 * Turns the camera's ground direction toward the car's by `t` (0..1), along the shorter
 * way round. Returns a unit vector; keeps the old one if the car points straight up or down.
 */
export function turnToward(cur: [number, number], goal: [number, number], t: number): [number, number] {
  const gl = Math.hypot(goal[0], goal[1]);
  if (gl < 1e-3) return cur;
  const a = Math.atan2(cur[1], cur[0]);
  const b = Math.atan2(goal[1], goal[0]);
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  const r = a + d * Math.max(0, Math.min(1, t));
  return [Math.cos(r), Math.sin(r)];
}

/**
 * A livelier chase camera, on the same view as above (`chaseView`): the test track's for
 * now, the game's once the new car physics goes in. With speed it backs off only gently:
 * the view widens and the camera comes in part of the way to match, so the car shrinks a
 * little while the road stretches past; and it never swings round the car in a drift (the
 * player said no to that). What it adds:
 *
 * - **Gas, brake and gears**: hangs back a little on the gas and dips in on the brakes
 *   (`pull`), and comes in a little at each upshift, then eases back (`shift`).
 * - **Speed**: the view widens more toward top speed (`fovPerSpeed`). (It had a faint rumble
 *   too, until the player took it for a fault: in a fast car it shook, and went on after slowing down.)
 * - **Bumps and hits**: it follows the car's height on a soft spring (`bounce`), so it rides
 *   over curbs and dips a little on a landing; a crash punches it in (`punch`) as well as
 *   shaking it.
 * - **Corners**: it leans slightly into the turn with the car's sideways pull (`tilt`, at
 *   most 1.5 degrees: more could make people dizzy).
 */
export const LIVELY = {
  /**
   * This far behind (m) and this high at a standstill. With speed the view widens and the
   * camera comes in `match` of the way that would keep the car's size on screen, plus
   * `distancePerSpeed` m per m/s: it still backs off, but gently (the player found the full
   * back-off too far, even in first gear, and none at all too little). The car shows about
   * 80% of its standing size at top speed.
   */
  distance: 6.6,
  distancePerSpeed: 0.015,
  match: 0.5,
  height: 2.45,
  pull: { perAccel: 0.06, back: 0.25, in: 0.5 },
  shift: { in: 0.15, time: 0.6 },
  fovPerSpeed: 0.3,
  bounce: { hz: 2.2, damping: 0.55 },
  punch: { in: 0.9, decay: 6, from: 3 },
  /** Kept small: more leaning made the player worry about motion sickness. */
  tilt: { perG: 1.2, most: 1.5, rate: 3 },
};

/** Extra distance behind the car (m) for its forward acceleration (m/s^2), livelier than `cameraPull`. */
export function livelyPull(forwardAccel: number): number {
  const a = Math.max(-CHASE.maxAccel, Math.min(CHASE.maxAccel, forwardAccel));
  return Math.max(-LIVELY.pull.in, Math.min(LIVELY.pull.back, a * LIVELY.pull.perAccel));
}

/** How far in (m) the camera is `t` s after an upshift: quickly in, then eased back out. */
export function shiftIn(t: number): number {
  const s = LIVELY.shift;
  if (t < 0 || t >= s.time) return 0;
  const x = t / s.time;
  const k = x < 0.2 ? x / 0.2 : 1 - (x - 0.2) / 0.8;
  return s.in * k * k * (3 - 2 * k);
}

/** Field of view (degrees) at a speed, widening more than `speedFov`. */
export function livelyFov(speed: number): number {
  return CHASE.fov + Math.min(Math.abs(speed), CHASE.maxSpeed) * LIVELY.fovPerSpeed;
}

/** A soft spring following a height: where it is and how fast it moves. */
export interface Spring {
  y: number;
  v: number;
}

/** One step of the camera's height spring toward the car's height `target` (a little bouncy: it rides bumps and dips on landings). */
export function stepBounce(s: Spring, target: number, dt: number): Spring {
  const w = 2 * Math.PI * LIVELY.bounce.hz;
  const h = Math.min(dt, 1 / 30);
  const a = w * w * (target - s.y) - 2 * LIVELY.bounce.damping * w * s.v;
  const v = s.v + a * h;
  return { y: s.y + v * h, v };
}

/** The crash punch (m in) for a speed change of `dv` m/s, and its strength after `dt` s. */
export function punchFor(dv: number): number {
  const p = LIVELY.punch;
  return Math.min(1, Math.max(0, (dv - p.from) / CHASE.shakeImpact)) * p.in;
}
export function fadePunch(punch: number, dt: number): number {
  return punch * (1 - damp(LIVELY.punch.decay, dt));
}

/** The camera's lean (rad) easing toward the car's sideways pull (m/s^2, + to the car's left); turned by minus this about its view line, it leans into the turn. */
export function stepTilt(tilt: number, leftAccel: number, dt: number): number {
  const t = LIVELY.tilt;
  const goal = Math.max(-t.most, Math.min(t.most, (leftAccel / 9.81) * t.perG)) * (Math.PI / 180);
  return tilt + (goal - tilt) * damp(t.rate, dt);
}

/** The livelier view: as `chaseView`, with its own distance and height (`LIVELY`), coming in part of the way as the view widens, so it only backs off gently with speed. */
export function livelyView(car: Vec3, fx: number, fz: number, speed: number, pull = 0): ChaseView {
  const len = Math.hypot(fx, fz) || 1;
  const [dx, dz] = [fx / len, fz / len];
  const s = Math.min(Math.abs(speed), CHASE.maxSpeed);
  const half = (deg: number) => Math.tan((deg * Math.PI) / 360);
  const keep = 1 + (half(livelyFov(0)) / half(livelyFov(speed)) - 1) * LIVELY.match;
  const back = LIVELY.distance * keep + LIVELY.distancePerSpeed * s + pull;
  const up = LIVELY.height * (0.5 + 0.5 * keep);
  return {
    position: [car[0] - dx * back, car[1] + up, car[2] - dz * back],
    lookAt: [car[0] + dx * CHASE.lookAhead, car[1] + CHASE.lookHeight, car[2] + dz * CHASE.lookAhead],
  };
}
