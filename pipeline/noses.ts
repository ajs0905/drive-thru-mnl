/** What stands where a ramp leaves or joins: the sign on its island and the striped concrete blocks in front (roads/gores.ts says where). */
import type { Dressing } from '../src/map/types';
import type { Gore } from './roads/gores';

const cm = (v: number) => Math.round(v * 100) / 100;
/** Street furniture is drawn this much under the asphalt's own height (m). */
const UNDER = 0.1;

export function noseDressing(gores: Pick<Gore, 'blocks' | 'sign'>[]): Dressing[] {
  const put = (k: Dressing['k'], e: { p: [number, number]; rot: number; z: number }, up: number): Dressing => ({ k, p: [cm(e.p[0]), cm(e.p[1])], rot: Math.round(e.rot * 1000) / 1000, y: cm(e.z + up) });
  return gores.flatMap((g) => [
    ...(g.sign ? [put('signnose', { ...g.sign, rot: g.sign.rot - Math.PI / 2 }, UNDER)] : []),
    ...g.blocks.map((b) => ({ ...put('separator', b, UNDER - 0.012), tilt: b.tilt.map((v) => Math.round(v * 1e4) / 1e4) as [number, number] })),
  ]);
}

/** A lamp that stood where the blocks are now moves on along the island, behind the last of them. */
export function clearOfBlocks(lamps: Dressing[], noses: Dressing[]): Dressing[] {
  const ROOM = 1.1;
  const blocks = noses.filter((d) => d.k === 'separator');
  return lamps.map((d) => {
    if (d.k !== 'streetlight') return d;
    const near = blocks.filter((b) => Math.hypot(b.p[0] - d.p[0], b.p[1] - d.p[1]) < 5);
    if (near.length < 2 || !near.some((b) => Math.hypot(b.p[0] - d.p[0], b.p[1] - d.p[1]) < ROOM)) return d;
    // The way the blocks stand in a row, from the front one to the one nearest the lamp.
    const dist = (b: Dressing) => Math.hypot(b.p[0] - d.p[0], b.p[1] - d.p[1]);
    const [last, first] = [near.reduce((a, b) => (dist(b) < dist(a) ? b : a)), near.reduce((a, b) => (dist(b) > dist(a) ? b : a))];
    const l = Math.hypot(last.p[0] - first.p[0], last.p[1] - first.p[1]);
    if (l < 0.1) return d;
    return { ...d, p: [0, 1].map((e) => cm(last.p[e] + ((last.p[e] - first.p[e]) / l) * ROOM)) as Dressing['p'] };
  });
}
