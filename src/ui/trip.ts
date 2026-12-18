/** A drive the tablet starts with a loading screen: to a run's pickup, or to the garage. */
export interface Trip {
  /** The place's name, on the loading screen. */
  to: string;
  /** How far by road (m), if known. */
  meters: number | null;
  /** The run it starts, or none for the garage. */
  run?: string;
}

/**
 * The trip's loading screens (ui/TripLoading.tsx, trip.css), in ms. From the start: the
 * screen is covered and the car can be moved; the earliest it leaves, and the latest (it
 * waits for the game to run evenly again, see `isSteady`). From leaving: the game comes
 * back under it, and it's gone, and the countdown (or the driving) starts.
 */
export const TRIP = { covered: 350, leave: 2700, latest: 6500, arrive: 450, done: 1550 };

/** Frames in a row that have to come evenly. */
export const STEADY_FRAMES = 24;

/**
 * Whether the game draws evenly (the new place's tiles, shadows and shaders are in): none of
 * the last frames (seconds each) took much longer than the usual one. A slow device that's
 * evenly slow counts too.
 */
export function isSteady(frames: readonly number[]): boolean {
  if (frames.length < STEADY_FRAMES) return false;
  const last = frames.slice(-STEADY_FRAMES).sort((a, b) => a - b);
  return last[last.length - 1] < last[last.length >> 1] * 1.6 + 0.004;
}

/** A place's name on one line: as big as fits in `width`, 36 at most. */
export function placeSize(name: string, width = 650): number {
  return Math.min(36, width / (Math.max(1, name.length) * 0.66));
}
