/**
 * Keeps the drive session's damage counter (Kamote Mode's reckless property damage): the
 * street furniture, signs and roadblock pieces the car has knocked over or broken since
 * the drive started (kamote/damage.ts). Only pieces moved within `MINE` m of the car
 * count: a cop or a traffic car knocking one over elsewhere isn't the player's doing.
 * Starts counting at the first frame, after the physics pools have moved the pieces where
 * the car appears out of its way.
 */
import { useFrame } from '@react-three/fiber';
import { useRef } from 'react';
import { DamageTally } from '../kamote/damage';
import type { DriveSession } from './driveSession';
import type { ParkedPoses } from './parkedPoses';

/** A piece moved this close to the player's car (m, three.js x and z) is the player's doing. */
const MINE = 9;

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
      session.car.damage += s.tally.update(i, p.moved.keys(), (k) => nearCar(p, k, session));
    });
  });
  return null;
}

/** Whether moved piece `k` of a store is near the player's car. */
function nearCar(store: ParkedPoses, k: number, session: DriveSession): boolean {
  const pose = store.moved.get(k);
  return !pose || Math.hypot(pose.x - session.car.x, pose.z + session.car.y) < MINE;
}
