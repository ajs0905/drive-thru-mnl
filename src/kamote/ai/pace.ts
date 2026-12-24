/**
 * How fast a cop's car is in a chase: by the car the PLAYER drives, not by a fixed boost, so
 * the Hot Hatch isn't hopeless and the Supercar doesn't leave them all behind. Each level's
 * cops have a share of the player's top speed and pull (`PACE.top`, `PACE.pull`), a bit more
 * or less by the kind of cop. On top of that, catching up: the further a cop is from where
 * it's going round the player, the more (`PACE.far`), gone by the time it's near: up close
 * it has only the level's share, and a cop still catching up can't strike (`catchingUp`).
 * At level 5 the Heavy SUVs and the Ram Pickups are the chasers: they get the Highway Sedan's tires and steering. Pure.
 */
import { COPS, type CopId } from '../../car/cops';
import type { CarSpec } from '../../car/spec';
import type { Point } from '../../map/types';
import { aheadSlot, slotPoint, type Moving, type SlotName } from '../pursuit';

export const PACE = {
  /** Shares of the player's top speed and pull (engine force for the weight) by alert level. */
  top: [1.1, 1.15, 1.2, 1.24, 1.27],
  pull: [1.06, 1.15, 1.22, 1.3, 1.33],
  kind: { 'patrol-sedan': 1, 'patrol-hatch': 1.02, 'highway-sedan': 1.06, 'light-suv': 0.98, 'heavy-suv': 0.97, 'ram-pickup': 0.97, 'armored-truck': 1 } satisfies Record<CopId, number>,
  /** Never less than this share of the car's own top speed and pull (so a chase is still a chase). */
  least: 0.8,
  /** More of both when far, by level: none within `near` m of where it's going, all of it from `farAt` m (from alert 3 on it lasts until right up close); a spot ahead counts `overtake` m more while the cop is behind the player (it has to get past), and one getting into place for a play `forming` m more until it's there. Out of sight, at least `unseen` of it. */
  far: [0.2, 0.25, 0.45, 0.55, 0.6],
  near: [35, 35, 12, 10, 8],
  farAt: [95, 95, 60, 55, 50],
  /** How hard its tires hold a corner, by level: a share of their own grip. */
  turn: [1, 1.05, 1.22, 1.28, 1.32],
  /** After a crash (into anything but the player) no more of it for this long (s), then it eases back in: traffic is a way out. */
  crashed: 2,
  overtake: 40,
  forming: 70,
  unseen: 0.5,
  /** It changes at most this much a second, so it never jumps; over `strike` it's still catching up: no moves. */
  ease: 0.3,
  /** A slingshot (kamote/ai/director.ts): this much more, coming on this fast (a share a second). */
  sling: 0.85,
  slingEase: 1.4,
  strike: 0.19,
  /** From this level on, the Heavy SUVs and the pickups are no slower than the rest and corner like the sedans. */
  suvsFrom: 5,
};

const at = (list: readonly number[], level: number) => list[Math.min(list.length, Math.max(1, level)) - 1];
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** How far a cop is from where it's going round the player (m): its slot's spot (the player for `behind`). */
export function catchUpDistance(cop: Point, player: Moving, slot: SlotName): number {
  if (slot === 'behind') return Math.hypot(player.p[0] - cop[0], player.p[1] - cop[1]);
  const spot = slotPoint(slot, player);
  const d = Math.hypot(spot[0] - cop[0], spot[1] - cop[1]);
  const along = (cop[0] - player.p[0]) * Math.cos(player.heading) + (cop[1] - player.p[1]) * Math.sin(player.heading);
  return aheadSlot(slot) && along < 0 ? d + PACE.overtake : d;
}

/** The catching up this step (a share more), from the last one, how far it is (`catchUpDistance`), whether it sees the player, the alert level and the step (s). */
export function catchUp(was: number, dist: number, seen: boolean, level: number, dt: number): number {
  const near = at(PACE.near, level);
  const far = clamp((dist - near) / (at(PACE.farAt, level) - near), 0, 1);
  const want = at(PACE.far, level) * (seen ? far : Math.max(PACE.unseen, far));
  return clamp(want, was - PACE.ease * dt, was + PACE.ease * dt);
}

/** The same for a cop on a slingshot past the player. */
export const slung = (was: number, dt: number): number => Math.max(was, Math.min(PACE.sling, was + PACE.slingEase * dt));

/** How much harder than their own tires a level's cops corner. */
export const turnGrip = (level: number): number => at(PACE.turn, level);

/** Is it still making up ground, too fast to strike fairly? */
export const catchingUp = (more: number): boolean => more > PACE.strike;

/** The cop's car for this chase: `spec` with the engine, top speed and tires for a player driving `player` at this alert level, and `more` of it catching up. */
export function pacedSpec(spec: CarSpec, player: CarSpec, level: number, more = 0): CarSpec {
  const chaser = level >= PACE.suvsFrom && (spec.id === 'heavy-suv' || spec.id === 'ram-pickup');
  const kind = chaser ? 1 : (PACE.kind[spec.id as CopId] ?? 1);
  const { frictionSlip, sideFriction, maxSteer, steerRate } = COPS['highway-sedan'].tuning;
  const own = chaser ? { ...spec.tuning, frictionSlip, sideFriction, maxSteer, steerRate } : spec.tuning;
  const ownPull = own.engineForce / spec.mass;
  const pull = Math.max(PACE.least * ownPull, (player.tuning.engineForce / player.mass) * at(PACE.pull, level) * kind) * (1 + more);
  const topSpeed = Math.max(PACE.least * own.topSpeed, player.tuning.topSpeed * at(PACE.top, level) * kind) * (1 + more);
  // Tires for the engine: more pull than they were made for would only spin them.
  const grip = Math.max(1, pull / (ownPull * 1.1));
  return { ...spec, tuning: { ...own, engineForce: pull * spec.mass, topSpeed, frictionSlip: own.frictionSlip * grip } };
}
