/**
 * Room for the roads: they come first, what stands in their way gives way. A building is cut back to leave a sidewalk; a small
 * one goes when little of it is left, a tall one never does. Trees, walls and whatever stands on the asphalt go too.
 */
import type { Area, Building, Point, Ring } from '../../src/map/types';
import { DECK_BUILDINGS } from '../../src/geometry/parkingDecks';
import type { P } from '../../src/geometry/line';
import { group, pieces } from './lay';
import { area, grow, lean, minus, union, type Rings, type surface } from './surface';

export const ROOM = { wide: 1.8, alley: 1.5, drive: 0.4, tall: 15, share: 0.5 };
export interface Change { id: string; name?: string; h: number; left: number; at: Point }

const turned = (r: Ring, ccw: boolean): P[] => (area([r]) > 0 === ccw ? r : [...r].reverse());

export function makeRoom(buildings: Building[], sf: ReturnType<typeof surface>): { buildings: Building[]; changes: Change[] } {
  const wide = minus(sf.main, grow(sf.alleys, 0.3));
  const taken = union([...grow(wide, ROOM.wide), ...grow(sf.main, ROOM.alley), ...grow(sf.side, ROOM.drive)]);
  // Which bits of it are near a building: by cells.
  const cell = 80;
  const grid = new Map<string, Rings>();
  const at = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  for (const q of pieces(taken, cell)) { const k = at(mean(q[0], 0), mean(q[0], 1)); grid.set(k, [...(grid.get(k) ?? []), ...q]); }
  const changes: Change[] = [];
  const out = buildings.flatMap((b): Building[] => {
    if ((b.minH ?? 0) > 2.5 || DECK_BUILDINGS.has(b.id)) return [b]; // the car parks are laid out by hand, wall by wall
    const xs = b.rings[0].map((p) => p[0]); const ys = b.rings[0].map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const near: Rings = [];
    for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) for (let j = Math.floor(y0 / cell); j <= Math.floor(y1 / cell); j++) near.push(...(grid.get(`${i},${j}`) ?? []));
    if (!near.length) return [b];
    const foot = b.rings.map((r, i) => turned(r, i === 0));
    const left = minus(foot, near);
    const [was, now] = [area(foot), area(left)];
    if (was - now < 0.3) return [b];
    const best = group(left).sort((p, q) => area(q) - area(p))[0];
    const share = best ? area(best) / was : 0;
    const change = { id: b.id, name: b.name, h: b.h, left: Math.round(share * 100), at: [Math.round((x0 + x1) / 2), Math.round((y0 + y1) / 2)] as Point };
    if (!best || area(best) < 12 || (b.h < ROOM.tall && share < ROOM.share)) { changes.push({ ...change, left: 0 }); return []; }
    changes.push(change);
    return [{ ...b, rings: best.map((r) => thin(r)) }];
  });
  return { buildings: out, changes };
}
const mean = (r: P[], i: 0 | 1) => (Math.min(...r.map((p) => p[i])) + Math.max(...r.map((p) => p[i]))) / 2;

/** Corners closer than a hand to a straight wall go. */
function thin(r: P[]): Ring {
  const out: P[] = [];
  r.forEach((p, i) => {
    const a = out[out.length - 1] ?? r[(i + r.length - 1) % r.length];
    const b = r[(i + 1) % r.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    if (Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l > 0.12 || Math.hypot(p[0] - a[0], p[1] - a[1]) > 25) out.push(p);
  });
  return (out.length > 2 ? out : r).map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
}

/** Parks, plazas and lots end at the sidewalk. */
export function areasOffRoads(areas: Area[], sf: ReturnType<typeof surface>): Area[] {
  // They end a little way under the sidewalk, so their own edges can be simple.
  const taken = pieces(lean(grow(union(union(sf.all, sf.walk), sf.others), -0.6), 0.25), 160);
  const box = (r: P[]) => [Math.min(...r.map((p) => p[0])), Math.min(...r.map((p) => p[1])), Math.max(...r.map((p) => p[0])), Math.max(...r.map((p) => p[1]))];
  const boxes = taken.map((q) => box(q[0]));
  return areas.flatMap((a): Area[] => {
    if (!a.rings[0]?.length) return [a];
    const b = box(a.rings[0]);
    const near = taken.filter((_, i) => boxes[i][0] < b[2] && boxes[i][2] > b[0] && boxes[i][1] < b[3] && boxes[i][3] > b[1]).flat();
    if (!near.length) return [a];
    const foot = a.rings.map((r, i) => turned(r, i === 0));
    const left = minus(foot, near);
    if (area(foot) - area(left) < 0.5) return [a];
    return group(left).filter((q) => area(q) > 2).map((rings, i) => ({ ...a, id: i ? `${a.id}~${i}` : a.id, rings: rings.map((r) => r.map(([x, y]): Point => [Math.round(x * 100) / 100, Math.round(y * 100) / 100])) }));
  });
}
