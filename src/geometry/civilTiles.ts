/** The road works' materials (scene/civilMaterials.ts paints them) and how many meters one picture of each covers, along and across. */
export const TILE = {
  wall: [12, 1], cast: [6, 6], grass: [9, 9], dirt: [7, 7], slab: [8, 8], paint: [2, 2], /** Paint lying on the road. */ line: [2, 2], plaster: [8, 8],
  /** Roads: 40 m along, their whole width across. `tar` has no lines; the number is the lanes. */
  tar: [40, 12], r5: [40, 19.92], r3: [40, 12.24], r2: [40, 8.4], r1: [40, 4.4],
} satisfies Record<string, [number, number]>;

export type Mat = keyof typeof TILE;
