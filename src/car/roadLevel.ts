/**
 * The height of the road a car is on, as roads give theirs (`z`, m over the streets), from
 * the height of its body: `above` is how far over its road a body rides. Wheels working and
 * small bumps don't count: near street level it's 0, and it goes below that only down in a
 * cut (C5 by SM Aura).
 */
export const roadLevel = (height: number, above: number): number => {
  const z = height - above;
  return z > -0.65 ? Math.max(0, z) : z;
};
