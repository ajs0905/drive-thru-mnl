/**
 * The time of day: a setting (Day, Sunset, Night, or Auto, which goes round all three as
 * you drive) and the clock behind Auto. Plain numbers, no drawing: the looks themselves
 * are in looks.ts, and scene/DayCycle.tsx puts the two together.
 */
export type TimeOfDay = 'day' | 'sunset' | 'night';
export type TimeSetting = 'auto' | TimeOfDay;
export const TIME_SETTINGS: TimeSetting[] = ['auto', 'day', 'sunset', 'night'];
export const TIME_NAMES: Record<TimeSetting, string> = { auto: 'Auto', day: 'Day', sunset: 'Sunset', night: 'Night' };

/** Auto's round: how long each time lasts, its slow change into the next one included (s). Only time spent driving counts. */
export const CYCLE: { time: TimeOfDay; lasts: number }[] = [
  { time: 'day', lasts: 360 },
  { time: 'sunset', lasts: 240 },
  { time: 'night', lasts: 360 },
];
/** How long one time takes to turn into the next (s). */
export const BLEND = 75;

/** Where the light is between two times: `t` is 0 at `from`, 1 at `to`. */
export interface TimeBlend {
  from: TimeOfDay;
  to: TimeOfDay;
  t: number;
}

/** Auto's time of day after this many seconds of driving (it starts at day, and goes round). */
export function cycleAt(seconds: number): TimeBlend {
  const round = CYCLE.reduce((sum, c) => sum + c.lasts, 0);
  let left = ((seconds % round) + round) % round;
  for (let i = 0; i < CYCLE.length; i++) {
    const { time, lasts } = CYCLE[i];
    if (left < lasts || i === CYCLE.length - 1) return { from: time, to: CYCLE[(i + 1) % CYCLE.length].time, t: Math.max(0, Math.min(1, (left - (lasts - BLEND)) / BLEND)) };
    left -= lasts;
  }
  return { from: 'day', to: 'day', t: 0 };
}

/** When this time starts in Auto's round (s): switching to Auto goes on from the time that's showing. */
export function startOf(time: TimeOfDay): number {
  const at = CYCLE.findIndex((c) => c.time === time);
  return CYCLE.slice(0, at).reduce((sum, c) => sum + c.lasts, 0);
}

/** A saved or typed setting, Auto for anything else. */
export function parseTime(value: string | null | undefined): TimeSetting {
  return TIME_SETTINGS.find((t) => t === value) ?? 'auto';
}

/** The setting after this one (by 1 or -1), going round. */
export function stepTime(setting: TimeSetting, by: number): TimeSetting {
  const n = TIME_SETTINGS.length;
  return TIME_SETTINGS[(TIME_SETTINGS.indexOf(setting) + by + n) % n];
}
