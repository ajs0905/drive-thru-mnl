/**
 * Kamote Mode's cops on the road: a cop car (CopCar.tsx) for each live unit of the game
 * session's force (kamote/units.ts): idle units near the player, and every unit in a
 * chase. Re-renders only when the live units change (a unit joins, leaves, wakes or
 * sleeps); each car reads its unit's role and slot every frame.
 */
import { useLoader } from '@react-three/fiber';
import { Suspense, useEffect, useSyncExternalStore, type RefObject } from 'react';
import type { RapierCollider, RapierRigidBody } from '@react-three/rapier';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { COPS, type CopId } from '../car/cops';
import type { FindReset } from '../car/vehicle';
import type { GameSession } from '../game/session';
import { LINEUP, lineupAt } from '../kamote/units';
import { CopCar } from './CopCar';
import type { DriveSession } from './driveSession';
import type { RoadLights } from './roadLights';

/** Fetches a level's cop cars (both their models), so they're here before the first one comes. */
function fetchCops(level: number) {
  const { chaser, also, rammer } = lineupAt(level);
  const kinds = [chaser, also?.kind, rammer].filter((k): k is CopId => Boolean(k));
  for (const k of kinds) useLoader.preload(GLTFLoader, [COPS[k].model, COPS[k].farModel!].map((m) => `${import.meta.env.BASE_URL}${m}`));
}

export function Cops({
  game,
  session,
  groundY,
  findReset,
  blockers,
  player,
  paused,
  reduceFlashing,
  roadLights,
  shades,
  near,
}: {
  game: GameSession;
  session: DriveSession;
  groundY: number;
  findReset?: FindReset;
  blockers: RefObject<RapierCollider | null>[];
  /** The player's car's body (a PIT or a ram pushes it). */
  player?: RefObject<RapierRigidBody | null>;
  paused: boolean;
  reduceFlashing?: boolean;
  /** Where their lights on the road are drawn. */
  roadLights?: RoadLights;
  /** Buildings throw shadows (Medium and High): a car in one throws none of its own. */
  shades?: boolean;
  /** From this far from the camera (m) they're drawn with their lighter models (the quality's `copsNear`). */
  near: number;
}) {
  useSyncExternalStore(game.subscribe, () => (game.ready ? game.units.version : -1));
  // The cars of this alert level and the next one (1 and 2 as the drive starts).
  const level = useSyncExternalStore(game.subscribe, () => game.chase?.level ?? 1);
  useEffect(() => {
    fetchCops(level);
    if (level < LINEUP.length) fetchCops(level + 1);
  }, [level]);
  if (!game.ready) return null;
  return (
    <>
      {game.units.list
        .filter((u) => u.live)
        .map((u) => (
          <Suspense key={u.id} fallback={null}>
            <CopCar unit={u} game={game} session={session} groundY={groundY} findReset={findReset} blockers={blockers} player={player} paused={paused} reduceFlashing={reduceFlashing} roadLights={roadLights} shades={shades} near={near} />
          </Suspense>
        ))}
    </>
  );
}
