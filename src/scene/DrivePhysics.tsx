/**
 * The drive's physics: fixed steps of 1/60 s in the render loop, just before the other
 * per-frame work (camera, wheels, shadow). In the slow motion of a wreck (game/session.ts
 * `crash`) each frame is one short step instead, as long as the game's time moved on in it
 * (`DriveSession.pace`), so it stays smooth on any screen.
 */
import { useFrame } from '@react-three/fiber';
import { Physics, useRapier } from '@react-three/rapier';
import { useCallback, useSyncExternalStore, type ReactNode } from 'react';
import type { GameSession } from '../game/session';
import type { DriveSession } from './driveSession';

/** Steps (s) shorter than this are left out, and longer ones cut. */
const STEP = { least: 1e-4, most: 1 / 60 };

export function DrivePhysics({ game, session, paused, children }: { game?: GameSession; session?: DriveSession; paused: boolean; children: ReactNode }) {
  const subscribe = useCallback((fn: () => void) => game?.subscribe(fn) ?? (() => {}), [game]);
  const slow = useSyncExternalStore(subscribe, () => Boolean(game?.crash));
  return (
    <Physics timeStep={slow ? 'vary' : 1 / 60} updatePriority={-1} paused={paused || slow}>
      {slow && !paused && session && <SlowSteps session={session} />}
      {children}
    </Physics>
  );
}

function SlowSteps({ session }: { session: DriveSession }) {
  const { step } = useRapier();
  useFrame((_, dt) => {
    const by = Math.min(STEP.most, dt * session.pace);
    if (by > STEP.least) step(by);
  }, -1);
  return null;
}
