/**
 * How hard the cops' strikes land, by alert level (K5). Pure numbers. Which play comes when
 * is kamote/ai/director.ts's and levels.ts's; the moves (kamote/ai/moves.ts starts them,
 * kamote/ai/brain.ts drives them, scene/copBody.ts lands them):
 *
 * - **Shunt**: from right behind into the back bumper: a little spin to unsettle the player.
 * - **PIT**: a cop at the player's rear corner steers its nose into it; the hit spins the player.
 * - **Side swipe**: from alongside, a lean into the player's side: a shove, toward the curb or
 *   traffic. The SUVs **ram** instead: a harder shove and a roll push that can flip the player.
 * - **Pin** (from level 2): the player stopped or crawling: a cop pushes in to keep them there.
 * - **Intercept**: a cop coming at the player from a side street or head on.
 *
 * Most of a hit is the cars' own weight and speed (takedowns.ts `WEIGHT`: a cop making a
 * move is heavy); these only add to it. It lands once a play.
 */

const at = (list: readonly number[], level: number) => list[Math.min(list.length, Math.max(1, level)) - 1];

export const TACTICS = {
  shunt: { spin: [0.4, 0.7, 0.9, 1.1, 1.2] },
  pit: { spin: [1.3, 1.9, 2.5, 3.1, 3.3] },
  swipe: { shove: [1, 1.4, 1.8, 2.2, 2.4] },
  ram: { shove: [2.4, 2.8, 3.2, 3.8, 4], roll: [1.6, 2, 2.6, 3.2, 3.4] },
  /** Following behind in a play: the gap (m, at a standstill) by level. */
  gap: [7.5, 6.5, 5.5, 5, 5],
};

/**
 * The same strikes on the new car physics (scene/copHits.ts): a push where the cop touches
 * the player's car (m/s of its own weight, by level), on top of the cars' own hit.
 *
 * - `pit`: no push at once: the cop has to lean on the car's side behind its middle (`behind`
 *   m) and keep at it. The pressure builds over `takes` s of that (quicker the harder it drives
 *   in, by `speed` m/s, and the heavier it is, within `weight`), pushing the tail out by up to
 *   `lean` m/s^2 (at least `at` m back; that's for a car that resists turning by `turn` m^2 for
 *   its weight, less on a shorter one and more on a longer one, within `size`), and is gone `fades` s after they part. Steering
 *   against it takes up to `fight` of that away. A tap is a nudge the tires hold; only at full pressure do the car's assists let it go round (`loose` s).
 * - `swipe`, `ram`: sideways, `share` of the way from the middle to where it touches (a door,
 *   not a corner: it's shoved more than turned); a ram rolls it too.
 * - `shunt`: ahead, at the back bumper (`at` m): a shove, not a swerve.
 * - `beside`: a PIT, a swipe and a ram land only where the cop pushes at least this much
 *   sideways: against the car's side, not its bumper.
 * - `corner`: the player into a cop's rear corner (behind `behind` m, from beside it: at least
 *   `aside` times as far to the side as behind): the hit turns the cop round, its assists
 *   letting go for `loose` s. No push of its own.
 */
export const PUSH = {
  pit: { lean: [6, 7, 8, 9, 9.5], takes: [1.1, 0.98, 0.88, 0.8, 0.75], fades: 0.35, fight: 0.75, behind: -0.4, at: -1.3, loose: [0.2, 0.25, 0.3, 0.35, 0.38], speed: 3, weight: [0.75, 1.35] as [number, number], turn: 2.25, size: [0.75, 1.3] as [number, number] },
  swipe: { push: [1, 1.4, 1.8, 2.2, 2.4], share: 0.35 },
  ram: { push: [1.2, 1.4, 1.6, 1.8, 2], roll: [1.6, 2, 2.4, 2.8, 3], share: 0.35 },
  shunt: { push: [0.6, 1, 1.4, 1.8, 2], at: -1.8 },
  beside: 0.6,
  corner: { loose: 0.1, behind: -0.8, aside: 0.35 },
};
/** A strike's number at `level`. */
export const pushAt = at;

export const shuntSpin = (level: number) => at(TACTICS.shunt.spin, level);
export const pitSpin = (level: number) => at(TACTICS.pit.spin, level);
export const swipeShove = (level: number) => at(TACTICS.swipe.shove, level);
export const ramShove = (level: number) => at(TACTICS.ram.shove, level);
export const ramRoll = (level: number) => at(TACTICS.ram.roll, level);
/** After a side swipe or a ram lands, how much longer the cop leans on them (s), by level. */
export const leanFor = (level: number) => at([0, 0.6, 1.4, 2.2, 2.8], level);
export const followGap = (level: number) => at(TACTICS.gap, level);
