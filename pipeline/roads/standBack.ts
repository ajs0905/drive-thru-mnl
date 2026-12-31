/** Lamps and waiting sheds stand on the flat of the sidewalk, not on its curb: whatever ended up nearer moves in, square to the curb. A shed with no room for that goes. */
import type { Dressing } from '../../src/map/types';
import type { P } from '../../src/geometry/line';
import type { Inside } from './surface';

/** From the curb to its middle (m). A shed is 1.6 m deep. */
export const BACK: Partial<Record<Dressing['k'], number>> = { streetlight: 0.68, signal: 0.6, signalpole: 0.6, shed: 1.15 };

export function standBack(list: Dressing[], road: Inside, taken: Inside): { dressing: Dressing[]; moved: number; gone: number } {
  let [moved, gone] = [0, 0];
  const ways = Array.from({ length: 24 }, (_, i): P => [Math.cos((i * Math.PI) / 12), Math.sin((i * Math.PI) / 12)]);
  const dressing = list.flatMap((d) => {
    const need = BACK[d.k];
    if (!need || d.y) return [d];
    /** How near the asphalt is, and which way. */
    const near = (p: P) => { let best = { r: need, w: ways[0] }; for (const w of ways) for (let r = 0; r < best.r; r += 0.05) if (road.has([p[0] + w[0] * r, p[1] + w[1] * r])) { best = { r, w }; break; } return best; };
    let p = d.p as P;
    let n = near(p);
    if (n.r >= need - 0.06) return [d];
    for (let k = 0; k < 4 && n.r < need - 0.06; k++) { p = [p[0] - n.w[0] * (need - n.r), p[1] - n.w[1] * (need - n.r)]; n = near(p); }
    if (n.r < need - 0.12 || taken.has(p)) { if (d.k !== 'shed') return [d]; gone++; return []; }
    moved++;
    return [{ ...d, p: [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100] as Dressing['p'] }];
  });
  return { dressing, moved, gone };
}
