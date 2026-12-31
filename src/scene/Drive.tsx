/**
 * Drive mode: the physics world and the car. Loaded on demand (React.lazy in App.tsx),
 * so the physics engine's download (about 830 KB gzipped) only happens when the player
 * starts driving.
 *
 * The car appears at `start` (Play starts at High Street), or, without one (the debug map
 * view), on the road nearest to where the camera was looking, facing roughly the way the
 * camera faced. `paused` stops the physics (loading screen, tablet, big map). The ground is flat; everything else solid or drivable is
 * built from the map when driving starts (geometry/collision.ts) as two static triangle
 * meshes: walls (buildings, walls and fences, the playable edge), which the chase camera
 * keeps in front of, and structures (flyover decks and ramps, footbridge sides, posts).
 * Parked cars near the player are physics bodies too (ParkedPhysics.tsx), and so are the
 * roadblocks' cones, drums, barricades and signs. Traffic drives the avenues around the
 * player (Traffic.tsx), the traffic lights cycle (SignalLights.tsx), and the modes run
 * alongside (RunDriver.tsx). On tiers
 * that have it, fast driving blurs the screen's edges (SpeedBlur.tsx).
 *
 * Kamote Mode: the cops on the road (Cops.tsx), idle ones near the player and every one
 * in a chase, with the player's car to push (PITs and rams); the chase's roadblocks' cones
 * and drums (ChaseRoadblocks.tsx); the parking decks (geometry/parkingDecks.ts) in the collision meshes, their
 * columns and gate posts in a third one (`posts`: the cops' feelers feel them, the camera
 * doesn't), their light posts, signs and gate arms knockable like the street furniture
 * (deckProps.ts), and the cars in their stalls pooled like the street's. For testing its
 * cars, `car` swaps the player's car (`?drive=` a cop or any player's car) and `lineup` parks the cop cars
 * behind the start (`?cops`, CopLineup.tsx).
 *
 * The player's car is the one picked in the Showroom (`playerCar`, car/playerCars.ts).
 * Picking another mid-drive (the menu pauses the game) puts it where the old one was.
 */
import { roadLevel } from '../car/roadLevel';
import { useFrame, useThree } from '@react-three/fiber';
import { CuboidCollider, RigidBody, TrimeshCollider, type RapierCollider, type RapierRigidBody } from '@react-three/rapier';
import { World } from '@dimforge/rapier3d-compat';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Vector3 } from 'three';
import { curbFinder } from '../car/curbSpot';
import { resetSpotFinder, type ResetSpot } from '../car/resetSpot';
import { headingOfDirection, spawnOnRoad, yawForHeading, type Spawn } from '../car/spawn';
import type { ResetPose } from '../car/vehicle';
import type { NitroKit } from '../car/nitro';
import { copById } from '../car/cops';
import { playerCarById, playerSpec } from '../car/playerCars';
import { restLift, type CarSpec } from '../car/spec';
import { buildCollision, LAND_GROUPS, RAIL_FRICTION, SURFACE_FLAGS } from '../geometry/collision';
import { decksOf, underDeck } from '../geometry/parkingDecks';
import type { Dressing, MapData, ParkedCar } from '../map/types';
import { DECK_PROP_POOL, type PropItem } from './deckProps';
import { PARKED_CARS } from './parkedBodies';
import type { PoolOptions } from './parkedPool';
import { OLD_PHYSICS } from './physicsChoice';
import { Car } from './Car';
import { Cops } from './Cops';
import { CopBody } from './copBody';
import { DamageCount } from './DamageCount';
import { ROAD_Y } from './cityGeometry';
import { ParkedPhysics } from './ParkedPhysics';
import type { DriveSession } from './driveSession';
import type { ParkedPoses } from './parkedPoses';
import type { DebrisStore } from './breakaway';
import { PropPhysics } from './PropPhysics';
import { ROADBLOCK_POOL, ROADBLOCK_Y, type LooseProp } from './roadblockBodies';
import { ChaseRoadblocks } from './ChaseRoadblocks';
import { RoadLights } from './roadLights';
import { RunDriver } from './RunDriver';
import { SignalLights } from './SignalLights';
import { Traffic } from './Traffic';
import { RunMarkers } from './RunMarkers';
import { DrivePhysics } from './DrivePhysics';
import { HitCar } from './hitCar';
import { Rain } from './Rain';
import { SpeedBlur } from './SpeedBlur';
import { WarmUp } from './WarmUp';
import { TrafficSim } from '../traffic/sim';
import type { GameSession } from '../game/session';

// Only behind a test link, so not in the drive's own file.
const PerfReadout = lazy(() => import('./PerfReadout'));
const CopLineup = lazy(() => import('./CopLineup').then((m) => ({ default: m.CopLineup })));
/** What `?perf` times. */
const TIMED = { cop: CopBody, traffic: TrafficSim, hit: HitCar, world: World };

/**
 * The cars in the parking decks' stalls are bodies only this close (m): a deck has cars on
 * every floor, and a pool reaching as far as the street's would make hundreds at once.
 */
const STREET_POOL: PoolOptions<ParkedCar> | undefined = OLD_PHYSICS ? undefined : PARKED_CARS;
const STALL_POOL: PoolOptions<ParkedCar> = { ...STREET_POOL, radius: 28, margin: 8 };

/** Top of the physics ground: about where roads are drawn (0.18 to 0.22 m), so tires sit on them. */
const GROUND_Y = 0.2;

/** A car swapped in mid-drive starts this far (m) above where the old one's origin was, and drops onto its wheels. */
const SWAP_LIFT = 0.05;

type CarSpawn = { position: [number, number, number]; yaw: number };

export default function Drive({
  map,
  parked,
  stalls,
  deckProps,
  speedBlur = false,
  fullRain = false,
  roadblocks,
  start,
  session,
  paused = false,
  props,
  game,
  traffic = 0,
  trafficNear = 90,
  copsNear = 60,
  signalsNear = 300,
  car,
  playerCar,
  lineup = false,
  reduceFlashing = false,
  shades = false,
  nitro = null,
  perf = false,
}: {
  map: MapData;
  parked?: ParkedPoses;
  /** The cars parked in the parking decks' stalls (under the decks, and on the top decks), and where moved ones are (shared with the renderer). */
  stalls?: { cars: ParkedCar[]; poses: ParkedPoses }[];
  /** What can be knocked over in the parking decks (light posts, signs, gate arms), and where moved ones are (shared with the renderer). */
  deckProps?: { items: PropItem[]; poses: ParkedPoses };
  speedBlur?: boolean;
  /** More rain, and the street in its puddles (Medium and High, Rain.tsx). */
  fullRain?: boolean;
  /** The roadblocks' loose pieces and where moved ones are (shared with the renderer). */
  roadblocks?: { loose: LooseProp[]; poses: ParkedPoses };
  /** Where the car starts; nearest the camera's target if not given. */
  start?: Spawn | null;
  session?: DriveSession;
  paused?: boolean;
  /** Street furniture the car can knock over or break, and where moved pieces and debris are (shared with the renderer). */
  props?: { knock: Dressing[]; broke: Dressing[]; knockPoses: ParkedPoses; breakPoses: ParkedPoses; debris: DebrisStore };
  /** The modes (cargo runs): stepped every frame, and their markers drawn. */
  game?: GameSession;
  /** Cars of traffic to keep around the player (0: none), and how far (m) they're drawn as full models. */
  traffic?: number;
  trafficNear?: number;
  /** Cop cars are drawn with their full model out to this distance (m, the quality's). */
  copsNear?: number;
  /** How far (m) the traffic lights' lamps are drawn lit (as far as the poles themselves). */
  signalsNear?: number;
  /** For testing: the id of a cop car (car/cops.ts) or a player's car (car/playerCars.ts, owned or not) to drive instead of the picked one; anything else means the picked one. */
  car?: string | null;
  /** The player's car (the save's `car`, car/playerCars.ts); the starter if not given. */
  playerCar?: string;
  /** Park the cops behind the start, for testing them. */
  lineup?: boolean;
  /** On a device set to reduce motion (light bars glow steady). */
  reduceFlashing?: boolean;
  /** Buildings throw shadows (Medium and High): a car in one throws none of its own. */
  shades?: boolean;
  /** The player's car's nitro, if it has any (car/nitro.ts). */
  nitro?: NitroKit | null;
  /** For testing (`?perf`): what a frame spends its time on, in a corner. */
  perf?: boolean;
}) {
  const spec = useMemo(() => copById(car) ?? playerCarById(car) ?? playerSpec(playerCar), [car, playerCar]);
  // The car the drive started with: the start, the ground and the pools are placed for it.
  const [firstSpec] = useState(spec);
  const get = useThree((s) => s.get);
  const speed = useRef(0);
  const reportSpeed = useCallback((v: number) => {
    speed.current = v;
  }, []);
  // Decided once, when driving starts.
  const startSpawn = useMemo((): CarSpawn => {
    if (start) return { position: [start.p[0], GROUND_Y + (start.z ?? 0) + restLift(firstSpec), -start.p[1]] as [number, number, number], yaw: yawForHeading(start.heading) };
    const { controls, camera } = get();
    const target = (controls as unknown as { target?: Vector3 } | null)?.target ?? new Vector3();
    const dir = camera.getWorldDirection(new Vector3());
    const facing = headingOfDirection(dir.x, dir.z);
    const s = spawnOnRoad(map, [target.x, -target.z], facing) ?? { p: [target.x, -target.z], heading: facing };
    return { position: [s.p[0], GROUND_Y + (s.z ?? 0) + restLift(firstSpec), -s.p[1]] as [number, number, number], yaw: yawForHeading(s.heading) };
  }, [map, get, start, firstSpec]);
  // Another car picked in the Showroom: it takes the old one's place (where it was last drawn, facing the same way).
  const [swap, setSwap] = useState<{ spec: CarSpec; spawn: CarSpawn } | null>(null);
  if (spec !== (swap?.spec ?? firstSpec)) {
    const c = session?.car;
    setSwap({ spec, spawn: c?.placed ? { position: [c.x, c.height + SWAP_LIFT, -c.y], yaw: yawForHeading(c.heading) } : startSpawn });
  }
  const spawn = swap?.spawn ?? startSpawn;

  // Inside a parking building (not on its open top deck): no rain there.
  const indoors = useMemo(() => {
    const decks = decksOf(map);
    return (x: number, y: number, z: number) => underDeck(decks, [x, -z], y);
  }, [map]);
  const solid = useMemo(() => buildCollision(map, { surfaceY: ROAD_Y, decks: decksOf(map) }), [map]);
  // The reset key's open-road search (car/resetSpot.ts): building it takes about 100 ms on a desktop.
  const finder = useMemo(() => ({ find: null as ReturnType<typeof resetSpotFinder> | null }), []);
  const avoid = useMemo(() => (roadblocks?.loose ?? []).map((r) => r.p), [roadblocks]);
  // And the cops' roads, both under the loading screen: later they'd stop the game for a moment.
  useEffect(() => {
    finder.find ??= resetSpotFinder(map, avoid, curbFinder(map, avoid));
    game?.prepareChase();
  }, [map, finder, avoid, game]);
  const findReset = useMemo(
    () =>
      (x: number, y: number, z: number, heading: number, free?: (pose: ResetPose) => boolean): ResetPose | null => {
        finder.find ??= resetSpotFinder(map, avoid, curbFinder(map, avoid));
        const pose = (s: ResetSpot): ResetPose => ({ x: s.p[0], y: ROAD_Y[s.cls] + s.z, z: -s.p[1], yaw: yawForHeading(s.heading) });
        const s = finder.find([x, -z], heading, roadLevel(y, GROUND_Y), free && ((c) => free(pose(c))));
        return s && pose(s);
      },
    [map, finder, avoid],
  );
  const spawnAt = useMemo((): [number, number] => [startSpawn.position[0], -startSpawn.position[2]], [startSpawn]);
  // The pieces the car can knock over or break, for Kamote Mode's property damage.
  const damageStores = useMemo(() => [props?.knockPoses, props?.breakPoses, roadblocks?.poses, deckProps?.poses].filter((p): p is ParkedPoses => p !== undefined), [props, roadblocks, deckProps]);
  // Down in a cut the splashes land on its road; anywhere else at street level.
  const rainFloor = useCallback(() => (session?.car.placed ? Math.min(0, roadLevel(session.car.height, 0.2)) : 0), [session]);
  const walls = useRef<RapierCollider>(null);
  const surface = useRef<RapierCollider>(null);
  const structures = useRef<RapierCollider>(null);
  const rails = useRef<RapierCollider>(null);
  const decks = useRef<RapierCollider>(null);
  const columns = useRef<RapierCollider>(null);
  // What blocks a cop's view; the cops' feelers feel the first and the last (kamote, copBody.ts).
  const sightBlockers = useMemo(() => [walls, structures, rails, decks, columns], []);
  const carBody = useRef<RapierRigidBody>(null);
  // The player's and the cops' lights on the road.
  const roadLights = useMemo(() => new RoadLights(), []);
  useEffect(() => () => roadLights.dispose(), [roadLights]);
  useFrame((_, dt) => roadLights.update(dt));

  return (
    <DrivePhysics game={game} session={session} paused={paused}>
      {perf && session && (
        <Suspense fallback={null}>
          <PerfReadout session={session} timed={TIMED} />
        </Suspense>
      )}
      <RigidBody type="fixed" colliders={false}>
        {solid.ground.map(([x, z, hx, hz], i) => <CuboidCollider key={i} args={[hx, 0.5, hz]} position={[x, GROUND_Y - 0.5, z]} friction={1} />)}
        {/* Low friction so the car scrapes along walls instead of sticking to them. (Rapier can't build an empty mesh: the sample map has none.) */}
        {solid.walls.indices.length > 0 && <TrimeshCollider ref={walls} args={[solid.walls.vertices, solid.walls.indices]} friction={0.2} restitution={0.1} />}
        {/* Decks need road grip; their sides are thin enough that it barely matters. */}
        {solid.structures.indices.length > 0 && <TrimeshCollider ref={structures} args={[solid.structures.vertices, solid.structures.indices]} friction={1} restitution={0.1} />}
        {/* The flyovers' barriers. */}
        {solid.rails.indices.length > 0 && <TrimeshCollider ref={rails} args={[solid.rails.vertices, solid.rails.indices, SURFACE_FLAGS] as unknown as [Float32Array, Uint32Array]} friction={RAIL_FRICTION} restitution={0.05} />}
        {solid.ends.map(([x, y, z, hx, hy, hz, yaw], i) => <CuboidCollider key={`end${i}`} args={[hx, hy, hz]} position={[x, y, z]} rotation={[0, yaw, 0]} friction={RAIL_FRICTION} restitution={0.05} />)}
        {/* The flyovers' and ramps' asphalt. */}
        {solid.decks.indices.length > 0 && <TrimeshCollider ref={decks} args={[solid.decks.vertices, solid.decks.indices]} friction={1} restitution={0.1} collisionGroups={LAND_GROUPS} />}
        {/* The ground where it isn't flat. */}
        {solid.surface.indices.length > 0 && <TrimeshCollider ref={surface} args={[solid.surface.vertices, solid.surface.indices, SURFACE_FLAGS] as unknown as [Float32Array, Uint32Array]} friction={1} restitution={0.1} />}
        {/* The sidewalks, blocks and parks. */}
        {solid.land.indices.length > 0 && <TrimeshCollider args={[solid.land.vertices, solid.land.indices, SURFACE_FLAGS] as unknown as [Float32Array, Uint32Array]} friction={1} restitution={0.1} collisionGroups={LAND_GROUPS} />}
        {/* The parking decks' columns and posts. */}
        {solid.posts.indices.length > 0 && <TrimeshCollider ref={columns} args={[solid.posts.vertices, solid.posts.indices]} friction={0.5} restitution={0.1} />}
      </RigidBody>
      <Car key={spec.id} spec={spec} spawn={spawn} onSpeed={reportSpeed} cameraBlockers={walls} ground={surface} ceilings={structures} flyovers={decks} indoors={indoors} session={session} paused={paused} findReset={findReset} bodyRef={carBody} reduceFlashing={reduceFlashing} roadLights={roadLights} shades={shades} nitro={nitro} />
      <primitive object={roadLights.group} />
      <primitive object={roadLights.spray.mesh} />
      {lineup && (
        <Suspense fallback={null}>
          <CopLineup spawn={startSpawn} groundY={GROUND_Y} findReset={findReset} reduceFlashing={reduceFlashing} />
        </Suspense>
      )}
      {props && <PropPhysics knock={props.knock} broke={props.broke} knockPoses={props.knockPoses} breakPoses={props.breakPoses} debris={props.debris} spawn={spawnAt} car={carBody} />}
      {parked && map.parked && <ParkedPhysics cars={map.parked} poses={parked} spawn={spawnAt} options={STREET_POOL} player={carBody} />}
      {stalls?.map((s, i) => <ParkedPhysics key={i} cars={s.cars} poses={s.poses} spawn={spawnAt} options={STALL_POOL} player={carBody} />)}
      {deckProps && deckProps.items.length > 0 && <ParkedPhysics cars={deckProps.items} poses={deckProps.poses} spawn={spawnAt} options={DECK_PROP_POOL} />}
      {roadblocks && roadblocks.loose.length > 0 && (
        <ParkedPhysics cars={roadblocks.loose} poses={roadblocks.poses} spawn={spawnAt} options={ROADBLOCK_POOL} groundY={ROADBLOCK_Y} />
      )}
      {game && session && <RunDriver game={game} session={session} paused={paused} />}
      {session && damageStores.length > 0 && <DamageCount stores={damageStores} session={session} />}
      {game && session && <Cops game={game} session={session} groundY={GROUND_Y} findReset={findReset} blockers={sightBlockers} player={carBody} paused={paused} reduceFlashing={reduceFlashing} roadLights={roadLights} shades={shades} near={copsNear} />}
      {game && <ChaseRoadblocks game={game} spawn={spawnAt} />}
      {game && <RunMarkers game={game} />}
      {game && map.dressing && <SignalLights game={game} pieces={map.dressing} near={signalsNear} paused={paused} knock={props?.knock} knockPoses={props?.knockPoses} />}
      {game && session && traffic > 0 && <Traffic game={game} map={map} count={traffic} near={trafficNear} car={carBody} session={session} walls={walls} shades={shades} spray={roadLights.spray} />}
      {(speedBlur || (nitro && !reduceFlashing)) && <SpeedBlur speed={speed} fast={speedBlur} session={session} nitro={nitro && !reduceFlashing ? session?.nitro : undefined} />}
      <Suspense fallback={null}>
        <WarmUp />
      </Suspense>
      {/* After the car, which places the camera. */}
      <Rain full={fullRain} floor={rainFloor} />
    </DrivePhysics>
  );
}
