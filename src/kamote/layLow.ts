/**
 * COPS ALERTED after a cargo run with violations (the cops stay off during runs): the
 * LAY LOW bar. Pure. It takes `from` violations in a delivered run (a failed one has cost
 * its pay already): then it starts at `base` s, plus `perViolation` s for each one past those (at most `most`), and drains as the player drives on (`HIDE.layLow` times as
 * fast parked in a parking deck's hiding bay, kamote/hideouts.ts). A violation no cop sees
 * adds `unseen` s back; one a cop sees starts a chase (the game session's call). While
 * it's up, violations go by the real rules (the posted limits: kamote/violations.ts),
 * and runs and teleports wait.
 */

import { HIDE } from './hideouts';

export const LAY_LOW = { from: 6, base: 30, perViolation: 5, most: 90, unseen: 10 };

export interface LayLow {
  /** Seconds left, and the longest it has been (the bar's full width). */
  left: number;
  total: number;
  /** Where the run ended (the drop-off's name), for the banner. */
  near: string;
}

/** The bar after a run with `violations` violations (under `LAY_LOW.from`: no bar). */
export function newLayLow(violations: number, near: string): LayLow | null {
  if (violations < LAY_LOW.from) return null;
  const total = Math.min(LAY_LOW.most, LAY_LOW.base + LAY_LOW.perViolation * (violations - LAY_LOW.from));
  return { left: total, total, near };
}

/** A violation no cop saw: time back on the bar (it can grow past where it started, up to `most`). */
export function unseenViolation(l: LayLow): LayLow {
  const left = Math.min(LAY_LOW.most, l.left + LAY_LOW.unseen);
  return { ...l, left, total: Math.max(l.total, left) };
}

/** One step: the bar drains (faster `hiding` in a bay); null once it's empty (the cops stand down). */
export function stepLayLow(l: LayLow, dt: number, hiding = false): LayLow | null {
  const left = l.left - dt * (hiding ? HIDE.layLow : 1);
  return left > 0 ? { ...l, left } : null;
}
