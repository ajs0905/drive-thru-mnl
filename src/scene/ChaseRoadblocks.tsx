/**
 * Kamote Mode's chase roadblocks (kamote/roadblocks.ts): each one's cones and drums, drawn
 * like the edge's roadblocks (Roadblocks.tsx) and knocked about by the same physics pool.
 * Their cop cars are units (Cops.tsx). Re-renders when the roadblocks change.
 */
import { useState, useSyncExternalStore } from 'react';
import type { GameSession } from '../game/session';
import type { ChaseRoadblock } from '../kamote/roadblocks';
import { ParkedPhysics } from './ParkedPhysics';
import { ParkedPoses } from './parkedPoses';
import { ROADBLOCK_POOL, ROADBLOCK_Y } from './roadblockBodies';
import { Roadblocks } from './Roadblocks';

/** How far (m) a roadblock's pieces are drawn. */
const FAR = 220;

export function ChaseRoadblocks({ game, spawn }: { game: GameSession; spawn: [number, number] }) {
  useSyncExternalStore(game.subscribe, () => (game.ready ? game.units.roadblockVersion : -1));
  if (!game.ready) return null;
  return (
    <>
      {game.units.roadblocks.map((b) => (
        <OneRoadblock key={b.id} block={b} spawn={spawn} />
      ))}
    </>
  );
}

function OneRoadblock({ block, spawn }: { block: ChaseRoadblock; spawn: [number, number] }) {
  const [poses] = useState(() => new ParkedPoses());
  if (!block.pieces.length) return null;
  return (
    <>
      <Roadblocks props={block.pieces} loose={block.pieces} poses={poses} far={FAR} shadows={false} />
      <ParkedPhysics cars={block.pieces} poses={poses} spawn={spawn} options={ROADBLOCK_POOL} groundY={ROADBLOCK_Y} />
    </>
  );
}
