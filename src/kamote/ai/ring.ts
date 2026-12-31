/**
 * The ring round a stopped (or crawling) player, from alert `RING.from` on: every side of
 * their car gets a cop, the four sides first (a wall counts as one), then the corners. A
 * cop on the wrong side drives round to its own, comes in nose first and leans on the car
 * for as long as it's there; one that can't get in backs out and comes again. Nobody just
 * waits in line while a side is open. The director hands the sides out (director.ts
 * `surround`), the brain drives them (brain.ts `ring`). Pure functions, no three.js.
 */
import { hypot2 } from '../../map/hypot';
import type { Point } from '../../map/types';
import type { Moving, SlotName } from '../pursuit';

export const RING = {
  from: 2,
  /** Cops this near (m) get a side, by alert level; the rest are still on their way. */
  near: [55, 55, 55, 170, 180],
  /** From this level on nobody waits in line: with every side taken the rest pile up behind the ones there. */
  pileFrom: 4,
  /** With this many sides shut they don't push any more, they stand: shoving, they moved the player along and opened gaps. */
  holds: 3,
  /** This near (m) another cop in the way of its view doesn't matter: the radio has the player. */
  blind: 50,
  /** How many sides are filled, by alert level. */
  sides: [0, 3, 4, 8, 8],
  /** The player's half length and half width (m), and a cop's. */
  car: [2.15, 0.92] as [number, number],
  cop: [2.35, 0.95] as [number, number],
  /** Going round: this far out from the player (m), `step` rad on at a time, at `pace` m/s; straight in once within `facing` rad of its side. */
  out: 7.5,
  step: 0.9,
  pace: [8, 8, 9, 12, 14],
  facing: 1.1,
  /** Within `tight` m it goes round no faster than `round` m/s: any faster and it runs wide and has to come all the way back. */
  tight: 14,
  round: 7,
  /** Coming in it brakes at this (m/s^2), to touch at `touch` m/s, by alert level; within `close` m nothing turns it aside. */
  closing: [6, 6, 6, 8.5, 10],
  touch: [1.5, 1.5, 2, 2.4, 2.8],
  close: 5,
  /** Touching: under this gap (m). It leans in at `lean` m/s with nothing on the far side, and at `press` with a wall or another cop there (by alert level). */
  there: 0.7,
  lean: [1, 1, 0.8, 0.5, 0.5],
  press: [1, 1.5, 2.5, 4.5, 6],
  /** The player going over `moving` m/s, a push more than `with` (a share, 1: straight along) the way they're going is none at all: it only keeps up. */
  moving: 1,
  with: 0.25,
  /** Not there and not moving for this long (s): it backs out for `back` s and tries again. */
  balked: [1.1, 1.1, 1.1, 0.7, 0.5],
  back: 0.9,
  /** Side on at the door, with the player moving over `along` m/s: it goes along with them. */
  along: 1,
  /** With its tail to where it's going, this near (m) to the player: it reverses there, at up to `reverse` m/s. */
  tail: 20,
  /** The middle one of a rolling block from this far. */
  tailFar: 90,
  reverse: [9, 9, 9, 11, 12],
  fore: 1.8,
  shift: 1.4,
  /** The front is handed out before the other sides, by this much (m, by alert level): that's where they get out. */
  nose: [0, 0, 6, 25, 25],
  /**
   * The player getting under way (over `rolling` m/s), from level `leadFrom` on: the end they're
   * heading for gets three cops first (it and its corners), then the doors, and every side is
   * taken where they'll be in `lead` s.
   */
  leadFrom: 3,
  /** Going by the last moment, this long (s). */
  sure: 0.8,
  rolling: 4,
  lead: 0.5,
  /** One within `on` m of them on its side keeps it while they're under `stay` m/s. */
  on: 5.2,
  stay: 6,
  /** And pull this much of their catching up (kamote/ai/pace.ts), by alert level. */
  surge: [0, 0, 0.15, 0.6, 0.8],
  /** Within `direct` m with nobody nearer in its way (`clear` rad either side) it goes straight in from where it is, instead of round to a neater side, from level `directFrom` on. */
  directFrom: 3,
  direct: 12,
  clear: 0.65,
  /** Closing in, under `slow` m/s, a cop turns its wheels this much further and pulls this much harder, by alert level. */
  slow: 12,
  lock: [1, 1, 1.2, 1.5, 1.6],
  pull: [1, 1, 1.3, 1.7, 2],
  /** How much of a cop each one touching counts for in holding the player's car (physics/car.ts `PINNED`), by alert level. */
  pins: [0, 0, 0.8, 4, 5.5],
  /**
   * The player breaking out (over `over` m/s, from level `from` on): a cop within `reach` m doesn't
   * go for its side, it cuts them off: at where their front will be when it gets there (they gain
   * `gain` m/s^2, `most` s on at most), and doesn't brake for it: it hits them `hit` m/s faster than
   * they go, by alert level. One up against
   * them holds on until they go over `held`; rocking back and forth (`drift`, their speed over the last moment) isn't breaking out.
   * One behind them first pulls out `out` m to the side, until its nose is `level` m from their middle.
   */
  cut: { from: 4, over: 3, held: 7, drift: 3, reach: 32, gain: 4, most: 1.6, hit: [0, 0, 0, 7, 9], out: 2.7, level: -1.5, nose: 1.4, clear: 1.95, touch: 5.6, off: 0.45, near: 14, turn: 5, lead: 0.35, across: 1 },
  /** Its side is kept unless another cop is this much nearer to it (m), and once it's there. */
  keep: 5,
  held: 14,
};

/** The way each side lies from the player (rad, + left). */
const WAY: Partial<Record<SlotName, number>> = {
  ahead: 0,
  left: Math.PI / 2,
  right: -Math.PI / 2,
  behind: Math.PI,
  'ahead-left': 0.62,
  'ahead-right': -0.62,
  'behind-left': Math.PI - 0.62,
  'behind-right': 0.62 - Math.PI,
};
const FIRST: readonly SlotName[] = ['ahead', 'behind', 'left', 'right'];
const CORNERS: readonly SlotName[] = ['ahead-left', 'ahead-right', 'behind-left', 'behind-right'];

/** The rounds the sides are handed out in for a player pulling away forward, and backing up. */
const AHEAD: readonly (readonly SlotName[])[] = [['ahead'], ['ahead-left', 'ahead-right'], ['left', 'right'], ['behind'], ['behind-left', 'behind-right']];
const BACK: readonly (readonly SlotName[])[] = [['behind'], ['behind-left', 'behind-right'], ['left', 'right'], ['ahead'], ['ahead-left', 'ahead-right']];

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const ringAt = (list: readonly number[], level: number) => list[clamp(level, 1, list.length) - 1];

/** A point in the player's frame: m ahead, m to the left. */
function local(player: { p: Point; heading: number }, p: Point): [number, number] {
  const [c, s] = [Math.cos(player.heading), Math.sin(player.heading)];
  const [dx, dy] = [p[0] - player.p[0], p[1] - player.p[1]];
  return [dx * c + dy * s, -dx * s + dy * c];
}

/** Round to a side without crossing a wall: the signed turn (rad) from `from`, the other way about where the short one has a wall in it. */
function turnTo(from: number, to: number, walls: readonly boolean[]): number {
  const short = wrap(to - from);
  if (!walls[0] && !walls[1]) return short;
  const crosses = (turn: number) => {
    for (const [i, side] of [Math.PI / 2, -Math.PI / 2].entries()) {
      if (!walls[i]) continue;
      const off = (((side - from) * Math.sign(turn)) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
      if (off > 0.2 && off < Math.abs(turn)) return true;
    }
    return false;
  };
  const long = short - Math.sign(short || 1) * 2 * Math.PI;
  return crosses(short) && !crosses(long) ? long : short;
}

/** The gap (m) between a cop's car and the player's, about: center to center less what each has of itself that way. */
export function ringGap(cop: Moving, player: { p: Point; heading: number }): number {
  const [a, l] = local(player, cop.p);
  const near: [number, number] = [clamp(a, -RING.car[0], RING.car[0]), clamp(l, -RING.car[1], RING.car[1])];
  const [dx, dy] = [near[0] - a, near[1] - l];
  const d = hypot2(dx, dy);
  const rel = Math.atan2(dy, dx) - (cop.heading - player.heading);
  return d - Math.min(RING.cop[0] / Math.max(1e-3, Math.abs(Math.cos(rel))), RING.cop[1] / Math.max(1e-3, Math.abs(Math.sin(rel))));
}

/** The side of the car something right up against it is on (`at`: m ahead of its middle, m to its left); null: not up against it. */
export function sideOf([a, l]: readonly [number, number]): SlotName | null {
  if (Math.abs(a) > RING.car[0] + 3 || Math.abs(l) > RING.car[1] + 3) return null;
  if (Math.abs(l) / RING.car[1] > Math.abs(a) / RING.car[0]) return l > 0 ? 'left' : 'right';
  return a > 0 ? 'ahead' : 'behind';
}

/** Who takes which side: the four sides first, the shortest way round first; the corners with the cops left. Cops too far off get none. */
export function assignRing(cops: readonly { id: number; p: Point; slot?: SlotName }[], player: { p: Point; heading: number; speed?: number }, level: number, walls: readonly boolean[] = [false, false]): Map<number, SlotName> {
  const out = new Map<number, SlotName>();
  const free = cops.filter((c) => hypot2(c.p[0] - player.p[0], c.p[1] - player.p[1]) < ringAt(RING.near, level));
  let left = ringAt(RING.sides, level);
  const v = player.speed ?? 0;
  const leaving = level >= RING.leadFrom && Math.abs(v) > RING.rolling;
  const rounds = !leaving ? [FIRST, CORNERS] : v > 0 ? AHEAD : BACK;
  // The ones up against the car stay where they are, whichever side they were on their way to: that side is shut, and the others go for the open ones.
  if (level >= RING.leadFrom && Math.abs(v) < RING.stay) {
    const there = free.map((c) => ({ id: c.id, at: local(player, c.p) })).filter((x) => sideOf(x.at)).sort((a, b) => Math.hypot(...a.at) - Math.hypot(...b.at));
    for (const x of there) {
      const taken = new Set(out.values());
      const way = Math.atan2(x.at[1], x.at[0]);
      const slot = !taken.has(sideOf(x.at)!) ? sideOf(x.at)! : [...CORNERS].filter((n) => !taken.has(n) && Math.abs(wrap(WAY[n]! - way)) < 0.9).sort((a, b) => Math.abs(wrap(WAY[a]! - way)) - Math.abs(wrap(WAY[b]! - way)))[0];
      if (!slot || left <= 0) continue;
      out.set(x.id, slot);
      left--;
    }
  }
  // The ones close by with a clear way go straight in from where they are.
  if (level >= RING.directFrom) {
    const near = free.map((c) => ({ c, at: local(player, c.p) })).map((x) => ({ ...x, d: Math.hypot(...x.at), way: Math.atan2(x.at[1], x.at[0]) })).filter((x) => x.d < RING.direct).sort((a, b) => a.d - b.d);
    near.forEach((x, i) => {
      if (out.has(x.c.id) || left <= 0 || near.slice(0, i).some((o) => Math.abs(wrap(o.way - x.way)) < RING.clear)) return;
      const gone = new Set(out.values());
      // (A corner only with every side taken.)
      const open = FIRST.filter((n) => !gone.has(n) && !(walls[0] && n === 'left') && !(walls[1] && n === 'right'));
      const slot = [...(open.length ? open : CORNERS)].filter((n) => !gone.has(n)).sort((a, b) => Math.abs(wrap(WAY[a]! - x.way)) - Math.abs(wrap(WAY[b]! - x.way)))[0];
      if (!slot || Math.abs(wrap(WAY[slot]! - x.way)) > RING.facing) return;
      out.set(x.c.id, slot);
      left--;
    });
  }
  for (const names of rounds) {
    const open = names.filter((n) => !(walls[0] && (n === 'left' || n.endsWith('left'))) && !(walls[1] && (n === 'right' || n.endsWith('right'))));
    const costs: { id: number; slot: SlotName; cost: number }[] = [];
    for (const c of free) {
      const [a, l] = local(player, c.p);
      const d = hypot2(a, l);
      for (const slot of open) {
        const turn = Math.abs(turnTo(Math.atan2(l, a), WAY[slot]!, walls));
        const here = c.slot === slot ? (turn < 0.6 && d < 5.5 ? RING.held : RING.keep) : 0;
        costs.push({ id: c.id, slot, cost: d + turn * RING.out - here - (slot === ((player.speed ?? 0) < -RING.rolling / 2 ? 'behind' : 'ahead') ? ringAt(RING.nose, level) : 0) });
      }
    }
    costs.sort((a, b) => a.cost - b.cost);
    const taken = new Set<SlotName>(out.values());
    for (const { id, slot } of costs) {
      if (left <= 0 || out.has(id) || taken.has(slot)) continue;
      out.set(id, slot);
      taken.add(slot);
      left--;
    }
  }
  if (level < RING.pileFrom) return out;
  // The rest behind the nearest one of the four.
  const open = FIRST.filter((n) => !(walls[0] && n === 'left') && !(walls[1] && n === 'right'));
  for (const c of free) {
    if (out.has(c.id)) continue;
    const [a, l] = local(player, c.p);
    out.set(c.id, [...open].sort((x, y) => Math.abs(turnTo(Math.atan2(l, a), WAY[x]!, walls)) - Math.abs(turnTo(Math.atan2(l, a), WAY[y]!, walls)))[0]);
  }
  return out;
}

/** The sides something holds: a wall, or a cop up against the car there. */
export function ringShut(cops: readonly { p: Point }[], player: { p: Point; heading: number }, walls: readonly boolean[] = [false, false]): Set<SlotName> {
  const shut = new Set<SlotName>();
  if (walls[0]) shut.add('left');
  if (walls[1]) shut.add('right');
  for (const c of cops) {
    const [a, l] = local(player, c.p);
    const side = sideOf([a, l]);
    if (side) shut.add(side);
  }
  return shut;
}

/** The side across from one. */
export const across = (slot: SlotName): SlotName => (slot.startsWith('ahead') ? 'behind' : slot.startsWith('behind') ? 'ahead' : slot === 'left' ? 'right' : 'left');

/** Cutting off a player breaking out: where it drives and how fast (m/s), and whether it's going in; null: it goes for its side as usual. */
export function cutOff(cop: Moving, player: Moving, level: number, drift = player.speed): { aim: Point; want: number; in: boolean; ahead: boolean; stop?: boolean } | null {
  const C = RING.cut;
  const v = Math.abs(player.speed);
  if (level < C.from || v < C.over || Math.abs(drift) < C.drift) return null;
  // One already up against them stays there while they only crawl.
  if (v < C.held && ringGap(cop, player) < RING.there) return null;
  // The way they're going, as if it were forward.
  const heading = player.heading + (player.speed < 0 ? Math.PI : 0);
  const from = { p: player.p, heading };
  const [a, l] = local(from, cop.p);
  const d = hypot2(a, l);
  if (d > C.reach) return null;
  const [c, s] = [Math.cos(heading), Math.sin(heading)];
  const world = (x: number, y: number): Point => [player.p[0] + x * c - y * s, player.p[1] + x * s + y * c];
  const hit = ringAt(C.hit, level);
  // Behind them: up beside first.
  if (a < C.level - RING.cop[0] && Math.abs(l) < -a) {
    const side = l >= 0 ? 1 : -1;
    // (Right behind them it doesn't push: that only helps them out.)
    const want = Math.abs(l) < C.clear ? Math.min(v + hit, v - (a + C.touch) * 1.2) : v + hit + 2;
    return { aim: world(a + 9 + v * 0.3, side * C.out), want: Math.max(0, want), in: false, ahead: false };
  }
  // In front and going the same way: across onto their line, braking.
  if (a > RING.car[0] + 1 && cop.speed > 2 && Math.cos(cop.heading - heading) > 0.3) return { aim: world(a + Math.max(C.turn, cop.speed * C.lead), -Math.sign(l) * Math.min(C.across, Math.abs(l))), want: a > C.near + v * 0.3 ? v * 0.8 : v * C.off, in: true, ahead: true, stop: true };
  let t = 0;
  let x = 0;
  for (let i = 0; i < 4; i++) {
    x = v * t + (C.gain * t * t) / 2 + C.nose;
    t = Math.min(C.most, Math.max(0, hypot2(x - a, l) - RING.cop[0]) / Math.max(6, Math.abs(cop.speed) + 3));
  }
  return { aim: world(x, 0), want: v + hit, in: d < 9, ahead: a > RING.car[0] };
}

/** Where a cop drives for its side now, how fast (m/s) and whether it's at the car: `in`: straight in; `there`: touching. */
export function ringWay(cop: Moving, now: Moving, slot: SlotName, level: number, walls: readonly boolean[], pressing: boolean, balks = 0, drift = now.speed): { aim: Point; want: number; in: boolean; there: boolean } {
  const away = level >= RING.leadFrom && Math.abs(drift) > RING.rolling ? drift * RING.lead : 0;
  // Pulling away: where they'll be in a moment (up against them, where they are).
  const player = away && ringGap(cop, now) > RING.there ? { ...now, p: [now.p[0] + Math.cos(now.heading) * away, now.p[1] + Math.sin(now.heading) * away] as Point } : now;
  const [a, l] = local(player, cop.p);
  const d = hypot2(a, l);
  const bearing = Math.atan2(l, a);
  const side = WAY[slot] ?? Math.PI;
  const turn = turnTo(bearing, side, walls);
  const [c, s] = [Math.cos(player.heading), Math.sin(player.heading)];
  const world = (x: number, y: number): Point => [player.p[0] + x * c - y * s, player.p[1] + x * s + y * c];
  const going = Math.max(0, player.speed);
  const gap = ringGap(cop, player);
  // Blocked before, it comes in squarer to the car, and toward its front or its back by turns.
  const facing = balks % 3 ? RING.facing * 0.5 : RING.facing;
  const shift = balks % 3 === 1 ? RING.shift : balks % 3 === 2 ? -RING.shift : 0;
  if (gap < RING.there && Math.abs(turn) < RING.facing * 1.5) {
    // At it: on through the nearest of the car, so it leans on it.
    const push = pressing ? ringAt(RING.press, level) : ringAt(RING.lean, level);
    // One behind doesn't push a car that's pulling away: into the ones in front, it would shove them out of the way. One alongside keeps up with it.
    // Nor does anyone push it the way it's going, at the top levels: that only carries it out of the box. It stays on it, at its speed.
    if (level >= RING.pileFrom && Math.abs(player.speed) > RING.moving && (-a / Math.max(0.1, d)) * Math.sign(player.speed) > RING.with) return { aim: world(clamp(a, -1.2, 1.2) * 0.6, 0), want: Math.max(0, Math.abs(player.speed) - 0.3), in: true, there: true };
    const along = Math.abs(Math.cos(cop.heading - player.heading)) > 0.75;
    const want = slot.startsWith('behind') ? (going > 1.5 ? going : push) : slot.startsWith('ahead') || !along ? push : going + push * 0.5;
    return { aim: world(clamp(a, -1.2, 1.2) * 0.6, 0), want, in: true, there: true };
  }
  if (Math.abs(turn) < facing) {
    const flank = slot === 'left' || slot === 'right';
    const touch = world(Math.cos(side) * RING.car[0] * 0.8 + (flank ? shift : 0), Math.sin(side) * RING.car[1] * 0.8 + (flank ? 0 : shift * 0.5));
    return { aim: touch, want: going + Math.sqrt(ringAt(RING.touch, level) ** 2 + 2 * ringAt(RING.closing, level) * Math.max(0, gap - 0.3)), in: gap < RING.close, there: false };
  }
  // Round to its side, from as far out as it is (not past `out` in or half as far again).
  const next = bearing + Math.sign(turn) * Math.min(Math.abs(turn), RING.step);
  const r = clamp(d, RING.out * 0.85, RING.out * 1.4);
  return { aim: world(Math.cos(next) * r, Math.sin(next) * r), want: going + Math.max(d < RING.tight ? RING.round : ringAt(RING.pace, level), Math.sqrt(2 * ringAt(RING.closing, level) * Math.max(0, d - RING.out * 1.4))), in: false, there: false };
}
