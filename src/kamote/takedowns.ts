/**
 * Kamote Mode's big hits, cop damage and cop weights (K5). Pure numbers and rules; the
 * drive applies them to the physics bodies (scene/copBody.ts, scene/Car.tsx). How hard the
 * cops' own moves hit the player is by alert level: kamote/tactics.ts.
 *
 * - **Hard crashes**: a crash changing a car's speed by more than `crash.from` m/s adds a roll
 *   push (`crash.roll` rad/s for each m/s over, at most `crash.most`), by how much of it was
 *   sideways: a big side hit can flip a car, the player's or a cop's. A cop rolls more easily
 *   hit by the player's car (`byPlayer`) and less crashing into anything else
 *   (`otherRoll`); a heavier cop rolls less (`copRoll`: divided by the square root of its
 *   weight, so a cop braced for a move still goes over from a good hit). On the new car
 *   physics the pushes are harder (`newRoll`, `copRoll`), and the player's hit goes by how
 *   fast they drove into the cop's side (`bySide`, `sideRoll`), at any angle. Normal
 *   driving is untouched.
 * - **Cop HP** (`COP_HP`, by car): crashes cost a cop HP, `damage.per` for each m/s of speed
 *   change over `damage.from`, by what it hit: the player's car (most, and more again into
 *   its side), another cop, traffic and the like, or a wall. A cop making a move (heavy,
 *   braced for it) takes less. At no HP, or lying tilted past 75 degrees (on its side or
 *   its roof) for `disable.tiltFor` s, or stuck leaning past 50 degrees (against a wall, on
 *   another car) and not moving for `disable.leanFor` s, it's **disabled**: out of the
 *   chase, smoking. It smokes before
 *   that too, lightly under `smoke.light` of its HP, heavily under `smoke.heavy`.
 * - **Weight** (`WEIGHT`, a share of the car's own mass, eased in over a moment): a cop just
 *   driving is lighter (the player's hits throw it about); making a move or blocking the
 *   road ahead it's heavier, the SUVs much heavier (about its own weight coming at the
 *   player head on); parked at a roadblock, the light cars
 *   can be shoved aside and the heavy SUVs can't.
 * - **Totaled** (`TOTAL`): level 5's rammer, the Armored Truck, wrecks the player's car if they meet nose
 *   to nose at speed, whatever it was doing (charging, or driving off after): the chase is over (kamote/chase.ts `total`), shown
 *   in slow motion (`slowMotion`), from just before the hit. Glancing off only throws it about.
 */
import type { CopId } from '../car/cops';
import type { Point } from '../map/types';

/** The one whose head-on hit ends the chase (`TOTAL`): only ever one of it, coming to ram and never chasing. */
export const WRECKER: CopId = 'armored-truck';

export const TAKEDOWN = {
  crash: { from: 12, roll: 0.25, most: 3 },
  /** A cop hit by the player's car rolls more easily (`byPlayer`); one crashing into anything else, only `otherRoll` of the usual. */
  byPlayer: { from: 4, roll: 0.55, most: 6 },
  otherRoll: 0.5,
  /** On the new car physics a car's suspension and tires hold its body up harder than the old one's did, so a crash's roll push on the player's is this many times stronger. */
  newRoll: 1.6,
  /** And on a cop's, crashing into anything but the player. */
  copRoll: 2.8,
  /**
   * The player into a cop's side on the new car physics: `roll` rad/s for each m/s they drove
   * into it over `from` (the speed straight into its side, just before the hit), at most
   * `most`, and held for `hold` physics steps: the player's nose, still pressed against its
   * door, would stop it. A heavier one rolls less, by this power of its weight (`heavier`); one
   * with another cop within `beside` m, which would hold it up, `harder` and for `holdBeside` steps.
   */
  bySide: { from: 6, roll: 0.3, most: 5, hold: 10, beside: 5, harder: 1.4, holdBeside: 22, heavier: 0.35 },
  /**
   * Tilted past 75 degrees (the car's up vector's height under `tiltUp`, cos 75) for
   * `tiltFor` s, just long enough for a car rolling over onto its wheels again to make it;
   * or leaning past 50 degrees (`leanUp`, cos 50) and under `leanStill` m/s for `leanFor` s.
   */
  disable: { tiltUp: 0.26, tiltFor: 0.4, leanUp: 0.64, leanStill: 1, leanFor: 0.8 },
};

/** Each cop car's HP. */
export const COP_HP: Record<CopId, number> = { 'patrol-sedan': 165, 'patrol-hatch': 145, 'highway-sedan': 200, 'light-suv': 285, 'heavy-suv': 390, 'ram-pickup': 480, 'armored-truck': 800 };

/** What a cop hit, for its damage. */
export type HitBy = 'player' | 'cop' | 'traffic' | 'wall';

/**
 * Damage: HP per m/s of a crash's speed change over `from`; times `by` for what it hit,
 * `side` more for the player's car into the cop's side, and `braced` while it's making a move.
 */
export const DAMAGE = { from: 5, per: 6, by: { player: 1, cop: 0.4, traffic: 0.3, wall: 0.35 } as Record<HitBy, number>, side: 2, braced: 0.5 };

/** Smoke under these shares of a cop's HP. */
export const SMOKE = { light: 0.5, heavy: 0.25 };

/**
 * Weights, as shares of each car's own mass. `base`: what its body is made with (the
 * lightest it gets); `cruise`: just driving; `attack`: making a move or blocking ahead, by
 * car; `headOn`: the same, coming the other way; `roadblock`: parked at a roadblock, by car. `ease`: how fast it changes (share per s).
 */
export const WEIGHT = {
  base: 0.7,
  cruise: 0.75,
  attack: { 'patrol-sedan': 1.4, 'patrol-hatch': 1.35, 'highway-sedan': 1.5, 'light-suv': 1.8, 'heavy-suv': 2.5, 'ram-pickup': 2.4, 'armored-truck': 2.4 } as Record<CopId, number>,
  /** Coming at the player head on (new physics): about its own weight, so a hit at 60 km/h each stops you and throws you back 20 or so, not 50. The truck wrecks the car anyway. */
  headOn: { 'patrol-sedan': 1, 'patrol-hatch': 1, 'highway-sedan': 1, 'light-suv': 0.95, 'heavy-suv': 0.95, 'ram-pickup': 0.9, 'armored-truck': 2.4 } as Record<CopId, number>,
  roadblock: { 'patrol-sedan': 0.8, 'patrol-hatch': 0.8, 'highway-sedan': 0.85, 'light-suv': 1.4, 'heavy-suv': 3, 'ram-pickup': 3, 'armored-truck': 3 } as Record<CopId, number>,
  /** Up against a stopped player's car, holding it there (kamote/ai/ring.ts): it doesn't budge. */
  ring: { 'patrol-sedan': 1.6, 'patrol-hatch': 1.6, 'highway-sedan': 2.3, 'light-suv': 2.5, 'heavy-suv': 3, 'ram-pickup': 3, 'armored-truck': 3 } as Record<CopId, number>,
  ease: 3,
};

/**
 * The Armored Truck's hit that wrecks the player's car: at `closing` m/s between them or more (60 km/h),
 * at least `overlap` m of their widths meeting (down to `overlapFast` at `fast` m/s: the harder the hit, the less of it it takes), and the two facing each other by at least
 * `facing` (1: head on; its nose in the car's side is a hard hit, not a wreck). `soon`: it's looked for this long (s) before
 * the hit, for the slow motion. The wreck is thrown up (`lift`, m/s), round (`spin`) and over
 * (`roll`, rad/s) on top of the crash itself.
 */
export const TOTAL = { closing: 16.7, overlap: 0.6, overlapFast: 0.25, fast: 45, facing: 0.6, soon: 0.16, lift: 3.4, spin: 3.2, roll: 3 };

/** A car on the ground: where, which way it points, how it moves (m/s, map) and its half width and half length (m). */
export interface Solid {
  p: Point;
  heading: number;
  v: Point;
  half: [number, number];
}

/** How a charging car's nose meets another car, both going on as they are: in how long (s; under 0: past it or never), how fast (m/s), over how much of their widths (m), and how squarely they face each other (1: head on, 0: into its side, -1: from behind). */
export function noseMeets(ram: Solid, car: Solid): { in: number; closing: number; overlap: number; facing: number } {
  const [c, s] = [Math.cos(ram.heading), Math.sin(ram.heading)];
  const turn = car.heading - ram.heading;
  const [cos, sin] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
  const [dx, dy] = [car.p[0] - ram.p[0], car.p[1] - ram.p[1]];
  const [vx, vy] = [ram.v[0] - car.v[0], ram.v[1] - car.v[1]];
  const closing = vx * c + vy * s;
  const gap = dx * c + dy * s - ram.half[1] - (cos * car.half[1] + sin * car.half[0]);
  const time = closing > 0.1 ? Math.max(gap, 0) / closing : -1;
  const left = -dx * s + dy * c - (-vx * s + vy * c) * Math.max(0, time);
  return { in: dx * c + dy * s > 0 ? time : -1, closing, overlap: ram.half[0] + cos * car.half[0] + sin * car.half[1] - Math.abs(left), facing: -Math.cos(turn) };
}

/** Would that meeting wreck the car? */
export function wrecks(m: { in: number; closing: number; overlap: number; facing: number }): boolean {
  const fast = Math.min(1, Math.max(0, (m.closing - TOTAL.closing) / (TOTAL.fast - TOTAL.closing)));
  return m.facing >= TOTAL.facing && m.in >= 0 && m.closing >= TOTAL.closing && m.overlap >= TOTAL.overlap + (TOTAL.overlapFast - TOTAL.overlap) * fast;
}

/** The slow motion of that crash: at most `coming` s of it before the hit and `shown` s after (real time); time runs at `before`, then from `from` up to `to` of its usual speed. */
export const SLOW = { coming: 1.4, shown: 2.8, before: 0.22, from: 0.13, to: 0.55 };

/** How fast time runs `t` s (real time) into the slow motion before the hit, or after it. */
export function slowMotion(hit: boolean, t: number): number {
  if (!hit) return SLOW.before;
  const x = Math.min(1, Math.max(0, t / SLOW.shown));
  return SLOW.from + (SLOW.to - SLOW.from) * x * x;
}

/** The camera in it: swings round to the car's side, `turn` rad in `for` s after the hit, and back to `far` times as far, so the ram is in the picture and not behind the player's car. */
export const WRECK_VIEW = { turn: 1.2, for: 1, far: 1.35 };

/** How far into that swing it is (0..1). */
export function wreckView(crash: { hit: boolean; time: number } | null): number {
  const x = crash?.hit ? Math.min(1, crash.time / WRECK_VIEW.for) : 0;
  return x * x * (3 - 2 * x);
}

/** How a crash rolls a car: none under `from` m/s of speed change, `roll` rad/s for each m/s over, at most `most`. */
export type RollCurve = { from: number; roll: number; most: number };

/** The roll push (rad/s, unsigned) a crash of speed change `dv` (m/s) adds (`crash` by default). */
export function crashRoll(dv: number, curve: RollCurve = TAKEDOWN.crash): number {
  return dv <= curve.from ? 0 : Math.min(curve.most, (dv - curve.from) * curve.roll);
}

/** The roll push (rad/s) a cop at `weight` (a share of its mass, takedowns `WEIGHT`) gets from a crash's `roll`: less when heavier, by the square root. */
export function copRoll(roll: number, weight: number): number {
  return roll / Math.sqrt(Math.max(1, weight));
}

/** The roll (rad/s, + tips its top to the right) a cop at `weight` gets from the player driving `into` its side (m/s, + pushing it left: scene/copHits.ts `intoSide`). */
export function sideRoll(into: number, weight: number): number {
  const S = TAKEDOWN.bySide;
  return (-Math.sign(into) * crashRoll(Math.abs(into), S)) / Math.max(1, weight) ** S.heavier;
}

/** Is a car tilted over (from its up vector's height)? */
export function tilted(upY: number): boolean {
  return upY < TAKEDOWN.disable.tiltUp;
}

/** The damage (HP) a whole crash of speed change `dv` (m/s) does, times `share` (what it hit, side, braced). */
export function crashDamage(dv: number, share: number): number {
  return Math.max(0, dv - DAMAGE.from) * DAMAGE.per * share;
}

/** What a hit is worth against a cop: what it hit, into its side (the player only), while it's braced in a move. */
export function damageShare(by: HitBy, side: boolean, braced: boolean): number {
  return DAMAGE.by[by] * (by === 'player' && side ? DAMAGE.side : 1) * (braced ? DAMAGE.braced : 1);
}

/** A cop's smoke by its HP left: none, light, heavy. */
export function smokeStage(hp: number, full: number): 0 | 1 | 2 {
  const share = hp / full;
  return share < SMOKE.heavy ? 2 : share < SMOKE.light ? 1 : 0;
}

/**
 * How far a cop is toward being disabled by lying over (0 to 1, and past): tilted over it
 * fills in `disable.tiltFor` s, stuck leaning and still in `leanFor` s; upright again (or
 * moving, leaning) it's back to 0.
 */
export function tiltStep(share: number, upY: number, speed: number, dt: number): number {
  const D = TAKEDOWN.disable;
  if (tilted(upY)) return share + dt / D.tiltFor;
  if (upY < D.leanUp && Math.abs(speed) < D.leanStill) return share + dt / D.leanFor;
  return 0;
}

/** Is a cop disabled: out of HP, or lying over long enough (`tiltStep`'s share at 1)? */
export function disabledBy(hp: number, tiltShare: number): boolean {
  return hp <= 0 || tiltShare >= 1;
}

/** One crash's running totals: which crash (its crash counter), how much it has done so far, and the most it's worth (the share). */
export interface CrashTally {
  impacts: number;
  done: number;
  share: number;
}

export function newCrashTally(): CrashTally {
  return { impacts: -1, done: 0, share: 0 };
}

/**
 * One step: the damage to take now for the crash going on (it builds up over a few steps).
 * `share` is what this step's contacts make it worth; a crash is worth the most it was.
 */
export function crashDamageStep(t: CrashTally, impacts: number, impact: number, share: number, crashing: boolean): number {
  if (impacts !== t.impacts) Object.assign(t, { impacts, done: 0, share: 0 });
  if (!crashing) return 0;
  t.share = Math.max(t.share, share);
  const total = crashDamage(impact, t.share);
  const now = total - t.done;
  t.done = total;
  return Math.max(0, now);
}

/** A cop's weight (share of its own mass) for what it's doing. */
export function weightFor(kind: CopId, doing: 'cruise' | 'attack' | 'ring' | 'headOn' | 'roadblock' | 'disabled'): number {
  return doing === 'headOn' ? WEIGHT.headOn[kind] : doing === 'ring' ? WEIGHT.ring[kind] : doing === 'attack' ? WEIGHT.attack[kind] : doing === 'roadblock' ? WEIGHT.roadblock[kind] : doing === 'disabled' ? 1 : WEIGHT.cruise;
}

/** A car's spec at a weight (a share of its mass): heavier, its engine and brakes stronger to match, so it drives the same. */
export function weighted<S extends { mass: number; tuning: { engineForce: number; brake: number; handbrake: number; coastBrake: number } }>(spec: S, weight: number): S {
  if (weight === 1) return spec;
  const t = spec.tuning;
  return { ...spec, mass: spec.mass * weight, tuning: { ...t, engineForce: t.engineForce * weight, brake: t.brake * weight, handbrake: t.handbrake * weight, coastBrake: t.coastBrake * weight } };
}

/** A car's hard-crash roll so far: for which crash (its crash counter), and how much roll push it has had (rad/s, + tips its top to the right). */
export interface CrashRoll {
  impacts: number;
  rolled: number;
}

export function newCrashRoll(): CrashRoll {
  return { impacts: -1, rolled: 0 };
}

/**
 * One step: the roll push (rad/s about the car's nose-to-tail axis, + tips its top to the
 * right) to add now for the crash going on. A crash builds up over a few steps; this adds
 * what's still owed for the crash so far (`impact`: its total speed change, m/s; `side`:
 * how much of that was sideways, + left). Pushed sideways, the top tips that way; a
 * straight-on crash doesn't roll.
 */
export function crashRollStep(t: CrashRoll, impacts: number, impact: number, side: number, crashing: boolean, curve: RollCurve = TAKEDOWN.crash): number {
  if (impacts !== t.impacts) {
    t.impacts = impacts;
    t.rolled = 0;
  }
  if (!crashing || impact <= 0) return 0;
  const share = Math.max(-1, Math.min(1, side / impact));
  const want = -crashRoll(impact, curve) * share;
  // Only ever more of it: the tires dragging the car back as the crash goes on don't take its roll away.
  if (want * t.rolled > 0 && Math.abs(want) <= Math.abs(t.rolled)) return 0;
  const add = want - t.rolled;
  t.rolled = want;
  return add;
}
