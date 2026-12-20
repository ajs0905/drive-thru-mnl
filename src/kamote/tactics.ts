/**
 * Kamote Mode's cop tactics by alert level (K5): how hard the cops go for the player at
 * each level, and how many hits may come at once. Pure numbers, plus the move budget.
 * Every level boxes the player in and uses every move; the levels change how many cops go
 * ahead, how hard the hits are and how often they come.
 *
 * The moves (kamote/ai/moves.ts starts them, kamote/ai/brain.ts drives them, scene/copBody.ts lands them):
 *
 * - **PIT**: a cop at the player's rear quarter steers its nose into their back corner;
 *   the hit spins the player (`pit.spin` rad/s by level).
 * - **Side ram**: from alongside, into the player's side: a shove (`ram.shove`); the SUVs
 *   shove harder (`ram.suvShove`) and add a roll push that can flip the player (`ram.roll`).
 * - **Side swipe**: from alongside, a quick swerve into the player's side: a lighter shove
 *   (`swipe.shove`), to push them into walls and traffic.
 * - **Pin** (from level `pin.from`): the player stopped or crawling, boxed in against a
 *   wall or other cops: a cop by them pushes into them to keep them there.
 * - **Intercept**: a cop coming at the player from a side street (across their way) or head
 *   on (an ambusher) aims for where their front will be, flat out.
 * - **Front block**: a cop that gets ahead of the player, in their way, stops dead there,
 *   so the player has to stop and the cops behind close the box.
 *
 * The budget: at most `budget.moves` cops making a move at once, and after any hit lands,
 * `budget.grace` s before the next may start (so the player isn't bounced between cops).
 */

const at = (list: readonly number[], level: number) => list[Math.min(list.length, Math.max(1, level)) - 1];

export const TACTICS = {
  pit: { spin: [1.5, 2.1, 2.8, 3.5], rest: [9, 7, 5, 3.5] },
  ram: { shove: [1.6, 2, 2.4, 2.8], suvShove: [2.6, 3, 3.4, 4], roll: [1.6, 2, 2.6, 3.2], rest: [3.5, 2.8, 2.2, 1.8] },
  swipe: { shove: [1.2, 1.5, 1.9, 2.3], rest: [5, 4, 3, 2.5] },
  pin: { from: 2, rest: 1.5 },
  intercept: { rest: 5 },
  /** Following behind: the gap (m, at a standstill) by level. */
  gap: [7.5, 6.5, 5.5, 5],
  budget: { moves: [1, 1, 2, 2], grace: [1.6, 1.3, 1, 0.8] },
};

export const pitSpin = (level: number) => at(TACTICS.pit.spin, level);
export const pitRest = (level: number) => at(TACTICS.pit.rest, level);
export const ramShove = (level: number, suv: boolean) => at(suv ? TACTICS.ram.suvShove : TACTICS.ram.shove, level);
export const ramRoll = (level: number, suv: boolean) => (suv ? at(TACTICS.ram.roll, level) : 0);
export const ramRest = (level: number) => at(TACTICS.ram.rest, level);
export const swipeShove = (level: number) => at(TACTICS.swipe.shove, level);
export const swipeRest = (level: number) => at(TACTICS.swipe.rest, level);
export const followGap = (level: number) => at(TACTICS.gap, level);

/**
 * Which cops are making a move, and when the last hit landed. The game keeps one for the
 * chase; each cop asks before it starts a move and says when it's over.
 */
export class MoveBudget {
  private readonly busy = new Set<number>();
  private graceUntil = -Infinity;

  /** May cop `id` start a move at time `now` (s), at this alert level? */
  free(id: number, now: number, level: number): boolean {
    if (this.busy.has(id)) return true;
    return now >= this.graceUntil && this.busy.size < at(TACTICS.budget.moves, level);
  }

  begin(id: number) {
    this.busy.add(id);
  }

  /** Cop `id`'s move is over; if it hit, the player gets a breather. */
  end(id: number, hit: boolean, now: number, level: number) {
    this.busy.delete(id);
    if (hit) this.graceUntil = now + at(TACTICS.budget.grace, level);
  }

  /** How many cops are making a move. */
  get moving(): number {
    return this.busy.size;
  }

  clear() {
    this.busy.clear();
    this.graceUntil = -Infinity;
  }
}
