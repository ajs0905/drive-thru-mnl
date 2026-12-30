/**
 * Driving close by another car, fast: the push of air as it goes by. The camera leans about a
 * degree away from it and straight back, and the screen's edges blur a little for that moment
 * (where the speed blur is on, scene/SpeedBlur.tsx). No shake. Pure; scene/Car.tsx looks for
 * the cars.
 */
export const CLOSE_PASS = {
  /** The player over this (m/s), going by at least this much faster than the other car or toward it (m/s): all of the nudge from `full` on. */
  over: 13,
  by: 10,
  full: 28,
  /** Room between the two cars' sides (m): closer than `near`, all of it; none from `none` on. */
  near: 0.7,
  none: 3.4,
  /** The lean (degrees), and the edges' blur (car/speedBlur.ts strength), at the most. */
  lean: 1,
  blur: 0.045,
  /** In and out again (s), and at least this long from one to the next: a row of cars isn't a drum. */
  in: 0.07,
  out: 0.28,
  rest: 0.45,
};

const clamp = (v: number) => Math.max(0, Math.min(1, v));

/** How hard a pass is felt (0 to 1): `gap` m between their sides, going by at `by` m/s, the player at `speed` m/s. */
export function passStrength(gap: number, by: number, speed: number): number {
  const P = CLOSE_PASS;
  if (Math.abs(speed) < P.over || by < P.by) return 0;
  return clamp((P.none - gap) / (P.none - P.near)) * (0.4 + 0.6 * clamp((by - P.by) / (P.full - P.by)));
}

export class ClosePass {
  private side = 0;
  private strength = 0;
  private time = Infinity;

  /** A car going by on the left (+1) or the right (-1). */
  by(side: number, strength: number) {
    if (strength <= 0 || this.time < CLOSE_PASS.rest) return;
    [this.side, this.strength, this.time] = [Math.sign(side) || 1, clamp(strength), 0];
  }

  step(dt: number) {
    this.time += dt;
  }

  /** How much of it shows now (0 to 1). */
  get show(): number {
    const P = CLOSE_PASS;
    const t = this.time;
    if (t >= P.in + P.out) return 0;
    const x = t < P.in ? t / P.in : 1 - (t - P.in) / P.out;
    return this.strength * x * x * (3 - 2 * x);
  }

  /** The lean (rad, + to the left), away from the car. */
  get lean(): number {
    return (-this.side * this.show * CLOSE_PASS.lean * Math.PI) / 180;
  }

  get blur(): number {
    return this.show * CLOSE_PASS.blur;
  }
}

/** A car near the player, in the player's car's frame: its middle ahead and to the left (m), its half size along and across there (m), and how fast it's coming the other way past the player (m/s, + going backward past them). */
export interface PassedCar {
  id: number;
  along: number;
  left: number;
  half: [number, number];
  by: number;
}

/** Watches the cars near the player and tells of each once, as it draws level: its side and how hard it's felt. */
export class PassWatch {
  private readonly ahead = new Map<number, number>();

  look(cars: readonly PassedCar[], own: readonly [number, number], speed: number): { side: number; strength: number } | null {
    let best: { side: number; strength: number } | null = null;
    const here = new Set<number>();
    for (const c of cars) {
      here.add(c.id);
      const was = this.ahead.get(c.id);
      this.ahead.set(c.id, c.along);
      // From ahead of the player's middle to behind it since the last look.
      if (was === undefined || was <= 0 || c.along > 0) continue;
      const strength = passStrength(Math.abs(c.left) - c.half[1] - own[1], c.by, speed);
      if (strength > (best?.strength ?? 0)) best = { side: Math.sign(c.left) || 1, strength };
    }
    for (const id of this.ahead.keys()) if (!here.has(id)) this.ahead.delete(id);
    return best;
  }
}
