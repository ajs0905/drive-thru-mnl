/**
 * The line the player has driven, for the cops behind to follow: where the player got
 * through, a cop gets through, one behind the other, instead of each cutting straight at
 * the player's car and all meeting there. Kept by the director (one for the chase); each cop
 * asks how far back along it it is, and where to be. Pure.
 */
import { bendWith } from '../../car/turning';
import type { Point } from '../../map/types';

export const TRAIL = {
  /** A point every `every` m, `most` m kept; a jump of `jump` m or more (the player put somewhere else) starts it again. */
  every: 2,
  most: 150,
  jump: 25,
  /** A cop is on it within this far to the side (m). Where it crosses itself, the newer pass counts unless the older is `newer` m nearer. */
  side: 7,
  newer: 3,
};

/** A place on it: m behind the player along it, m to the left of it, and the way it goes there (rad). */
export interface OnTrail {
  back: number;
  left: number;
  heading: number;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export class Trail {
  /** The points (oldest first), each with how far along the line it is (m). */
  private readonly points: { p: Point; s: number }[] = [];
  /** The player now: where, and how far along. */
  private head: Point = [0, 0];
  private along = 0;

  clear() {
    this.points.length = 0;
    this.along = 0;
  }

  /** The player is at `p` now. */
  push(p: Point) {
    const last = this.points[this.points.length - 1];
    const d = last ? Math.hypot(p[0] - last.p[0], p[1] - last.p[1]) : 0;
    if (d > TRAIL.jump) this.clear();
    if (!this.points.length) this.points.push({ p: [p[0], p[1]], s: 0 });
    else if (d >= TRAIL.every) this.points.push({ p: [p[0], p[1]], s: last.s + d });
    const end = this.points[this.points.length - 1];
    this.head = [p[0], p[1]];
    this.along = end.s + Math.hypot(p[0] - end.p[0], p[1] - end.p[1]);
    while (this.points.length > 2 && this.along - this.points[1].s > TRAIL.most) this.points.shift();
  }

  /** How long it is (m). */
  get length(): number {
    return this.points.length ? this.along - this.points[0].s : 0;
  }

  /** Where `p` is on it, or null when it's nowhere near. */
  find(p: Point): OnTrail | null {
    let best: (OnTrail & { off: number }) | null = null;
    // Newest first.
    for (let i = this.points.length - 1; i >= 0; i--) {
      const a = this.points[i];
      const b = this.points[i + 1] ?? { p: this.head, s: this.along };
      const [dx, dy] = [b.p[0] - a.p[0], b.p[1] - a.p[1]];
      const l = Math.hypot(dx, dy);
      if (l < 0.05) continue;
      const t = Math.min(1, Math.max(0, ((p[0] - a.p[0]) * dx + (p[1] - a.p[1]) * dy) / (l * l)));
      const [ox, oy] = [p[0] - a.p[0] - dx * t, p[1] - a.p[1] - dy * t];
      const off = Math.hypot(ox, oy);
      if (off > TRAIL.side || (best && off > best.off - (best.back + 12 < this.along - a.s ? TRAIL.newer : 0))) continue;
      best = { off, back: this.along - (a.s + l * t), left: (-ox * dy + oy * dx) / l, heading: Math.atan2(dy, dx) };
    }
    return best;
  }

  /** The spot `back` m behind the player on it and the way it goes there; past its old end, the end. */
  at(back: number): { p: Point; heading: number } {
    const s = this.along - Math.max(0, back);
    for (let i = this.points.length - 1; i >= 0; i--) {
      const a = this.points[i];
      if (a.s > s && i > 0) continue;
      const b = this.points[i + 1] ?? { p: this.head, s: this.along };
      const l = b.s - a.s;
      const t = l > 0.05 ? Math.min(1, Math.max(0, (s - a.s) / l)) : 0;
      return { p: [a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t], heading: Math.atan2(b.p[1] - a.p[1], b.p[0] - a.p[0]) };
    }
    return { p: this.head, heading: 0 };
  }

  /** The most a car going round its bends should be doing `back` m behind the player (m/s), over the next `ahead` m, at `grip` m/s^2 sideways, braking at `brake`. */
  bendSpeed(back: number, ahead: number, grip: number, brake: number): number {
    let most = Infinity;
    const over = 9;
    for (let x = 0; x <= ahead && back - x > over; x += 4) {
      const turn = Math.abs(wrap(this.at(back - x - over).heading - this.at(back - x + over * 0.5).heading));
      if (turn < 0.12) continue;
      const bend = Math.max(7, bendWith(Math.sqrt((grip * over * 1.5) / turn)));
      most = Math.min(most, Math.sqrt(bend * bend + 2 * brake * Math.max(0, x - 4)));
    }
    return most;
  }
}
