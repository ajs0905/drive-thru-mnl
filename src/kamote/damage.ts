/**
 * Counts the street furniture the car knocks over or breaks, for Kamote Mode's reckless
 * property damage. The drive keeps the moved and broken pieces in per-kind lists (props,
 * breakaways, roadblock pieces, by index); this turns their changes into one running
 * count. A piece counts when it first shows up as moved; once it's back on its spot (put
 * back when the player is far away) it can count again.
 */
export class DamageTally {
  /** Pieces knocked over or broken so far. */
  count = 0;
  private readonly known: Set<number>[];

  /** `moved`: the pieces already moved in each list when the drive starts (they don't count). */
  constructor(moved: Iterable<number>[]) {
    this.known = moved.map((keys) => new Set(keys));
  }

  /** The moved pieces of list `list` now; returns how many are new. */
  update(list: number, moved: Iterable<number>): number {
    const known = this.known[list];
    const now = new Set(moved);
    let added = 0;
    for (const k of now) {
      if (known.has(k)) continue;
      known.add(k);
      added++;
    }
    for (const k of known) if (!now.has(k)) known.delete(k);
    this.count += added;
    return added;
  }
}
