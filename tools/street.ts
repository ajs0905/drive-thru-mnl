/**
 * What's on the street besides the cops, for the headless chases (tools/chaseSim.ts): the
 * same traffic, parked cars, street furniture and roadblock pieces the drive has
 * (scene/Drive.tsx), in the same physics bodies, without drawing any of it.
 *
 * Left out: the breakaway pieces (sheds, kiosks), which only the player's car breaks, and
 * what's in the parking decks.
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import { PARKED_MODELS, PARKED_PAINTS } from '../src/car/parked';
import type { GameSession } from '../src/game/session';
import { propLists } from '../src/geometry/dressing';
import type { MapData, Point } from '../src/map/types';
import type { DriveSession } from '../src/scene/driveSession';
import { PARKED_CARS } from '../src/scene/parkedBodies';
import { ParkedPool, type Placed, type PoolOptions } from '../src/scene/parkedPool';
import { PARKED_Y, ParkedPoses } from '../src/scene/parkedPoses';
import { PROP_POOL, PROP_Y, propItem } from '../src/scene/propBodies';
import { ROADBLOCK_POOL, ROADBLOCK_Y } from '../src/scene/roadblockBodies';
import { stepTraffic, trafficBodies, type TrafficBodies } from '../src/scene/trafficBodies';
import { parkingRoom, TrafficSim } from '../src/traffic/sim';
import { TRAFFIC_TIERS } from '../src/traffic/tiers';

/** The player's car as the pools and the camera see it. */
interface Viewer {
  p: Point;
  heading: number;
}

/** In the camera's view, near enough: ahead of the player within about 45 degrees, or right by them. */
const VIEW = { near: 25, far: 450, cos: 0.7 };

export class Street {
  readonly traffic: TrafficSim;
  private readonly bodies: TrafficBodies;
  private readonly pools: ParkedPool<Placed>[] = [];
  private readonly blocks = new Map<number, ParkedPool<Placed>>();
  private readonly rapier: typeof RAPIER;
  private readonly world: RAPIER.World;
  private readonly game: GameSession;
  private readonly from: Point;

  constructor(rapier: typeof RAPIER, world: RAPIER.World, map: MapData, game: GameSession, from: Point, oldPhysics = false) {
    this.bodies = trafficBodies(oldPhysics);
    [this.rapier, this.world, this.game, this.from] = [rapier, world, game, from];
    this.traffic = new TrafficSim(game.graph, {
      count: TRAFFIC_TIERS.high.count,
      models: PARKED_MODELS.map((m) => ({ size: [m.size[0], m.size[1]], weight: m.weight })),
      paints: PARKED_PAINTS.map((p) => p.weight),
      room: parkingRoom(map.roads, map.parked ?? []),
      signals: game.signals,
    });
    this.pools.push(this.pool(map.parked ?? [], PARKED_Y, oldPhysics ? undefined : (PARKED_CARS as unknown as PoolOptions<Placed>)));
    this.pools.push(this.pool(propLists(map.dressing ?? []).knock.map(propItem), PROP_Y, PROP_POOL as unknown as PoolOptions<Placed>));
  }

  private pool(items: Placed[], y: number, options?: PoolOptions<Placed>): ParkedPool<Placed> {
    return new ParkedPool<Placed>(this.rapier, this.world, items, new ParkedPoses(), y, this.from, options);
  }

  /** Before each physics step. */
  step(player: RAPIER.RigidBody, session: DriveSession) {
    for (const pool of this.pools) pool.beforeStep(player, this.world.timestep);
    stepTraffic(this.traffic, this.bodies, this.world, this.rapier, player, session.cops.values(), session.copColliders);
  }

  /** Traffic cars that have been hit and aren't back in the flow. */
  get hit(): number {
    return this.bodies.loose.size;
  }

  /** Once a frame: the parked cars, props and roadblock pieces near the player in and out. */
  frame(viewer: Viewer, dt: number) {
    const onScreen = (x: number, _y: number, z: number) => {
      const [dx, dy] = [x - viewer.p[0], -z - viewer.p[1]];
      const d = Math.hypot(dx, dy);
      return d < VIEW.near || (d < VIEW.far && (dx * Math.cos(viewer.heading) + dy * Math.sin(viewer.heading)) / d > VIEW.cos);
    };
    const up = new Set(this.game.units.roadblocks.map((b) => b.id));
    for (const [id, pool] of this.blocks) {
      if (up.has(id)) continue;
      pool.dispose();
      this.blocks.delete(id);
    }
    for (const b of this.game.units.roadblocks) {
      if (b.pieces.length && !this.blocks.has(b.id)) this.blocks.set(b.id, this.pool(b.pieces, ROADBLOCK_Y, ROADBLOCK_POOL as unknown as PoolOptions<Placed>));
    }
    for (const pool of [...this.pools, ...this.blocks.values()]) pool.update(viewer.p, dt, onScreen);
  }

  /** How far to the side (m, + left) a player would pull to get by what's ahead of them (traffic, and cops in their way); 0 with the road clear. Round the nearest one on the side with more room, and not into the next one. */
  dodge(viewer: Viewer, speed: number, cops: Iterable<{ x: number; y: number; speed: number; heading: number }> = []): number {
    const [c, s] = [Math.cos(viewer.heading), Math.sin(viewer.heading)];
    const look = Math.max(16, speed * 1.8);
    const ahead: { along: number; left: number }[] = [];
    const add = (x: number, y: number, v: number, heading: number) => {
      const [dx, dy] = [x - viewer.p[0], y - viewer.p[1]];
      const [along, left] = [dx * c + dy * s, -dx * s + dy * c];
      // Going the same way about as fast: nothing to get round.
      if (along > 0 && along < look && Math.abs(left) < 7 && v * Math.cos(heading - viewer.heading) < speed - 1) ahead.push({ along, left });
    };
    for (const a of this.traffic.agents) add(a.x, a.y, a.v, a.heading);
    for (const k of cops) add(k.x, k.y, k.speed, k.heading);
    const free = (side: number) => ahead.every((a) => Math.abs(a.left - side) > 2.3);
    for (const side of [0, 2.6, -2.6, 3.8, -3.8, 5.2, -5.2]) if (free(side)) return side;
    return 0;
  }
}
