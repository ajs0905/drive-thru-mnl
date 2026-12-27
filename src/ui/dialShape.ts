/**
 * The speedometer's shape (Dial.tsx), in its own drawing units: a low arch closed by a flat
 * bottom, and a row of blocks for the revs along the inside of the arch.
 */
export const DIAL = { width: 154, height: 52, blocks: 14, red: 2 };

/** The arch: half its width at the bottom, its height, and where its top is. */
const ARCH = { half: 74, rise: 43, top: 2.5 };
const CX = DIAL.width / 2;
const RADIUS = (ARCH.half ** 2 + ARCH.rise ** 2) / (2 * ARCH.rise);
const CY = ARCH.top + RADIUS;
/** The revs' blocks: from this far inside the arch, this deep from the first to the last, over this angle to each side, this far apart (degrees). */
const REVS = { inside: 6.4, from: 4, to: 6, side: 47, gap: 1.2 };

const at = (r: number, degrees: number) => {
  const a = (degrees * Math.PI) / 180;
  return `${(CX + r * Math.sin(a)).toFixed(2)} ${(CY - r * Math.cos(a)).toFixed(2)}`;
};

/** The edge: one closed line from the middle of the bottom, clockwise. */
export const DIAL_EDGE = 'M77 49.2H10.62Q3.02 49.2 7.62 39.67A84.37 84.37 0 0 1 146.38 39.67Q150.98 49.2 143.38 49.2Z';

/** The nitro tank on the edge, which counts as 300 long: each of its three parts, and the gap between two. */
export const TANK = { part: 96.5, gap: 3.5 };

/** The revs' blocks, from the left. */
export const REV_BLOCKS: string[] = Array.from({ length: DIAL.blocks }, (_, i) => {
  const step = (2 * REVS.side) / DIAL.blocks;
  const [a, b] = [i * step - REVS.side + REVS.gap / 2, (i + 1) * step - REVS.side - REVS.gap / 2];
  const outer = RADIUS - REVS.inside;
  const inner = outer - REVS.from - ((REVS.to - REVS.from) * i) / (DIAL.blocks - 1);
  return `M${at(inner, a)}L${at(outer, a)}A${outer.toFixed(2)} ${outer.toFixed(2)} 0 0 1 ${at(outer, b)}L${at(inner, b)}A${inner.toFixed(2)} ${inner.toFixed(2)} 0 0 0 ${at(inner, a)}Z`;
});

/** How many blocks are lit at `revs` (a share of the red line). */
export const litBlocks = (revs: number) => Math.round(Math.max(0, Math.min(1, revs)) * DIAL.blocks);

/** What the gear says: 1, 2, 3..., N standing still, or R backing up. */
export const gearName = (gear: number) => (gear < 0 ? 'R' : gear === 0 ? 'N' : String(gear));

/** What the speed says (km/h) at `speed` m/s. Under 1 it's 0: a car standing still wobbles by a hair (up to 0.5 km/h), and that isn't driving. */
export const kmhShown = (speed: number) => {
  const kmh = Math.abs(speed) * 3.6;
  return kmh < 1 ? 0 : Math.round(kmh);
};
