/**
 * How much harder a car turns than its tires alone would (the player: every car was too hard to
 * turn), by speed (m/s, multiplier): all of it sideways, so it doesn't pull away or brake any
 * harder. The player's cars and the cops have it, traffic doesn't (physics/handling.ts
 * `Feel.turn`), and the cops plan their bends by it (kamote/ai/driver.ts `cornerSpeed`).
 */
export const TURN: [number, number][] = [
  [0, 1.15],
  [8, 1.35],
  [17, 1.7],
  [28, 2],
  [39, 2.15],
  [50, 2.25],
];

/** The cops count on this share of the extra when they plan a bend: the rest is room for error, so they don't slide off it. */
export const COUNTED = { share: 0.5 };

/** The speed (m/s) for a bend a car would take at `speed` on its tires alone, with the turning a cop counts on. */
export const bendWith = (speed: number): number => speed * Math.sqrt(1 + (turning(speed) - 1) * COUNTED.share);

export function turning(speed: number): number {
  const v = Math.abs(speed);
  if (v <= TURN[0][0]) return TURN[0][1];
  for (let i = 1; i < TURN.length; i++) {
    if (v > TURN[i][0]) continue;
    const from = TURN[i - 1];
    const to = TURN[i];
    return from[1] + ((to[1] - from[1]) * (v - from[0])) / (to[0] - from[0]);
  }
  return TURN[TURN.length - 1][1];
}
