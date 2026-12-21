/**
 * The tire: how much grip it gives for how much it slips. Grip rises with slip to a peak,
 * then falls off toward the sliding grip, the shape real tires have (and every driving
 * game's tire model, in some form): at the peak the car corners hardest; past it the tire
 * slides and grips less, which is what makes a slide a slide. Pure.
 *
 * - Sideways (`lateral`): by the slip angle, the angle between where the tire points and
 *   where it's going (radians).
 * - Along (`grip`, `slides`): the drive or the brakes ask for a force; up to the tire's
 *   grip it gets it, past that the wheel spins or locks and the tire only gives its
 *   sliding grip. The two share one budget (`combine`): a tire spinning or locked has
 *   little left for cornering, which is why a handbrake turn swings the tail out and
 *   flooring it in a corner does too in a rear-wheel-drive car.
 */
import { clamp } from './vec';

export interface TireCurve {
  /** Grip at the peak (the friction coefficient: 1 holds the car's weight sideways at 1 g). */
  grip: number;
  /** Slip angle at the peak (radians). */
  peak: number;
  /** Grip when fully sliding, as a share of the peak. */
  slide: number;
  /** How quickly it falls from the peak to the sliding grip past the peak (in slip angles of `peak`). */
  falloff: number;
  /** Grip falls this much per share of load over the tire's usual load (load sensitivity). */
  load: number;
}

/** The share of the peak grip at a slip angle (radians, unsigned): rises to 1 at `peak`, then eases to `slide`. */
export function lateralShare(c: TireCurve, slip: number): number {
  const x = Math.abs(slip) / c.peak;
  if (x < 1) return x * (2 - x);
  return c.slide + (1 - c.slide) * Math.exp(-(x - 1) / c.falloff);
}

/** The friction coefficient for a load (N) on a tire whose usual load is `nominal` N. */
export function gripFor(c: TireCurve, load: number, nominal: number): number {
  return c.grip * clamp(1 - c.load * (load / nominal - 1), 0.6, 1.25);
}

/**
 * One tire's force in its own frame (N): `along` its rolling direction, `across` to its left.
 * `limit` is its grip times its load. `asked` is what the drive or brakes want along (N);
 * `lateral` is the sideways force the slip curve gives (N, signed). Past the grip, the wheel
 * spins or locks: it gives `slide` of the grip along, and what's left of the budget across.
 * `power` (1 or more) weighs drive heavier than braking in the budget.
 */
export function combine(limit: number, asked: number, lateral: number, slide: number, power = 1): { along: number; across: number; slipping: boolean } {
  if (limit <= 0) return { along: 0, across: 0, slipping: false };
  if (Math.abs(asked) > limit) {
    const along = Math.sign(asked) * limit * slide;
    const left = Math.sqrt(Math.max(0, (limit * slide) ** 2 - along * along * 0.75));
    return { along, across: clamp(lateral, -left, left), slipping: true };
  }
  // Both within the budget: the sideways force takes what the drive leaves (an ellipse). Drive (not braking) counts up to `power` times while cornering: on the gas a tire has less left for the corner (going straight it gets all its grip).
  const k = 1 + (power - 1) * Math.min(1, Math.abs(lateral) / (0.3 * limit));
  const used = Math.min(limit, Math.abs(asked) * k);
  const left = Math.sqrt(Math.max(0, limit * limit - used * used));
  return { along: asked, across: clamp(lateral, -left, left), slipping: false };
}
