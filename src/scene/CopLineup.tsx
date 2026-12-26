/**
 * For testing the cop cars (`?cops`): all of them parked in a row behind where the
 * drive starts, light bars on. Each is a level of detail switch between its full model and
 * its lighter `-far` one (COP_LOD), so driving away shows the swap. They're only drawn
 * (no physics), so the car drives through them.
 *
 * Each stands on the road surface under it (roads are drawn a few cm above the physics
 * ground, more on big roads; the reset spot search knows how high), its tires just
 * touching, with a contact shadow, and its lamp halos face the camera like the player's.
 */
import { useFrame, useLoader } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { Box3, LOD, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { COP_IDS, COP_LOD, COPS, lineupSpots } from '../car/cops';
import { lampFlash, sirenGlow, SIRENS } from '../car/sirens';
import { headingOfDirection } from '../car/spawn';
import type { FindReset } from '../car/vehicle';
import { flatten, onHills } from './hillShader';
import { contactShadow, placeShadow, placeSunShadow, prepareCarModel, setLampFlash, sunShadowMesh, updateHalos, updateSirens, type CarModel } from './carModel';

const URLS = COP_IDS.flatMap((id) => [COPS[id].model, COPS[id].farModel!]).map((path) => `${import.meta.env.BASE_URL}${path}`);

/** A spot's road surface counts if the reset search finds it this close (m); otherwise the flat ground. */
const SURFACE_REACH = 3;

/** How far the model's lowest wheel point is below its origin (m; the tires sit a little into y = 0). */
function wheelBottom(model: CarModel): number {
  const box = new Box3();
  for (const w of Object.values(model.wheels)) box.union(new Box3().setFromObject(w));
  return box.min.y;
}

export function CopLineup({
  spawn,
  groundY,
  findReset,
  reduceFlashing = false,
}: {
  spawn: { position: [number, number, number]; yaw: number };
  groundY: number;
  /** Drive's open-road search, used here for the road's height under each car. */
  findReset?: FindReset;
  reduceFlashing?: boolean;
}) {
  const gltfs = useLoader(GLTFLoader, URLS);
  const cars = useMemo(() => {
    const spots = lineupSpots(spawn.position[0], spawn.position[2], spawn.yaw, COP_IDS.length);
    return COP_IDS.map((id, i) => {
      const spec = COPS[id];
      const near = prepareCarModel(gltfs[i * 2].scene, false, spec.blueSirens);
      const far = prepareCarModel(gltfs[i * 2 + 1].scene, false, spec.blueSirens);
      const [x, z, yaw] = spots[i];
      const pose = findReset?.(x, groundY, z, headingOfDirection(Math.sin(yaw), Math.cos(yaw)));
      const surface = pose && Math.hypot(pose.x - x, pose.z - z) < SURFACE_REACH ? pose.y : groundY;
      const lod = onHills(new LOD());
      lod.name = `cop-${id}`;
      lod.addLevel(near.root, 0);
      lod.addLevel(far.root, COP_LOD.far);
      lod.position.set(x, surface - wheelBottom(near), z);
      lod.rotation.set(0, yaw, 0);
      const shadow = contactShadow(spec);
      placeShadow(shadow, x, surface, z, yaw);
      const sunShadow = sunShadowMesh();
      placeSunShadow(sunShadow, x, surface, z, yaw, spec);
      return { lod, shadow, sunShadow, models: [near, far], forward: new Vector3(Math.sin(yaw), 0, Math.cos(yaw)) };
    });
  }, [gltfs, spawn, groundY, findReset]);
  useEffect(
    () => () =>
      cars.forEach((c) => {
        c.models.forEach((m) => m.dispose());
        for (const s of [c.shadow, c.sunShadow]) {
          s.geometry.dispose();
          s.material.dispose();
        }
      }),
    [cars],
  );

  const glow = useMemo(() => ({ red: 0, blue: 0 }), []);
  const toCamera = useMemo(() => new Vector3(), []);
  useFrame((state) => {
    cars.forEach((c, i) => {
      // Out of step with each other, like separate cars.
      sirenGlow(state.clock.elapsedTime + i * SIRENS.period * 0.37, reduceFlashing ? 'steady' : 'flash', glow);
      const facing = c.forward.dot(toCamera.copy(flatten(state.camera.position)).sub(c.lod.position).normalize());
      for (const m of c.models) {
        updateSirens(m, glow);
        setLampFlash(m, lampFlash(state.clock.elapsedTime + i * SIRENS.period * 0.37, !reduceFlashing), false);
        updateHalos(m, false, -facing, facing);
      }
    });
  });

  return (
    <>
      {cars.map((c) => (
        <group key={c.lod.name}>
          <primitive object={c.lod} />
          <primitive object={c.shadow} />
          <primitive object={c.sunShadow} />
        </group>
      ))}
    </>
  );
}
