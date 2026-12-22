/**
 * Cops keeping off each other. Each one looks a moment ahead (`CROWD.look` s): where it and
 * every cop near it will be, going on as they are. About to touch, it steers to the side
 * they'll pass on, harder the sooner it is; with one right in front going its way it doesn't
 * drive faster than it can still brake to that one's pace, and keeps a gap to it that
 * grows with speed. Cars alongside keep `space` m between them, leaning apart the more the
 * closer they are. Pure.
 */
import type { Moving } from '../pursuit';

export type Neighbour = Moving;

export const CROWD = {
  /** Only cops this near count (m). */
  near: 26,
  /** How far ahead it looks (s), and the room two cars need: side to side and nose to tail (m, middle to middle). */
  look: 1.5,
  side: 2.8,
  length: 5.4,
  /** How hard it steers off one it's about to touch (of full lock), and off one right beside it. */
  steer: 1,
  beside: 0.4,
  /** Following one in front: within this far to the side (m), braking it plans with (m/s^2). */
  lane: 2,
  brake: 6,
  gap: 1.8,
  gapPerSpeed: 0.18,
  /** Side by side: they lean apart under this much from middle to middle (m), this hard at most (of full lock). */
  space: 3.4,
  apart: 0.3,
};

/** The steering (of full lock, + left) to keep off `others`, and the most it should be going (m/s). */
export function keepClear(cop: Moving, others: readonly Neighbour[]): { steer: number; most: number } {
  const C = CROWD;
  let steer = 0;
  let most = Infinity;
  const gap = C.length + C.gap + C.gapPerSpeed * Math.max(0, cop.speed);
  const [fx, fy] = [Math.cos(cop.heading), Math.sin(cop.heading)];
  for (const o of others) {
    const [dx, dy] = [o.p[0] - cop.p[0], o.p[1] - cop.p[1]];
    if (Math.abs(dx) > C.near || Math.abs(dy) > C.near) continue;
    // Where it is and how it's moving, as this cop sees it: ahead, and to its left.
    const [along, left] = [dx * fx + dy * fy, -dx * fy + dy * fx];
    const turn = o.heading - cop.heading;
    const [va, vl] = [o.speed * Math.cos(turn) - cop.speed, o.speed * Math.sin(turn)];
    const same = Math.cos(turn) > 0.5;
    // The closest they'll come.
    const v2 = va * va + vl * vl;
    const t = v2 < 0.01 ? 0 : Math.min(C.look, Math.max(0, -(along * va + left * vl) / v2));
    const [a, l] = [along + va * t, left + vl * t];
    // One ahead going its way, in its lane or about to be: the one behind gives way.
    if (same && along > C.length * 0.5 && Math.min(Math.abs(left), Math.abs(left + vl * C.look)) < C.lane) most = Math.min(most, Math.max(0, o.speed + (along > gap ? Math.sqrt(2 * C.brake * (along - gap)) : (along - gap) * 0.4)));
    // Beside each other, going the same way: a little apart, before it's about touching.
    if (same && Math.abs(along) < C.length && Math.abs(left) < C.space) steer -= Math.sign(left || 1) * C.apart * (1 - Math.abs(left) / C.space);
    if (Math.abs(a) > C.length || Math.abs(l) > C.side || along < -C.length) continue;
    // To the side away from it; dead ahead, the side it isn't already on (or the right, so two head on both give way).
    const side = Math.abs(l) > 0.2 ? -Math.sign(l) : Math.abs(left) > 0.2 ? -Math.sign(left) : -1;
    steer += side * (Math.abs(along) < C.length * 0.8 ? C.beside : C.steer * (1 - t / (C.look * 1.2))) * (1 - Math.abs(l) / (C.side * 1.4));
  }
  return { steer: Math.max(-C.steer, Math.min(C.steer, steer)), most };
}
