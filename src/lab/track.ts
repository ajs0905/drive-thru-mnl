/**
 * The test track's layout, as plain data both engines build the same way (lab/session.ts) and
 * the scene draws (lab/LabScene.tsx). three.js space: y up, the ground's top at y = 0. The
 * start faces +z down the straight.
 *
 * - The straight: 420 m, a line every 100 m, for 0 to 100 km/h, top speed and braking.
 * - Skidpads: circles of 30 and 50 m radius, for cornering grip.
 * - A slalom (cones 18 m apart) and a double lane change.
 * - An open lot for drifting, with a cone to drift round.
 * - Curbs, a ramp and a concrete wall.
 * - A row of parked cars, a loop of three traffic cars, and a garden of street props.
 */
import { v3, type Vec3 } from '../physics/vec';
import type { BoxDef, LooseDef } from '../physics/world';

export const TRACK_SIZE = 760;

export type PropKind = 'cone' | 'bin' | 'hydrant' | 'planter' | 'lamp' | 'sign';

/** Street props: their size (half, m) and mass (kg), as in the game (geometry/dressing.ts). */
export const PROPS: Record<PropKind, { half: Vec3; mass: number; color: string }> = {
  cone: { half: v3(0.2, 0.36, 0.2), mass: 4, color: '#f27a1a' },
  bin: { half: v3(0.3, 0.5, 0.3), mass: 15, color: '#2f5d3a' },
  hydrant: { half: v3(0.2, 0.4, 0.2), mass: 50, color: '#c4302b' },
  planter: { half: v3(0.9, 0.4, 0.4), mass: 180, color: '#8d8a82' },
  lamp: { half: v3(0.15, 2.25, 0.15), mass: 60, color: '#4a4f57' },
  sign: { half: v3(0.3, 1.2, 0.05), mass: 25, color: '#e8ecf3' },
};

export interface LooseItem {
  kind: PropKind | 'parked';
  def: LooseDef;
}

/** A spot to jump to: where the car stands and the way it faces (yaw, about y; 0 faces +z). */
export interface Spot {
  name: string;
  p: Vec3;
  yaw: number;
}

export interface Track {
  fixed: (BoxDef & { color: string })[];
  loose: LooseItem[];
  spots: Spot[];
  /** The traffic loop's corners, driven in order. */
  loop: Vec3[];
  /** Painted on the ground: lines (pairs of points), circles (center, radius) and labels. */
  paint: { lines: [Vec3, Vec3][]; circles: { c: Vec3; r: number }[]; labels: { p: Vec3; text: string }[] };
}

const cone = (x: number, z: number): LooseItem => ({ kind: 'cone', def: { center: v3(x, PROPS.cone.half.y + 0.002, z), half: PROPS.cone.half, mass: PROPS.cone.mass, friction: 0.7, damping: [0.4, 0.6], ccd: true, asleep: true } });
const prop = (kind: PropKind, x: number, z: number, yaw = 0): LooseItem => ({
  kind,
  def: { center: v3(x, PROPS[kind].half.y + 0.002, z), half: PROPS[kind].half, yaw, mass: PROPS[kind].mass, friction: 0.6, restitution: 0.1, damping: [0.3, 0.5], ccd: true, asleep: true },
});
/**
 * A parked car: a box the size of a sedan and about a sedan's weight, sliding easily on the
 * ground; lab/session.ts gives it a car's feel on it (rolls along its length, grips sideways
 * low down, so a hard side hit from a fast car tips it over).
 */
export const PARKED_HALF = v3(0.95, 0.72, 2.2);
export const PARKED = {
  mass: 1150,
  side: 0.85,
  roll: 0.03,
  /**
   * A hard side hit tips it, by the hitting car's speed into its side (m/s) times that car's
   * mass over `mass` (a heavier car hits harder): from `from` it rocks up and falls back, from
   * `side` it goes onto its side, from `over` it may roll on over. `rates` gives the roll rate
   * (rad/s) at each of those and at `most`; between them it eases from one to the next. It
   * never flies: it rises at most `rise` m/s (the player found flying cars too much).
   */
  tip: { from: 16, side: 23, over: 28, most: 36, mass: 1300, rates: [0.7, 1.7, 2.2, 2.5], rise: 1.2 },
};
const parked = (x: number, z: number, yaw: number): LooseItem => ({
  kind: 'parked',
  def: { center: v3(x, PARKED_HALF.y + 0.04, z), half: PARKED_HALF, yaw, mass: PARKED.mass, friction: 0.15, restitution: 0.05, damping: [0.05, 0.3], ccd: true, asleep: true },
});

export function buildTrack(): Track {
  const fixed: Track['fixed'] = [];
  const loose: LooseItem[] = [];
  const lines: [Vec3, Vec3][] = [];
  const circles: { c: Vec3; r: number }[] = [];
  const labels: { p: Vec3; text: string }[] = [];

  // The ground: one big slab.
  fixed.push({ center: v3(0, -0.5, 200), half: v3(TRACK_SIZE / 2, 0.5, TRACK_SIZE / 2), friction: 0.9, color: '#3a3d42' });

  // The straight: edges, and a line every 100 m.
  lines.push([v3(-7, 0, -20), v3(-7, 0, 440)], [v3(7, 0, -20), v3(7, 0, 440)]);
  for (let z = 0; z <= 400; z += 100) {
    lines.push([v3(-7, 0, z), v3(7, 0, z)]);
    labels.push({ p: v3(-11, 0, z), text: `${z} m` });
  }
  labels.push({ p: v3(0, 0, -12), text: 'STRAIGHT' });

  // Skidpads.
  circles.push({ c: v3(-80, 0, 90), r: 30 }, { c: v3(-110, 0, 240), r: 50 });
  labels.push({ p: v3(-80, 0, 90), text: 'SKIDPAD 30 M' }, { p: v3(-110, 0, 240), text: 'SKIDPAD 50 M' });

  // Slalom: cones every 18 m.
  for (let i = 0; i < 10; i++) loose.push(cone(40, 40 + i * 18));
  labels.push({ p: v3(40, 0, 25), text: 'SLALOM' });

  // Double lane change: gates of cones, 3.5 m wide, shifted a lane over and back.
  const gates: [number, number][] = [
    [0, 40],
    [0, 55],
    [3.6, 75],
    [3.6, 88],
    [0, 108],
    [0, 122],
  ];
  for (const [dx, z] of gates) loose.push(cone(80 + dx - 1.75, z), cone(80 + dx + 1.75, z));
  labels.push({ p: v3(80, 0, 25), text: 'LANE CHANGE' });

  // The drift lot: open, with a cone to go round.
  lines.push([v3(130, 0, 20), v3(300, 0, 20)], [v3(300, 0, 20), v3(300, 0, 200)], [v3(300, 0, 200), v3(130, 0, 200)], [v3(130, 0, 200), v3(130, 0, 20)]);
  loose.push(cone(215, 110));
  circles.push({ c: v3(215, 0, 110), r: 12 });
  labels.push({ p: v3(215, 0, 30), text: 'DRIFT LOT' });

  // Curbs (15 cm), a ramp and a concrete wall.
  for (let i = 0; i < 12; i++) fixed.push({ center: v3(-30 + (i % 2) * 0.6, 0.075, 300 + i * 4), half: v3(1.6, 0.075, 0.25), friction: 0.8, color: '#c9c9c4' });
  labels.push({ p: v3(-30, 0, 292), text: 'CURBS' });
  fixed.push({ center: v3(-30, 0.45, 370), half: v3(3, 0.15, 6), pitch: -0.12, friction: 0.9, color: '#6b6f76' });
  labels.push({ p: v3(-30, 0, 358), text: 'RAMP' });
  fixed.push({ center: v3(-160, 0.6, 100), half: v3(0.4, 0.6, 90), friction: 0.3, color: '#9a9a96' });
  fixed.push({ center: v3(-150, 0.6, 210), half: v3(6, 0.6, 0.4), friction: 0.3, color: '#9a9a96' });
  labels.push({ p: v3(-150, 0, 100), text: 'WALL' });

  // Parked cars: a row along a curb line, then a few across.
  lines.push([v3(-37.5, 0, 30), v3(-37.5, 0, 160)]);
  for (let i = 0; i < 6; i++) loose.push(parked(-40, 40 + i * 6, 0));
  for (let i = 0; i < 3; i++) loose.push(parked(-40 + i * 2.6, 110, Math.PI / 2));
  labels.push({ p: v3(-46, 0, 30), text: 'PARKED' });

  // Props in rows.
  const kinds: PropKind[] = ['bin', 'hydrant', 'planter', 'lamp', 'sign'];
  kinds.forEach((k, row) => {
    for (let i = 0; i < 5; i++) loose.push(prop(k, 40 + i * 4, 320 + row * 12, k === 'planter' ? Math.PI / 2 : 0));
  });
  labels.push({ p: v3(48, 0, 308), text: 'PROPS' });

  // The traffic loop.
  const loop = [v3(190, 0, 250), v3(290, 0, 250), v3(290, 0, 420), v3(190, 0, 420)];
  loop.forEach((a, i) => lines.push([a, loop[(i + 1) % loop.length]]));
  labels.push({ p: v3(240, 0, 240), text: 'TRAFFIC' });

  const spots: Spot[] = [
    { name: 'Start', p: v3(0, 0, 0), yaw: 0 },
    { name: 'Skidpad', p: v3(-50, 0, 90), yaw: 0 },
    { name: 'Slalom', p: v3(40, 0, 10), yaw: 0 },
    { name: 'Lane change', p: v3(80, 0, 0), yaw: 0 },
    { name: 'Drift lot', p: v3(150, 0, 40), yaw: Math.PI / 4 },
    { name: 'Curbs and ramp', p: v3(-30, 0, 270), yaw: 0 },
    { name: 'Wall', p: v3(-140, 0, 40), yaw: -Math.PI / 2 + 0.25 },
    { name: 'Parked cars', p: v3(-30, 0, 10), yaw: 0 },
    { name: 'Props', p: v3(48, 0, 280), yaw: 0 },
    { name: 'Traffic', p: v3(240, 0, 220), yaw: 0 },
  ];
  return { fixed, loose, spots, loop, paint: { lines, circles, labels } };
}
