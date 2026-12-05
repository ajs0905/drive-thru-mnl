/**
 * Kamote Mode's chase in the drive: while the game session has one (game/session.ts
 * `chase`), its cop (CopCar.tsx), fresh for each chase. One cop for now, a Patrol Sedan;
 * the alert levels bring the rest.
 */
import { Suspense, useSyncExternalStore, type RefObject } from 'react';
import type { RapierCollider } from '@react-three/rapier';
import { COPS } from '../car/cops';
import type { ResetPose } from '../car/vehicle';
import type { GameSession } from '../game/session';
import { CopCar } from './CopCar';
import type { DriveSession } from './driveSession';

export function Chase({
  game,
  session,
  groundY,
  findReset,
  blockers,
  paused,
  reduceFlashing,
}: {
  game: GameSession;
  session: DriveSession;
  groundY: number;
  findReset?: (x: number, y: number, z: number, heading: number) => ResetPose | null;
  blockers: RefObject<RapierCollider | null>[];
  paused: boolean;
  reduceFlashing?: boolean;
}) {
  const id = useSyncExternalStore(game.subscribe, () => (game.chase ? game.chaseId : 0));
  if (!id) return null;
  return (
    <Suspense fallback={null}>
      <CopCar key={id} spec={COPS['patrol-sedan']} game={game} session={session} groundY={groundY} findReset={findReset} blockers={blockers} paused={paused} reduceFlashing={reduceFlashing} />
    </Suspense>
  );
}
