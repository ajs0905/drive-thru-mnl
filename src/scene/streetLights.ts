/**
 * Where a street light's light comes from: the flat lens under its head, measured from the
 * models (tools/props-to-glb.ts `lampPost`; tools/props.test.ts checks they still match).
 * Not the tip of the arm, which reaches past the head.
 */
import type { Dressing } from '../map/types';

/** The lens on the bottom face of the head: its middle out along the arm, that face's height over the model's foot, its length along the arm and its width (m). */
export const LENS = {
  streetlight: { out: 2.25, under: 7.7, long: 0.66, wide: 0.29, pool: 14.5 },
  lamp: { out: 1.125, under: 4.16, long: 0.36, wide: 0.22, pool: 7.5 },
};

export interface StreetLight {
  piece: Dressing;
  kind: keyof typeof LENS;
  /** The middle of the lens, three.js space (its height over the foot). */
  x: number;
  z: number;
}

export function streetLights(pieces: Dressing[]): StreetLight[] {
  return pieces.flatMap((piece) => {
    if (piece.k !== 'streetlight' && piece.k !== 'lamp') return [];
    const { out } = LENS[piece.k];
    return [{ piece, kind: piece.k, x: piece.p[0] + Math.cos(piece.rot) * out, z: -(piece.p[1] + Math.sin(piece.rot) * out) }];
  });
}
