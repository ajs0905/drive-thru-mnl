/**
 * Keeps the drive session's damage counter (Kamote Mode's reckless property damage): the
 * street furniture, signs and roadblock pieces the car has knocked over or broken since
 * the drive started (kamote/damage.ts). Starts counting at the first frame, after the
 * physics pools have moved the pieces where the car appears out of its way.
 */
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import { DamageTally } from '../kamote/damage';
import type { DriveSession } from './driveSession';
import type { ParkedPoses } from './parkedPoses';

export function DamageCount({ stores, session }: { stores: ParkedPoses[]; session: DriveSession }) {
  const state = useRef<{ tally: DamageTally; versions: number[] } | null>(null);
  useFrame(() => {
    const s = state.current;
    if (!s || s.versions.length !== stores.length) {
      state.current = { tally: new DamageTally(stores.map((p) => [...p.moved.keys()])), versions: stores.map((p) => p.version) };
      return;
    }
    stores.forEach((p, i) => {
      if (p.version === s.versions[i]) return;
      s.versions[i] = p.version;
      session.car.damage += s.tally.update(i, p.moved.keys());
    });
  });
  return null;
}
