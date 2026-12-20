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
import { ParkedPool, type Placed, type PoolOptions } from '../src/scene/parkedPool';
import { PARKED_Y, ParkedPoses } from '../src/scene/parkedPoses';
import { PROP_POOL, PROP_Y, propItem } from '../src/scene/propBodies';
import { ROADBLOCK_POOL, ROADBLOCK_Y } from '../src/scene/roadblockBodies';
import { stepTraffic, trafficBodies } from '../src/scene/trafficBodies';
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
  private readonly bodies = trafficBodies();
  private readonly pools: ParkedPool<Placed>[] = [];
  private readonly blocks = new Map<number, ParkedPool<Placed>>();
  private readonly rapier: typeof RAPIER;
  private readonly world: RAPIER.World;
  private readonly game: GameSession;
  private readonly from: Point;

  constructor(rapier: typeof RAPIER, world: RAPIER.World, map: MapData, game: GameSession, from: Point) {
    [this.rapier, this.world, this.game, this.from] = [rapier, world, game, from];
    this.traffic = new TrafficSim(game.graph, {
      count: TRAFFIC_TIERS.high.count,
      models: PARKED_MODELS.map((m) => ({ size: [m.size[0], m.size[1]], weight: m.weight })),
      paints: PARKED_PAINTS.map((p) => p.weight),
      room: parkingRoom(map.roads, map.parked ?? []),
      signals: game.signals,
    });
    this.pools.push(this.pool(map.parked ?? [], PARKED_Y));
    this.pools.push(this.pool(propLists(map.dressing ?? []).knock.map(propItem), PROP_Y, PROP_POOL as unknown as PoolOptions<Placed>));
  }

  private pool(items: Placed[], y: number, options?: PoolOptions<Placed>): ParkedPool<Placed> {
    return new ParkedPool<Placed>(this.rapier, this.world, items, new ParkedPoses(), y, this.from, options);
  }

  /** Before each physics step. */
  step(player: RAPIER.RigidBody, session: DriveSession) {
    stepTraffic(this.traffic, this.bodies, this.world, this.rapier, player, session.cops.values(), session.copColliders);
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

  /** How far to the side (m, + left) a player would pull to get by the traffic ahead of them; 0 with the road clear. */
  dodge(viewer: Viewer, speed: number): number {
    const [c, s] = [Math.cos(viewer.heading), Math.sin(viewer.heading)];
    let [near, side] = [Math.max(12, speed * 1.4), 0];
    for (const a of this.traffic.agents) {
      const [dx, dy] = [a.x - viewer.p[0], a.y - viewer.p[1]];
      const [along, left] = [dx * c + dy * s, -dx * s + dy * c];
      if (along < 0 || along > near || Math.abs(left) > 2.2) continue;
      // By the side with more of the road on it: left of a car keeping right, right of one coming.
      [near, side] = [along, Math.cos(a.heading - viewer.heading) > -0.3 ? 2.8 : -2.8];
    }
    return side;
  }
}
