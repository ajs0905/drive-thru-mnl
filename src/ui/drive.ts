/**
 * The loading screen after PLAY: how full its bar is and what it says. The bar follows
 * the real steps: the map's download to 70%, then building the city, the physics engine,
 * the collisions and placing the car. Going back to the menu and pressing PLAY again
 * keeps the city, so only the last three are left and they get the whole bar.
 */

/** Where the drive's own loading is, once the city is up. */
export const STEP = { engine: 0, solid: 1, car: 2, done: 3 } as const;

const DRIVE_STEPS = ['Loading the physics', 'Making the city solid', 'Placing your car'];

const DOWNLOADED = 0.7;
const BUILT = 0.85;

/** What the map counts when the page doesn't have it yet (How it's built); tests/mapCounts.test.ts checks them against bgc.json. */
export const MAP_COUNTS = { buildings: 11685, roads: 3536 };

const fmt = (n: number) => n.toLocaleString('en-US');

export const cityCounts = ({ buildings, roads } = MAP_COUNTS) => `${fmt(buildings)} buildings and ${fmt(roads)} roads`;

export interface Loading {
  /** Share of the map downloaded (0..1). */
  downloaded: number;
  /** The map's counts, once it's downloaded. */
  counts?: { buildings: number; roads: number };
  /** The city's meshes are up. */
  built: boolean;
  /** One of STEP. */
  step: number;
  /** The city was already up when PLAY was pressed. */
  again: boolean;
}

export function loadProgress({ downloaded, counts, built, step, again }: Loading): { done: number; text: string } {
  if (!counts) return { done: DOWNLOADED * Math.max(0, Math.min(1, downloaded)), text: 'Downloading the map' };
  if (!built) return { done: DOWNLOADED, text: `Building ${cityCounts(counts)}` };
  if (step >= STEP.done) return { done: 1, text: 'Ready' };
  const from = again ? 0 : BUILT;
  return { done: from + ((1 - from) * step) / DRIVE_STEPS.length, text: DRIVE_STEPS[step] };
}

/** What the welcome card lists (ui/Welcome.tsx): free roam always, the modes and cars once they're in. */
export const WELCOME_ROWS: { title: string; text: string }[] = [
  { title: 'FREE ROAM', text: 'Explore the city, test the handling and find your own shortcuts.' },
  { title: 'MODES', text: 'Cargo runs pay pesos for on-time deliveries with the cargo in one piece.' },
  { title: 'CARS', text: 'Save up your pesos for faster cars.' },
  { title: 'WHERE', text: 'MODES / CARS is at the top right and in the pause menu.' },
];
