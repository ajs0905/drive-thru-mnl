/**
 * A Kamote Mode cop car (one unit of kamote/units.ts): its own Rapier body and ray-cast
 * vehicle, the same handling as the player's (car/vehicle.ts), driven by kamote/pursuit.ts
 * instead of keys. What it does goes by its unit's role:
 *
 * - **Idle**: parked at the curb, lights off, handbrake on; it still looks for the
 *   player, and a violation in its sight starts a chase (game/session.ts).
 * - **Patrol**: lights off, cruising by the rules (one-ways kept, right-hand lane) to its
 *   next stop; it looks for the player too.
 * - **Chase** and **ambush** (a rammer coming in): lights on. It plans a route about once a second (on the
 *   cops' roads, which go against one-ways) to the player while it sees them; to the
 *   radio's last call while another cop does (kamote/chase.ts `RADIO`: where they were and
 *   on the way they were going since); else to where they were last seen and on down
 *   their road the way they were going (kamote/pursuit.ts `roadGuess`), then round there
 *   on nearby roads, further out the longer they stay unseen (searching); and it drives for its slot round the player
 *   (kamote/units.ts) when close and in its own sight. Fallen far behind or out of sight,
 *   it may get a catch-up boost, by chance (kamote/pursuit.ts `catchUp`).
 * - **Leave**: lights off, driving away to its goal.
 * - **Block** (a roadblock, kamote/roadblocks.ts): parked across the road, lights on,
 *   handbrake on, looking for the player.
 * - **Lurk** (on a side street ahead): parked, lights off, until it charges out at the
 *   player (it's a chaser then, charging: an intercept even from a standstill).
 * - **Ambush**: comes in already rolling at the player, and charges them head on.
 *
 * A cop given a spot ahead goes for it along the player's road (kamote/pursuit.ts
 * `roadSlot`, worked out every `SPOT_EVERY` s): its route goes there, and getting past the
 * player its feelers see the player's car, so it goes round it at their pace. A door
 * squeeze (the unit's `squeeze`) has both doors swipe in at once. With `?debug` it reports
 * where it's steering for, drawn on the minimap.
 * - **Disabled**: every light off, lying where it ended up (never put back), smoking.
 *
 * K5's moves, hits, HP and weight (kamote/tactics.ts, kamote/pursuit.ts, kamote/takedowns.ts):
 * a move the chase's budget allows (the game's `moves`) that reaches the player's car lands
 * by the alert level: a PIT spins it, a ram or a swipe shoves it, an SUV's ram rolls it too.
 * A cop for a spot ahead, while far off, heads for where the player will be. Crashes cost
 * the cop HP by what it hit (the player's car most, into its side more; another cop, traffic
 * or a wall less; less while it's making a move); it smokes as it loses them (copSmoke.ts).
 * Out of HP, or lying on its side or roof a moment (or stuck leaning), a cop in the chase is disabled: the game hears of
 * it (the drive session's `copDisabled`) and takes it out of the chase; it smokes thickly
 * where it lies. Its weight follows what it's doing (light just driving, heavy making a
 * move or blocking ahead, by car at a roadblock): the body is made at the lightest and the
 * rest added as mass, with its engine and brakes scaled to match. A hard crash, the
 * player's or a chasing cop's, adds a roll push (a heavy cop rolls less).
 *
 * Each physics step it feels ahead with three short rays (kamote/pursuit.ts `Feelers`)
 * against buildings and walls and anything that moves (parked cars, traffic, props, other
 * cops, the player), so it can steer round them. Every `SIGHT_EVERY` s it looks for the
 * player: a few rays from its roof to the player's car, against the buildings, walls and
 * flyover structures. What it sees and how close it is goes to the drive session each
 * frame, and a crash of the player's while touching it counts as a hit on a cop (ramming).
 *
 * Drawn like the parked test cops: full model near, the lighter one past the quality's
 * `copsNear`, light bar flashing and the head and tail lamps with it (all steady with
 * reduced motion), lamp halos, brake lights, a blob shadow. It also reports whether it's in the
 * camera's view: a cop's car is never taken away in plain view (kamote/units.ts). Flipped or lost, a chasing cop is put back behind the player, an idle one where
 * it was parked.
 *
 * The two models and their level of detail switch are made in one `useMemo`: React's
 * StrictMode (dev) runs a memo twice, and with the switch in a memo of its own, its second
 * run took the models away from the switch React kept, so the cop showed only its shadow.
 */
import { useFrame, useLoader } from '@react-three/fiber';
import { RigidBody, useBeforePhysicsStep, useRapier, type RapierCollider, type RapierRigidBody } from '@react-three/rapier';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { Frustum, LOD, Matrix4, Quaternion, Sphere, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { DriveInput } from '../car/controls';
import { COPS, isSuv } from '../car/cops';
import { lampFlash, sirenGlow, SIRENS } from '../car/sirens';
import { headingOfDirection, yawForHeading } from '../car/spawn';
import { wheelHardPoint, type CarSpec } from '../car/spec';
import { chassisCollider, newDriveState, poseLost, resetOnGround, setupWheels, stepVehicle, type FindReset, type ResetPose, type VehicleController } from '../car/vehicle';
import type { GameSession } from '../game/session';
import { CHASE, COOLDOWN } from '../kamote/chase';
import { aheadSlot, boosted, catchUp, catchUpDistance, cutoffTarget, OVERTAKE, roadSlot, type RoadSpot, endMove, FEELER_ANGLE, feelerReach, huntTarget, newCatchUp, newDriver, pursue, PURSUIT, PURSUIT_MOVES, queueBack, roadGuess, SEARCH, searchRing, travelling, setRoute, spawnBehind, tacticFor, wantsRoute, type Feelers, type Moving, type Spot } from '../kamote/pursuit';
import { pitSpin, ramRoll, ramShove, swipeShove } from '../kamote/tactics';
import { COP_HP, copRoll, crashDamageStep, crashRollStep, TAKEDOWN, damageShare, disabledBy, newCrashRoll, newCrashTally, smokeStage, tiltStep, weighted, weightFor, WEIGHT, type HitBy } from '../kamote/takedowns';
import { PATROL, type Unit } from '../kamote/units';
import { drivePassing, openGaps, PASSING, passRoadblock, roadblockAhead, sampleAcross, type ChaseRoadblock, type Gap } from '../kamote/roadblocks';
import { contactShadow, placeShadow, placeSunShadow, prepareCarModel, setBrakeLights, setLampFlash, setReverseLights, sunShadowMesh, updateHalos, updateSirens, type CarModel } from './carModel';
import { CarSurroundings } from './carSurroundings';
import { lampsOn } from './lightMaterials';
import { setCarIndoor } from './carShine';
import type { RoadLights } from './roadLights';
import { useRoadLightSlot } from './useRoadLightSlot';
import { underDeck } from '../geometry/parkingDecks';
import type { CopReport, DriveSession } from './driveSession';
import { CopSmoke } from './copSmoke';
import { rollPush, shove, spin, touchingBody } from './takedownBodies';
import { copBody, notACar, separate, spotFree } from './clearSpot';

/**
 * Seconds between looks for the player, and the heights (m) the rays go from (over the
 * cop's light bar) and to (the player's roof): high enough to see over guard rails,
 * hedges and most fences, which hid the player too often at body height.
 */
const SIGHT_EVERY = 0.2;
const EYE = 2.3;
const BODY = 1.5;
/** Where a chasing cop is put back when it's flipped or lost (m back along the road). */
const RESPAWN_BACK = 70;
/** Searching round where the player has likely got to (kamote/pursuit.ts SEARCH): a new spot on reaching one (`SEARCH_REACHED` m) or after `SEARCH_FOR` s. */
const SEARCH_REACHED = 15;
const SEARCH_FOR = 12;
/** A leaving cop's share of its top speed. */
const LEAVE_SHARE = 0.7;
/** Parked: the handbrake on, nothing else (the brake pedal reverses a stopped car). */
const PARKED: DriveInput = { throttle: 0, brake: 0, steer: 0, handbrake: true };
/** Heights (m) this close count as the same level (the cop drives straight at the player only then). */
const SAME_LEVEL = 2;
/** The car's body sits about this far (m) over the road it's on. */
const BODY_ABOVE_GROUND = 0.6;
/** Seconds between working out a cop's spot ahead along the road. */
const SPOT_EVERY = 0.1;
/** A rear shunt that lands: this much spin (rad/s) to unsettle the player. */
const SHUNT_SPIN = 0.9;
/** Seconds upside down before it's put back (a chasing one is disabled instead; put back only if the game didn't take it, after `FLIPPED_CHASING`). */
const FLIPPED_FOR = 2;
const FLIPPED_CHASING = 6;
/** The player's crash counts as a hit on the cop when they're this close (m, center to center). */
const HIT_NEAR = 6.5;
/** A parked cop: the player's car touching it, moving over `TOUCH_SPEED` (m/s), is a bump; once per `TOUCH_REST` s. */
const TOUCH_SPEED = 1.5;
const TOUCH_REST = 1.5;

export function CopCar({
  unit,
  game,
  session,
  groundY,
  findReset,
  blockers,
  player: playerBody,
  paused,
  reduceFlashing = false,
  roadLights,
  shades = false,
  near: nearest,
}: {
  /** Its unit (kamote/units.ts), read every frame: the role and slot change under it. */
  unit: Unit;
  game: GameSession;
  session: DriveSession;
  groundY: number;
  /** Drive's open-road search: a fallback start when the road behind can't be found. */
  findReset?: FindReset;
  /** The colliders that block the cop's view (buildings and walls, flyover structures). */
  blockers: RefObject<RapierCollider | null>[];
  /** The player's car's body: what a PIT or a ram pushes. */
  player?: RefObject<RapierRigidBody | null>;
  paused: boolean;
  reduceFlashing?: boolean;
  /** Where its lights on the road are drawn. */
  roadLights?: RoadLights;
  /** Buildings throw shadows (Medium and High): a car in one throws none of its own. */
  shades?: boolean;
  /** From this far from the camera (m) it's drawn with its lighter model. */
  near: number;
}) {
  const spec = COPS[unit.kind];
  const [nearGltf, farGltf] = useLoader(GLTFLoader, [spec.model, spec.farModel ?? spec.model].map((m) => `${import.meta.env.BASE_URL}${m}`));
  const { models, lod } = useMemo(() => {
    const near = prepareCarModel(nearGltf.scene, false, spec.blueSirens);
    const far = prepareCarModel(farGltf.scene, false, spec.blueSirens);
    const l = new LOD();
    l.addLevel(near.root, 0);
    l.addLevel(far.root, nearest);
    return { models: [near, far], lod: l };
  }, [nearGltf, farGltf, spec, nearest]);
  const shadow = useMemo(() => contactShadow(spec), [spec]);
  const sunShadow = useMemo(() => sunShadowMesh(), []);
  const around = useMemo(() => new CarSurroundings((unit.id % 7) / 7), [unit.id]);
  const slot = useRoadLightSlot(roadLights);
  const smoke = useMemo(() => new CopSmoke(), []);
  useEffect(
    () => () => {
      models.forEach((m) => m.dispose());
      shadow.geometry.dispose();
      shadow.material.dispose();
      sunShadow.geometry.dispose();
      sunShadow.material.dispose();
      smoke.dispose();
    },
    [models, shadow, sunShadow, smoke],
  );

  /** Where it starts: its unit's spot (three.js space), decided once. */
  const start = useMemo((): ResetPose => placeAt(unit.spot, unit.rough, findReset, groundY), [unit, findReset, groundY]);

  const body = useRef<RapierRigidBody>(null);
  const { world, rapier } = useRapier();
  const sim = useRef({
    vc: null as VehicleController | null,
    drive: newDriveState(),
    driver: newDriver(),
    input: { throttle: 0, brake: 0, steer: 0, handbrake: false } as DriveInput,
    feel: { left: Infinity, ahead: Infinity, right: Infinity } as Feelers,
    /** Searching round where the player was last seen: the spot it's heading for, and for how much longer. */
    search: null as Spot | null,
    searchFor: 0,
    /** A patrol's stop its route goes to. */
    patrolTo: null as Spot | null,
    /** Catching up (rubber-banding): the roll, this step's boost, and the boosted specs by twentieths. */
    catchUp: newCatchUp(),
    boost: 0,
    specs: new Map<number, CarSpec>(),
    flipped: 0,
    impacts: -1,
    /** Seconds before a bump on a parked cop counts again. */
    touchRest: 0,
    sightIn: 0,
    /** Its spot ahead along the road (a slot ahead), worked out every `SPOT_EVERY` s. */
    roadSpot: null as RoadSpot | null,
    spotIn: 0,
    seen: false,
    /** How far under a parking deck it is (0 to 1, eased): lit by the parking's lights there. */
    indoor: 0,
    /** Its chassis collider (for touching the player's car), its hard-crash roll, how far it is toward being disabled lying over (takedowns.ts `tiltStep`), and whether the game was told it's disabled (and its smoke burst out). */
    collider: null as RapierCollider | null,
    /** The open gaps through the roadblock it's coming up to (which one: its id, -1 none), looked at again in `gapsIn` s. */
    gaps: [] as Gap[],
    gapsOf: -1,
    gapsIn: 0,
    roll: newCrashRoll(),
    tiltedFor: 0,
    disabled: false,
    burst: false,
    /** HP left, and the crash going on's damage so far. */
    hp: COP_HP[unit.kind],
    tally: newCrashTally(),
    /** The crash going on (its crash counter), and whether the player's car is in it. */
    crashId: -1,
    byPlayer: false,
    /** Its weight now (a share of its mass) and the one its body was last given; making a move the budget counts. */
    weight: 1,
    massAt: -1,
    moving: false,
  });

  useEffect(() => {
    const b = body.current;
    if (!b) return;
    const s = sim.current;
    // Made at its lightest; the rest of its weight is added mass (each step, for what it's doing).
    const collider = world.createCollider(chassisCollider(rapier, { ...spec, mass: spec.mass * WEIGHT.base }), b);
    session.copColliders.add(collider.handle);
    const vc = world.createVehicleController(b);
    setupWheels(vc, spec);
    resetOnGround(world, rapier, b, spec, groundY, start);
    // Coming in already rolling (an ambusher): at its speed, the way it faces.
    if (unit.startSpeed > 0) b.setLinvel({ x: Math.sin(start.yaw) * unit.startSpeed, y: 0, z: Math.cos(start.yaw) * unit.startSpeed }, true);
    s.vc = vc;
    s.collider = collider;
    return () => {
      endMoveOf(s, game, unit.id, false, game.chase?.level ?? 1);
      session.copColliders.delete(collider.handle);
      s.vc = null;
      s.collider = null;
      world.removeVehicleController(vc);
      world.removeCollider(collider, false);
      leave(session, unit.id);
    };
  }, [world, rapier, spec, start, groundY, session, unit, game]);

  useBeforePhysicsStep((w) => {
    const s = sim.current;
    const b = body.current;
    if (!s.vc || !b) return;
    const dt = w.timestep;
    const t = b.translation();
    const r = b.rotation();
    const upY = 1 - 2 * (r.x * r.x + r.z * r.z);
    s.flipped = upY < 0.3 ? s.flipped + dt : 0;
    const chasing = unit.role === 'chase' || unit.role === 'ambush';
    const inChase = chasing || unit.role === 'block';
    const alert = game.chase?.level ?? 1;
    // Its weight for what it's doing, eased in (the body is made light; the rest is added mass).
    const doing = unit.role === 'disabled' ? 'disabled' : unit.role === 'block' ? 'roadblock' : s.driver.move || s.driver.stopping || unit.role === 'ambush' || unit.charge > 0 ? 'attack' : 'cruise';
    const target = weightFor(unit.kind, doing);
    s.weight += clamp(target - s.weight, -WEIGHT.ease * dt, WEIGHT.ease * dt);
    if (Math.abs(s.weight - s.massAt) > 0.02) {
      b.setAdditionalMass(spec.mass * Math.max(0, s.weight - WEIGHT.base), true);
      s.massAt = s.weight;
    }
    // Disabled: it lies where it is, handbrake on.
    if (unit.role === 'disabled') {
      if (!poseLost(t, r)) stepVehicle(s.vc, b, specFor(s.specs, spec, 0, s.weight), s.drive, PARKED, dt, false);
      return;
    }
    if (poseLost(t, r) || s.flipped > (inChase ? FLIPPED_CHASING : FLIPPED_FOR)) {
      const free = spotFree(w, rapier, b);
      resetOnGround(w, rapier, b, spec, groundY, chasing ? behindPlayer(game, session, RESPAWN_BACK, findReset, groundY, free) : placeAt(unit.spot, unit.rough, findReset, groundY, free));
      endMoveOf(s, game, unit.id, false, alert);
      Object.assign(s, { drive: newDriveState(), driver: newDriver(), flipped: 0, tiltedFor: 0, disabled: false, roll: newCrashRoll(), tally: newCrashTally() });
      return;
    }
    const heading = headingOfDirection(2 * (r.x * r.z + r.w * r.y), 1 - 2 * (r.x * r.x + r.y * r.y));
    const cop = { p: [t.x, -t.z] as [number, number], heading, speed: s.vc.currentVehicleSpeed() };
    const car = session.car;
    // The way the player is going (backing up: turned round), kamote/pursuit.ts `travelling`.
    const player = travelling({ p: [car.x, car.y] as [number, number], heading: car.heading, speed: car.speed });
    let input: DriveInput = PARKED;
    s.boost = 0;
    if (unit.role !== 'idle' && unit.role !== 'block' && unit.role !== 'lurk') {
      const chase = game.chase;
      const toward = (to: { p: [number, number]; heading: number; speed: number }, z: number) => {
        if (wantsRoute(s.driver, dt)) setRoute(s.driver, game.copRoute({ p: cop.p, heading, z: Math.max(0, t.y - 0.6) }, { p: to.p, heading: to.heading, z }));
      };
      // The feelers ignore the player's car, but for a cop getting past it to a spot ahead (it has to go round).
      const copAlong = (cop.p[0] - player.p[0]) * Math.cos(player.heading) + (cop.p[1] - player.p[1]) * Math.sin(player.heading);
      const passing = aheadSlot(unit.slot) && copAlong < OVERTAKE.past && unit.role === 'chase';
      feelAhead(w, rapier, b, blockers[0], blockers[2], passing ? null : (playerBody?.current ?? null), spec.halfExtents[2], heading, cop.speed, s.feel, playerBody?.current ?? null, Math.abs(car.speed));
      if (unit.role === 'leave') {
        const goal = unit.goal ?? unit.spot;
        toward({ ...goal, speed: 0 }, goal.z);
        pursue(s.driver, cop, { ...goal, speed: 0 }, false, spec.tuning.topSpeed * LEAVE_SHARE, dt, s.input, s.feel);
      } else if (unit.role === 'patrol') {
        // Cruising by the rules to its next stop, in the right-hand lane.
        const goal = unit.goal ?? unit.spot;
        if (wantsRoute(s.driver, dt) && (s.patrolTo !== goal || !s.driver.route)) {
          setRoute(s.driver, game.patrolRoute({ p: cop.p, heading, z: Math.max(0, t.y - 0.6) }, goal));
          s.patrolTo = goal;
        }
        pursue(s.driver, cop, { ...goal, speed: 0 }, false, PATROL.speed, dt, s.input, s.feel);
      } else {
        // Its own eyes first. Another cop seeing the player: by the radio's last call (where,
        // and on the way they were going since), so it closes in a moment behind, not on the
        // spot like a hive mind. Nobody seeing them: where they were last seen and on, then
        // searching round there.
        let target = player;
        const suv = isSuv(unit.kind);
        // The chase's move budget says whether it may start a move; an ambusher always may (charging the player is what it's for).
        const charging = unit.role === 'ambush' || unit.charge > 0;
        const tactic = { ...tacticFor(alert, suv, charging || game.moves.free(unit.id, game.clock, alert)), squeeze: unit.squeeze > 0, charge: charging, back: queueBack(unit.queue) };
        if (s.seen || !chase?.lastSeen) s.search = null;
        else if (chase.seen && chase.radio) {
          s.search = null;
          target = huntTarget(chase.radio, chase.time - chase.radioAt);
        } else {
          // Down the player's road the way they were going, then searching round the furthest guess (the ring growing).
          const hunt = roadGuess(game.graph, chase.lastSeen, chase.unseen);
          s.searchFor -= dt;
          const reached = (p: [number, number], m: number) => Math.hypot(p[0] - cop.p[0], p[1] - cop.p[1]) < m;
          if (chase.unseen > PURSUIT.guessFor && (s.search ? reached(s.search.p, SEARCH_REACHED) || s.searchFor <= 0 : reached(hunt.p, 25) || chase.unseen > PURSUIT.guessFor + 6)) {
            s.search = game.searchSpot(hunt.p, SEARCH.near, searchRing(COOLDOWN.ring, chase.unseen), hunt.heading);
            s.searchFor = SEARCH_FOR;
          }
          target = s.search ? { ...s.search, speed: 0 } : hunt;
        }
        // A cop for a spot ahead, still far off: for where the player will be (its route may well take a parallel street).
        const gap = Math.hypot(player.p[0] - cop.p[0], player.p[1] - cop.p[1]);
        // A spot ahead along the road (it bends with the road), worked out every so often.
        s.spotIn -= dt;
        if (s.spotIn <= 0) {
          s.spotIn = SPOT_EVERY;
          s.roadSpot = aheadSlot(unit.slot) ? roadSlot(game.graph, { ...player, z: Math.max(0, car.height - 0.6) }, unit.slot) : null;
        }
        if (target === player && alert >= PURSUIT_MOVES.cutoff.from && aheadSlot(unit.slot) && gap > PURSUIT_MOVES.cutoff.far) target = cutoffTarget(player);
        else if (target === player && s.roadSpot) target = { p: s.roadSpot.p, heading: s.roadSpot.heading, speed: player.speed };
        toward(target, chase?.lastSeen?.z ?? 0);
        // Same level: a player on a flyover above (or below) isn't one to drive straight at, or to bust.
        const level = Math.abs(car.height - t.y) < SAME_LEVEL;
        // Catching up (more the further behind, more at higher levels), and from level 3 a little more pace whatever.
        s.boost = Math.max(catchUp(s.catchUp, catchUpDistance(cop.p, player, unit.slot), s.seen, alert, dt, aheadSlot(unit.slot)), PURSUIT_MOVES.levelBoost[Math.min(PURSUIT_MOVES.levelBoost.length, alert) - 1]);
        const was = s.driver.move;
        // Driving for the player (the slot's frame); the route goes to `target` (its spot ahead, or where the player will be).
        const frame = target.p === s.roadSpot?.p ? player : target;
        pursue(s.driver, cop, frame, s.seen && level, specFor(s.specs, spec, s.boost, s.weight).tuning.topSpeed, dt, s.input, s.feel, unit.slot, unit.loose, tactic, frame === player ? s.roadSpot : null);
        if (!was && s.driver.move) {
          game.moves.begin(unit.id);
          s.moving = true;
        } else if (was && !s.driver.move) endMoveOf(s, game, unit.id, false, alert);
        // A move that reaches the player's car: a PIT spins it, a ram or a swipe shoves it (an SUV's ram rolls it too); a pin keeps pushing for as long as it lasts.
        const pb = playerBody?.current;
        const move = s.driver.move;
        if (move && move !== 'pin' && pb && s.collider && session.bigHits && !session.hold && touchingBody(w, s.collider, pb)) {
          // The side the cop is on (+1 its left): a PIT pushes the tail the other way, so the nose turns toward the cop; a ram or a swipe pushes the car away.
          const side = s.driver.moveSide;
          if (move === 'pit') spin(pb, pitSpin(alert) * side);
          else if (move === 'ram') {
            shove(pb, side, ramShove(alert, suv));
            rollPush(pb, ramRoll(alert, suv) * side);
          } else if (move === 'swipe') shove(pb, side, swipeShove(alert));
          else if (move === 'shunt') spin(pb, SHUNT_SPIN * side);
          endMove(s.driver, true);
          endMoveOf(s, game, unit.id, true, alert);
        }
      }
      // A roadblock between it and where it's going: through a gap its car fits, or it stops short (kamote/roadblocks.ts PASSING).
      const block = roadblockAhead(game.units.roadblocks, cop, s.driver.aim);
      if (block) {
        s.gapsIn -= dt;
        if (s.gapsIn <= 0 || s.gapsOf !== block.id) {
          s.gaps = gapsAt(w, rapier, block, t.y + 1.05, b, playerBody?.current ?? null, blockers[0].current, spec.halfExtents[0] * 2);
          [s.gapsIn, s.gapsOf] = [GAPS_EVERY, block.id];
        }
        drivePassing(passRoadblock(block, cop, s.gaps, spec.halfExtents[0] * 2), cop, s.input);
      } else s.gapsOf = -1;
      input = session.hold ? PARKED : s.input;
    }
    // Sunk into another car: pushed back out (the player's car does its own; each pair of cops once). Only cars: props are knocked aside by the solver.
    const mine = playerBody?.current;
    const isCop = copBody(session.copColliders);
    separate(w, b, (o) => o.handle === mine?.handle || (o.handle < b.handle && isCop(o)) || notACar(isCop)(o));
    stepVehicle(s.vc, b, specFor(s.specs, spec, s.boost, s.weight), s.drive, input, dt, false);
    // Crashes: HP lost by what it hit; a hard one can roll it (a heavy car less).
    if (s.drive.impacts !== s.crashId) [s.crashId, s.byPlayer] = [s.drive.impacts, false];
    if (s.drive.crashing && s.collider) {
      const hit = hitShare(w, s.collider, playerBody?.current ?? null, session, cop, !!s.driver.move);
      s.byPlayer ||= hit.player;
      s.hp -= crashDamageStep(s.tally, s.drive.impacts, s.drive.impact, hit.share, true);
    }
    if (inChase) {
      // Hit by the player, it rolls easily; crashing into anything else, much less.
      const roll = s.byPlayer ? crashRollStep(s.roll, s.drive.impacts, s.drive.impact, s.drive.impactSide, s.drive.crashing, TAKEDOWN.byPlayer) : crashRollStep(s.roll, s.drive.impacts, s.drive.impact, s.drive.impactSide, s.drive.crashing) * TAKEDOWN.otherRoll;
      rollPush(b, copRoll(roll, s.weight));
      // Out of HP, or lying on its side or roof (or stuck leaning, still) a moment: disabled.
      s.tiltedFor = tiltStep(s.tiltedFor, upY, cop.speed, dt);
      if (!s.disabled && disabledBy(s.hp, s.tiltedFor)) {
        s.disabled = true;
        endMoveOf(s, game, unit.id, false, alert);
        session.copDisabled(unit.id);
      }
    }
    // The player crashed into the cop (their cars touching, not just close by): a hit on a cop. A parked one counts a bump too.
    const gap = Math.hypot(player.p[0] - cop.p[0], player.p[1] - cop.p[1]);
    s.touchRest = Math.max(0, s.touchRest - dt);
    const touching = gap < HIT_NEAR && !!mine && !!s.collider && touchingBody(w, s.collider, mine);
    // Only when the player hit the cop: not a cop's move into them, or a cop driving into them.
    if (touching && s.impacts >= 0 && car.impacts > s.impacts && !s.driver.move && playerHit(player, cop, b.linvel(), gap)) countHit(session);
    else if (touching && unit.role === 'idle' && Math.abs(car.speed) > TOUCH_SPEED && s.touchRest <= 0) {
      countHit(session);
      s.touchRest = TOUCH_REST;
    }
    s.impacts = car.impacts;
  });

  const at = useMemo(() => ({ cop: new Vector3(), from: new Vector3(), toCamera: new Vector3(), fwd: new Vector3(), quat: new Quaternion() }), []);
  const glow = useMemo(() => ({ red: 0, blue: 0 }), []);
  const flash = useMemo(() => lampFlash(0, false), []);
  const view = useMemo(() => ({ frustum: new Frustum(), matrix: new Matrix4(), ball: new Sphere(new Vector3(), spec.halfExtents[2] + 0.5) }), [spec]);
  useFrame((state, frameDt) => {
    const s = sim.current;
    const vc = s.vc;
    const b = body.current;
    if (!vc || !b) return;
    lod.getWorldPosition(at.cop);
    lod.getWorldQuaternion(at.quat);
    for (const m of models) {
      spec.wheels.forEach((w, i) => {
        const node = m.wheels[w.name];
        node.position.y = wheelHardPoint(spec, w)[1] - (vc.wheelSuspensionLength(i) ?? spec.tuning.suspensionRest);
        node.rotation.set(vc.wheelRotation(i) ?? 0, vc.wheelSteering(i) ?? 0, 0);
      });
    }
    at.fwd.set(0, 0, 1).applyQuaternion(at.quat);
    const facing = at.fwd.dot(at.toCamera.copy(state.camera.position).sub(at.cop).normalize());
    // A cop waiting on a side street keeps its lights off until it charges out.
    const lights = unit.role === 'chase' || unit.role === 'ambush' || unit.role === 'block';
    // Smoke off the hood as it loses HP; a burst and the thickest once it's disabled.
    const hood = at.from.copy(at.fwd).multiplyScalar(spec.halfExtents[2] * 0.6).add(at.cop);
    hood.y += 0.9;
    if (unit.role === 'disabled' && !s.burst) {
      s.burst = true;
      smoke.burst(hood.x, hood.y, hood.z);
    }
    smoke.update(paused ? 0 : Math.min(frameDt, 0.1), hood.x, hood.y, hood.z, unit.role === 'disabled' ? 3 : smokeStage(s.hp, COP_HP[unit.kind]));
    // Each cop in its own time, so a line of them doesn't flash as one.
    const flashTime = state.clock.elapsedTime + unit.id * SIRENS.period * 0.37;
    sirenGlow(flashTime, !lights ? 'off' : reduceFlashing ? 'steady' : 'flash', glow);
    const decks = game.hideouts?.decks ?? [];
    const inside = decks.length > 0 && underDeck(decks, [at.cop.x, -at.cop.z], at.cop.y - BODY_ABOVE_GROUND) ? 1 : 0;
    s.indoor += (inside - s.indoor) * Math.min(1, frameDt * 5);
    // Disabled: every light off (light bar, head and tail lamps, their halos).
    const dark = unit.role === 'disabled';
    // Backing up, the brake key is the reverse: white lights, no brake lights.
    const reversing = vc.currentVehicleSpeed() < -0.3 && !dark;
    const braking = s.drive.braking && !reversing && !dark;
    // The head and tail lamps flash with the light bar, a side at a time.
    lampFlash(flashTime, lights && !reduceFlashing, braking, flash);
    for (const m of models) {
      updateSirens(m, glow);
      setBrakeLights(m, braking);
      setReverseLights(m, reversing);
      setLampFlash(m, flash, reversing);
      updateHalos(m, braking, dark ? 0 : -facing, dark ? 0 : facing, reversing);
      if (dark) lampsOff(m);
      setCarIndoor(m.shell, s.indoor);
    }
    // Shadow under the wheels that touch the ground.
    let y = 0;
    let n = 0;
    for (let i = 0; i < spec.wheels.length; i++) {
      if (!vc.wheelIsInContact(i)) continue;
      y += vc.wheelContactPoint(i)?.y ?? 0;
      n++;
    }
    around.update(rapier, blockers[0], at.cop.x, n > 0 ? y / n : at.cop.y, at.cop.z, at.fwd.x, at.fwd.z, spec.halfExtents[2], lampsOn() && !dark, shades, Math.min(frameDt, 0.1));
    roadLights?.set(slot.current, { x: at.cop.x, z: at.cop.z, fx: at.fwd.x, fz: at.fwd.z, half: spec.halfExtents[2], ground: n > 0 ? y / n : null, braking, walls: around.walls, dark, siren: glow, blueSirens: spec.blueSirens }, Math.min(frameDt, 0.1));
    placeShadow(shadow, at.cop.x, n > 0 ? y / n : null, at.cop.z, Math.atan2(at.fwd.x, at.fwd.z));
    placeSunShadow(sunShadow, at.cop.x, n > 0 ? y / n : null, at.cop.z, Math.atan2(at.fwd.x, at.fwd.z), spec, around.sun);

    // Looking for the player, a few times a second.
    const car = session.car;
    // Center to center, up and down too: a player on a flyover over the cop isn't beside it.
    const distance = Math.hypot(car.x - at.cop.x, car.y + at.cop.z, car.height - at.cop.y);
    if (!paused) s.sightIn -= Math.min(frameDt, 0.1);
    if (s.sightIn <= 0) {
      s.sightIn = SIGHT_EVERY;
      s.seen = distance < CHASE.sight && sees(world, rapier, b, blockers, at.from.set(at.cop.x, at.cop.y + EYE, at.cop.z), car);
    }
    const mode = unit.role === 'idle' || unit.role === 'patrol' || unit.role === 'disabled' ? unit.role : unit.role === 'block' ? 'roadblock' : unit.role === 'lurk' ? 'side street' : unit.role === 'leave' ? 'leaving' : `${unit.role === 'ambush' ? 'ambush' : unit.slot} ${s.search ? 'search' : s.driver.mode}${unit.squeeze > 0 ? ' squeeze' : ''}`;
    const doing = s.boost > 0.005 ? `${mode}, +${Math.round(s.boost * 100)}%` : mode;
    const parked = unit.role === 'idle' || unit.role === 'block' || unit.role === 'lurk' || unit.role === 'disabled';
    view.ball.center.copy(at.cop);
    const onScreen = view.frustum.setFromProjectionMatrix(view.matrix.multiplyMatrices(state.camera.projectionMatrix, state.camera.matrixWorldInverse)).intersectsSphere(view.ball);
    report(session, unit.id, at.cop, headingOfDirection(at.fwd.x, at.fwd.z), vc.currentVehicleSpeed(), s.seen, distance, lights, onScreen, doing, parked ? null : (s.driver.route?.points ?? null), parked || unit.role === 'patrol' ? null : s.driver.aim);
  });

  return (
    <>
      <RigidBody ref={body} colliders={false} position={[start.x, start.y + 0.3, start.z]} rotation={[0, start.yaw, 0]} canSleep={false} ccd angularDamping={spec.tuning.angularDamping} linearDamping={spec.tuning.linearDamping}>
        <primitive object={lod} />
      </RigidBody>
      <primitive object={shadow} />
      <primitive object={sunShadow} />
      <primitive object={smoke.group} />
    </>
  );
}

/** The cop's report to the drive session, for the chase (game/session.ts) and the maps, and what it's doing and its route for the `?debug` minimap. */
function report(session: DriveSession, id: number, at: Vector3, heading: number, speed: number, seen: boolean, distance: number, lights: boolean, onScreen: boolean, mode: string, route: CopReport['route'], aim: CopReport['aim']) {
  const r = session.cops.get(id);
  const now = { x: at.x, y: -at.z, heading, speed, seen, distance, lights, onScreen, mode, route, aim };
  if (r) Object.assign(r, now);
  else session.cops.set(id, now);
}

/** The feelers: three rays from the cop's nose, ahead and off to each side, against buildings and walls (`walls`), the parking decks' columns (`columns`) and anything not fixed in place but the player's car (which it's after, not avoiding). */
function feelAhead(
  world: ReturnType<typeof useRapier>['world'],
  rapier: ReturnType<typeof useRapier>['rapier'],
  own: RapierRigidBody,
  walls: RefObject<RapierCollider | null>,
  columns: RefObject<RapierCollider | null> | undefined,
  player: RapierRigidBody | null,
  halfLength: number,
  heading: number,
  speed: number,
  out: Feelers,
  playerBody: RapierRigidBody | null = null,
  playerSpeed = 0,
) {
  const t = own.translation();
  const reach = feelerReach(speed);
  const wall = walls.current?.handle;
  const column = columns?.current?.handle;
  const target = player?.handle;
  const solid = (c: { handle: number; parent: () => { handle: number; isFixed: () => boolean } | null }) => {
    const parent = c.parent();
    return c.handle === wall || c.handle === column || (!(parent?.isFixed() ?? true) && parent?.handle !== target);
  };
  // The nose (map heading to three.js: x = cos, z = -sin), at bumper height.
  const from = { x: t.x + Math.cos(heading) * halfLength, y: t.y + 0.7, z: t.z - Math.sin(heading) * halfLength };
  let hitPlayer = false;
  const cast = (turn: number) => {
    const h = heading + turn;
    const hit = world.castRay(new rapier.Ray(from, { x: Math.cos(h), y: 0, z: -Math.sin(h) }), reach, true, undefined, undefined, undefined, own, solid);
    if (hit && turn === 0 && playerBody && hit.collider.parent()?.handle === playerBody.handle) hitPlayer = true;
    return hit ? hit.timeOfImpact : Infinity;
  };
  out.left = cast(FEELER_ANGLE);
  out.ahead = cast(0);
  out.right = cast(-FEELER_ANGLE);
  // The player's car ahead: it's moving at the player's speed (going round it, the cop needn't brake as if it stood still).
  out.aheadSpeed = hitPlayer ? playerSpeed : undefined;
}

/** The cop's spec with a catch-up boost and at a weight, each by twentieths, made once each. */
function specFor(cache: Map<number, CarSpec>, spec: CarSpec, boost: number, weight: number): CarSpec {
  const [b, w] = [Math.round(boost * 20), Math.round(weight * 20)];
  const key = b * 1000 + w;
  let out = cache.get(key);
  if (!out) cache.set(key, (out = weighted(boosted(spec, b / 20), w / 20)));
  return out;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** The cop's move is over (or it never got to finish): the chase's budget hears of it; a hit gives the player a breather. */
function endMoveOf(s: { moving: boolean }, game: GameSession, id: number, hit: boolean, level: number) {
  if (!s.moving) return;
  s.moving = false;
  game.moves.end(id, hit, game.clock, level);
}

/**
 * What a crash is worth against the cop, from what it's touching (the most of them): the
 * player's car (more into the cop's side), another cop, a wall or anything fixed, or
 * anything else that moves (traffic, parked cars, props). `braced`: it's making a move.
 */
function hitShare(world: ReturnType<typeof useRapier>['world'], own: RapierCollider, player: RapierRigidBody | null, session: DriveSession, cop: Moving, braced: boolean): { share: number; player: boolean } {
  let best = 0;
  let byPlayer = false;
  world.contactPairsWith(own, (other) => {
    let touching = false;
    world.contactPair(own, other, (m) => {
      if (m.numSolverContacts() > 0) touching = true;
    });
    if (!touching) return;
    const parent = other.parent();
    let by: HitBy;
    let side = false;
    if (player && parent?.handle === player.handle) {
      by = 'player';
      byPlayer = true;
      // Into its side: the player's car off to the side of the cop's nose-to-tail line.
      const p = player.translation();
      const [dx, dy] = [p.x - cop.p[0], -p.z - cop.p[1]];
      side = Math.abs(dx * Math.cos(cop.heading) + dy * Math.sin(cop.heading)) < 0.55 * Math.hypot(dx, dy);
    } else if (session.copColliders.has(other.handle)) by = 'cop';
    else if (!parent || parent.isFixed()) by = 'wall';
    else by = 'traffic';
    best = Math.max(best, damageShare(by, side, braced));
  });
  return { share: best, player: byPlayer };
}

/** Did the player's car hit the cop (rather than the cop hit the player)? The player was closing on the cop faster than the cop on the player. */
function playerHit(player: Moving, cop: Moving, copVel: { x: number; z: number }, gap: number): boolean {
  if (gap < 0.1) return true;
  const [ux, uy] = [(cop.p[0] - player.p[0]) / gap, (cop.p[1] - player.p[1]) / gap];
  const mine = player.speed * (Math.cos(player.heading) * ux + Math.sin(player.heading) * uy);
  const theirs = -(copVel.x * ux - copVel.z * uy);
  return mine > 2 && mine > theirs + 0.5;
}

/** The cop car is gone (its unit left, or the chase is over). */
function leave(session: DriveSession, id: number) {
  session.cops.delete(id);
}

/** Where a unit's spot is in three.js space; with `rough` (no road was found there), an open road nearby. */
function placeAt(spot: Spot, rough: boolean, findReset: FindReset | undefined, groundY: number, free?: (pose: ResetPose) => boolean): ResetPose {
  const pose = { x: spot.p[0], y: groundY + spot.z, z: -spot.p[1], yaw: yawForHeading(spot.heading) };
  // Put back on its spot only if nothing's there now; else the nearest open road.
  return ((rough || (free && !free(pose))) && findReset?.(pose.x, spot.z, pose.z, spot.heading, free)) || pose;
}

/** How often (s) a cop coming up to a roadblock looks again at its gaps. */
const GAPS_EVERY = 0.15;

/**
 * The gaps through roadblock `b` for a car `width` m wide: what's in the way across it
 * (kamote/roadblocks.ts `sampleAcross`), in a band along the road taking in every layout's
 * rows, at barricade and car height (`y`, three.js: cones are lower): anything that moves
 * but this cop and the player's car, and the walls.
 */
function gapsAt(world: ReturnType<typeof useRapier>['world'], rapier: ReturnType<typeof useRapier>['rapier'], b: ChaseRoadblock, y: number, own: RapierRigidBody, player: RapierRigidBody | null, walls: RapierCollider | null, width: number): Gap[] {
  const xs = sampleAcross(b.w);
  const [fx, fy] = [Math.cos(b.heading), Math.sin(b.heading)];
  const [lx, ly] = [-fy, fx];
  // The band's middle, along the road from the line (+ toward where the player comes from), and its half length.
  const mid = (PASSING.front - PASSING.back) / 2;
  const shape = new rapier.Cuboid(PASSING.step / 2, 0.45, (PASSING.front + PASSING.back) / 2);
  const yaw = yawForHeading(b.heading);
  const rot = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
  const taken = xs.map((x) => {
    const [mx, my] = [b.p[0] + lx * x + fx * mid, b.p[1] + ly * x + fy * mid];
    let hit = false;
    world.intersectionsWithShape({ x: mx, y, z: -my }, rot, shape, (c) => {
      const p = c.parent();
      if (c.isSensor()) return true;
      if (c.handle === walls?.handle || (p && !p.isFixed() && p.handle !== own.handle && p.handle !== player?.handle)) {
        hit = true;
        return false;
      }
      return true;
    });
    return hit;
  });
  return openGaps(xs, taken, width + PASSING.room);
}

/** Head and tail lamps off (a disabled cop). */
function lampsOff(m: CarModel) {
  m.lamps.head.emissiveIntensity = m.lamps.tail.emissiveIntensity = 0;
  if (m.lamps.running) m.lamps.running.emissiveIntensity = 0;
}

/** A crash of the player's into the cop. */
function countHit(session: DriveSession) {
  session.car.copHits++;
}

/** Where to put a cop behind the player (three.js space): on the road it came along, or failing that an open road nearby. */
function behindPlayer(game: GameSession, session: DriveSession, back: number, findReset: FindReset | undefined, groundY: number, free?: (pose: ResetPose) => boolean): ResetPose {
  const car = session.car;
  const height = Math.max(0, car.height - 0.6);
  const spot = spawnBehind(game.graph, { p: [car.x, car.y], heading: car.heading, z: height }, back);
  if (spot) return { x: spot.p[0], y: groundY + spot.z, z: -spot.p[1], yaw: yawForHeading(spot.heading) };
  const [bx, by] = [car.x - Math.cos(car.heading) * back, car.y - Math.sin(car.heading) * back];
  return findReset?.(bx, height, -by, car.heading, free) ?? { x: bx, y: groundY + height, z: -by, yaw: yawForHeading(car.heading) };
}

/** Whether a ray from `from` reaches the player's car (its middle, nose or tail) without a building, wall or structure in the way. */
function sees(
  world: ReturnType<typeof useRapier>['world'],
  rapier: ReturnType<typeof useRapier>['rapier'],
  own: RapierRigidBody,
  blockers: RefObject<RapierCollider | null>[],
  from: Vector3,
  car: DriveSession['car'],
): boolean {
  const handles = new Set(blockers.map((b) => b.current?.handle).filter((h): h is number => h !== undefined));
  const [fx, fz] = [Math.cos(car.heading), -Math.sin(car.heading)];
  for (const along of [0, 1.8, -1.8]) {
    const to = { x: car.x + fx * along, y: car.height + BODY, z: -car.y + fz * along };
    const d = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
    const len = Math.hypot(d.x, d.y, d.z);
    if (len < 0.5) return true;
    const dir = { x: d.x / len, y: d.y / len, z: d.z / len };
    const hit = world.castRay(new rapier.Ray(from, dir), len, true, undefined, undefined, undefined, own, (c) => handles.has(c.handle));
    if (!hit) return true;
  }
  return false;
}
