/**
 * A Kamote Mode cop car (one unit of kamote/units.ts): its own Rapier body and ray-cast
 * vehicle, the same handling as the player's (car/vehicle.ts), driven by kamote/ai/ instead of
 * keys. The body and its driving are copBody.ts's; this draws it and passes on what the
 * frame knows. What it does goes by its unit's role:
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
 *   (kamote/units.ts) when close and in its own sight. Its pace goes by
 *   the player's car, with more of it far behind (kamote/ai/pace.ts).
 * - **Leave**: lights off, driving away to its goal.
 * - **Block** (a roadblock, kamote/roadblocks.ts): parked across the road, lights on,
 *   handbrake on, looking for the player.
 * - **Lurk** (on a side street ahead): parked, lights off, until it charges out at the
 *   player (it's a chaser then, charging: an intercept even from a standstill).
 * - **Ambush**: comes in already rolling at the player, and charges them head on.
 *
 * A cop given a spot ahead goes for it along the player's road (kamote/pursuit.ts
 * `roadSlot`, worked out every `SPOT_EVERY` s): its route goes there, and getting past the
 * player its feelers see the player's car, so it goes round it at their pace. What it may do
 * to the player, and when, is the chase's director's (its unit's `part`). With `?debug` it reports
 * where it's steering for, drawn on the minimap.
 * - **Disabled**: every light off, lying where it ended up (never put back), smoking.
 *
 * K5's moves, hits, HP and weight (kamote/tactics.ts, kamote/ai/moves.ts, kamote/takedowns.ts):
 * a move it was given that reaches the player's car lands by the alert level: a PIT spins it,
 * a ram or a swipe shoves it, an SUV's ram rolls it too. Level 5's truck hitting it head on
 * ends the chase (copBody.ts `wreckPlayer`).
 * A cop not following behind, while far off, heads for where the player will be if it can be
 * there in time. Crashes cost
 * the cop HP by what it hit (the player's car most, into its side more; another cop, traffic
 * or a wall less; less while it's making a move); it smokes as it loses them (copSmoke.ts).
 * Out of HP, or lying on its side or roof a moment (or stuck leaning), a cop in the chase is disabled: the game hears of
 * it (the drive session's `copDisabled`) and takes it out of the chase; it smokes thickly
 * where it lies. Its weight follows what it's doing (light just driving, heavy making a
 * move or blocking ahead, by car at a roadblock): the body is made at the lightest and the
 * rest added as mass, with its engine and brakes scaled to match. A hard crash, the
 * player's or a chasing cop's, adds a roll push (a heavy cop rolls less).
 *
 * 15 times a second it feels ahead with three short rays (kamote/ai/driver.ts `Feelers`)
 * against buildings and walls and anything that moves (parked cars, traffic, props, cops
 * standing still, the player), so it can steer round them; it keeps clear of the cops on the
 * move by where they're going (kamote/ai/crowd.ts). Every `SIGHT_EVERY` s it looks for the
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
import { Frustum, LOD, Matrix4, Quaternion, Sphere, Vector3, type PerspectiveCamera } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { COPS } from '../car/cops';
import { lampFlash, sirenGlow, SIRENS } from '../car/sirens';
import { headingOfDirection } from '../car/spawn';

import { type FindReset, type ResetPose } from '../car/vehicle';
import type { GameSession } from '../game/session';
import { COP_HP, smokeStage } from '../kamote/takedowns';
import { type Unit } from '../kamote/units';
import { flatten, onHills } from './hillShader';
import { contactShadow, placeShadow, placeSunShadow, setBrakeLights, setLampFlash, setReverseLights, sitOnRoad, sunShadowMesh, updateHalos, updateSirens, type CarModel } from './carModel';
import { prepareCopModel, rest } from './copModel';
import { CarSurroundings } from './carSurroundings';
import { lampsOn } from './lightMaterials';
import { setCarIndoor } from './carShine';
import { CopBody } from './copBody';
import { OLD_PHYSICS } from './physicsChoice';
import type { RoadLights } from './roadLights';
import { useRoadLightSlot } from './useRoadLightSlot';
import { underDeck } from '../geometry/parkingDecks';
import type { DriveSession } from './driveSession';
import { CopSmoke } from './copSmoke';

/** Within this far (m) of where the near model gives way to the far one, both are kept up to date. */
const EITHER = 8;

/** The car's body sits about this far (m) over the road it's on. */
const BODY_ABOVE_GROUND = 0.6;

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
    const [near, far] = [nearGltf, farGltf].map((g) => sitOnRoad(prepareCopModel(g.scene, spec.blueSirens), OLD_PHYSICS ? null : spec));
    const l = onHills(new LOD());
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
  const start = useMemo((): ResetPose => CopBody.start(unit, findReset, groundY), [unit, findReset, groundY]);

  const body = useRef<RapierRigidBody>(null);
  const { world, rapier } = useRapier();
  const cop = useRef<CopBody | null>(null);
  /** How far under a parking deck it is (0 to 1, eased): lit by the parking's lights there; and whether a disabled one's smoke burst out. */
  const look = useRef({ indoor: 0, burst: false });

  useEffect(() => {
    const b = body.current;
    if (!b) return;
    const made = new CopBody(unit, b, start, { world, rapier, game, session, groundY, findReset, blockers, player: playerBody, oldPhysics: OLD_PHYSICS });
    cop.current = made;
    return () => {
      cop.current = null;
      made.dispose();
    };
  }, [world, rapier, start, groundY, session, unit, game, findReset, blockers, playerBody]);

  useBeforePhysicsStep(() => cop.current?.step());

  const at = useMemo(() => ({ cop: new Vector3(), from: new Vector3(), toCamera: new Vector3(), fwd: new Vector3(), quat: new Quaternion() }), []);
  const glow = useMemo(() => ({ red: 0, blue: 0 }), []);
  const flash = useMemo(() => lampFlash(0, false), []);
  const view = useMemo(() => ({ frustum: new Frustum(), matrix: new Matrix4(), ball: new Sphere(new Vector3(), spec.halfExtents[2] + 0.5) }), [spec]);
  useFrame((state, frameDt) => {
    const made = cop.current;
    if (!made) return;
    const s = made.s;
    lod.getWorldPosition(at.cop);
    lod.getWorldQuaternion(at.quat);
    // Only the model that shows, and both about where they swap.
    const from = flatten(state.camera.position).distanceTo(at.cop) / (state.camera as PerspectiveCamera).zoom - nearest;
    rest(models[0], from > EITHER);
    rest(models[1], from < -EITHER);
    const shown = from > EITHER ? models.slice(1) : from < -EITHER ? models.slice(0, 1) : models;
    const wheels = spec.wheels.map((_, i) => made.drawnWheel(i));
    for (const m of shown) {
      spec.wheels.forEach((w, i) => {
        const node = m.wheels[w.name];
        node.position.y = wheels[i].y;
        node.rotation.set(wheels[i].spin, wheels[i].steer, 0);
      });
    }
    at.fwd.set(0, 0, 1).applyQuaternion(at.quat);
    const facing = at.fwd.dot(at.toCamera.copy(flatten(state.camera.position)).sub(at.cop).normalize());
    const lights = made.lights;
    // Smoke off the hood as it loses HP; a burst and the thickest once it's disabled.
    const hood = at.from.copy(at.fwd).multiplyScalar(spec.halfExtents[2] * 0.6).add(at.cop);
    hood.y += 0.9;
    if (unit.role === 'disabled' && !look.current.burst) {
      look.current.burst = true;
      smoke.burst(hood.x, hood.y, hood.z);
    }
    smoke.update(paused ? 0 : Math.min(frameDt, 0.1), hood.x, hood.y, hood.z, unit.role === 'disabled' ? 3 : smokeStage(s.hp, COP_HP[unit.kind]));
    // Each cop in its own time, so a line of them doesn't flash as one.
    const flashTime = state.clock.elapsedTime + unit.id * SIRENS.period * 0.37;
    sirenGlow(flashTime, !lights ? 'off' : reduceFlashing ? 'steady' : 'flash', glow);
    const decks = game.hideouts?.decks ?? [];
    const inside = decks.length > 0 && underDeck(decks, [at.cop.x, -at.cop.z], at.cop.y - BODY_ABOVE_GROUND) ? 1 : 0;
    const indoor = (look.current.indoor += (inside - look.current.indoor) * Math.min(1, frameDt * 5));
    // Disabled: every light off (light bar, head and tail lamps, their halos).
    const dark = unit.role === 'disabled';
    // Backing up, the brake key is the reverse: white lights, no brake lights.
    const reversing = made.speed() < -0.3 && !dark;
    const braking = s.drive.braking && !reversing && !dark;
    // The head and tail lamps flash with the light bar, a side at a time.
    lampFlash(flashTime, lights && !reduceFlashing, braking, flash);
    for (const m of shown) {
      updateSirens(m, glow);
      setBrakeLights(m, braking);
      setReverseLights(m, reversing);
      setLampFlash(m, flash, reversing);
      updateHalos(m, braking, dark ? 0 : -facing, dark ? 0 : facing, reversing);
      if (dark) lampsOff(m);
      setCarIndoor(m.shell, indoor);
    }
    // Shadow under the wheels that touch the ground.
    const ground = made.wheelsGroundY();
    const [y, n] = ground === null ? [0, 0] : [ground, 1];
    around.update(rapier, blockers[0], at.cop.x, n > 0 ? y / n : at.cop.y, at.cop.z, at.fwd.x, at.fwd.z, spec.halfExtents[2], lampsOn() && !dark, shades, Math.min(frameDt, 0.1));
    roadLights?.set(slot.current, { x: at.cop.x, z: at.cop.z, fx: at.fwd.x, fz: at.fwd.z, half: spec.halfExtents[2], ground: n > 0 ? y / n : null, braking, walls: around.walls, dark, siren: glow, blueSirens: spec.blueSirens }, Math.min(frameDt, 0.1));
    placeShadow(shadow, at.cop.x, n > 0 ? y / n : null, at.cop.z, Math.atan2(at.fwd.x, at.fwd.z));
    placeSunShadow(sunShadow, at.cop.x, n > 0 ? y / n : null, at.cop.z, Math.atan2(at.fwd.x, at.fwd.z), spec, around.sun);

    const distance = made.look(paused ? 0 : Math.min(frameDt, 0.1));
    view.ball.center.copy(at.cop);
    const onScreen = view.frustum.setFromProjectionMatrix(view.matrix.multiplyMatrices(state.camera.projectionMatrix, state.camera.matrixWorldInverse)).intersectsSphere(view.ball);
    made.report(at.cop, headingOfDirection(at.fwd.x, at.fwd.z), distance, onScreen);
  });

  return (
    <>
      <RigidBody ref={body} colliders={false} position={[start.x, start.y + 0.3, start.z]} rotation={[0, start.yaw, 0]} ccd={OLD_PHYSICS} angularDamping={OLD_PHYSICS ? spec.tuning.angularDamping : 0.05} linearDamping={OLD_PHYSICS ? spec.tuning.linearDamping : 0}>
        <primitive object={lod} />
      </RigidBody>
      <primitive object={shadow} />
      <primitive object={sunShadow} />
      <primitive object={smoke.group} />
    </>
  );
}

/** Head and tail lamps off (a disabled cop). */
function lampsOff(m: CarModel) {
  m.lamps.head.emissiveIntensity = m.lamps.tail.emissiveIntensity = 0;
  if (m.lamps.running) m.lamps.running.emissiveIntensity = 0;
}

