import { describe, expect, it } from 'vitest';
import { ARMS, DRESSING } from '../geometry/dressing';
import { boxInFace, IN_FACE, pieceInFace } from './inFace';

const flat = { qx: 0, qy: 0, qz: 0, qw: 1 };
/** Lying along +x: tipped a quarter turn about z. */
const fallen = { qx: 0, qy: 0, qz: -Math.SQRT1_2, qw: Math.SQRT1_2 };
const { size } = DRESSING.streetlight;

describe('loose pieces in front of the camera', () => {
  it('tells a street light flying across it, along all of its pole, from one going by', () => {
    // Its pole runs 8 m from x 0 on, at the camera's height, 1.5 m in front of it.
    for (const x of [0.5, 4, 7.5]) expect(pieceInFace({ x: 0, y: 2.4, z: 0, ...fallen }, size, 0, { x, y: 2.4, z: 1.5 })).toBe(true);
    expect(pieceInFace({ x: 0, y: 2.4, z: 0, ...fallen }, size, 0, { x: 4, y: 2.4, z: IN_FACE + 0.6 })).toBe(false);
    expect(pieceInFace({ x: 0, y: 2.4, z: 0, ...fallen }, size, 0, { x: 12, y: 2.4, z: 0 })).toBe(false);
  });

  it('counts its arm, and the hill it stands on', () => {
    const at = { x: ARMS.signal, y: DRESSING.signal.size[2], z: 1 };
    expect(pieceInFace({ x: 0, y: 0, z: 0, ...flat }, DRESSING.signal.size, ARMS.signal, at)).toBe(true);
    expect(pieceInFace({ x: 0, y: 0, z: 0, ...flat }, DRESSING.signal.size, 0, at)).toBe(false);
    expect(pieceInFace({ x: 0, y: 0, z: 0, ...flat }, size, 0, { x: 0, y: 13, z: 0 }, 5)).toBe(true);
  });

  it('sees the roof of a shed come at it', () => {
    const roof = [4.2, 0.15, 1.8] as const;
    expect(boxInFace({ x: 0, y: 2.5, z: 0, ...flat }, roof, { x: 1.8, y: 2.5, z: 2 })).toBe(true);
    expect(boxInFace({ x: 0, y: 2.5, z: 0, ...flat }, roof, { x: 0, y: 2.5, z: 4 })).toBe(false);
  });
});
