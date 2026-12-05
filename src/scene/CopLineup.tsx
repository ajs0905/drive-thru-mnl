/**
 * For testing the cop cars (`?cops`): the five of them parked in a row behind where the
 * drive starts, light bars on. Each is a level of detail switch between its full model and
 * its lighter `-far` one (COP_LOD), so driving away shows the swap. They're only drawn
 * (no physics), so the car drives through them.
 */
import { useFrame, useLoader } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { LOD } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { COP_IDS, COP_LOD, COPS, lineupSpots } from '../car/cops';
import { sirenGlow, SIRENS } from '../car/sirens';
import { prepareCarModel, updateSirens } from './carModel';

const URLS = COP_IDS.flatMap((id) => [COPS[id].model, COPS[id].farModel!]).map((path) => `${import.meta.env.BASE_URL}${path}`);

export function CopLineup({ spawn, groundY, reduceFlashing = false }: { spawn: { position: [number, number, number]; yaw: number }; groundY: number; reduceFlashing?: boolean }) {
  const gltfs = useLoader(GLTFLoader, URLS);
  const cars = useMemo(() => {
    const spots = lineupSpots(spawn.position[0], spawn.position[2], spawn.yaw, COP_IDS.length);
    return COP_IDS.map((id, i) => {
      const near = prepareCarModel(gltfs[i * 2].scene, { reverseLamps: false });
      const far = prepareCarModel(gltfs[i * 2 + 1].scene, { reverseLamps: false });
      const lod = new LOD();
      lod.name = `cop-${id}`;
      lod.addLevel(near.root, 0);
      lod.addLevel(far.root, COP_LOD.far);
      const [x, z, yaw] = spots[i];
      lod.position.set(x, groundY, z);
      lod.rotation.set(0, yaw, 0);
      return { lod, models: [near, far] };
    });
  }, [gltfs, spawn, groundY]);
  useEffect(() => () => cars.forEach((c) => c.models.forEach((m) => m.dispose())), [cars]);

  const glow = useMemo(() => ({ red: 0, blue: 0 }), []);
  useFrame((state) => {
    cars.forEach((c, i) => {
      // Out of step with each other, like separate cars.
      sirenGlow(state.clock.elapsedTime + i * SIRENS.period * 0.37, reduceFlashing ? 'steady' : 'flash', glow);
      c.models.forEach((m) => updateSirens(m, glow));
    });
  });

  return (
    <>
      {cars.map((c) => (
        <primitive key={c.lod.name} object={c.lod} />
      ))}
    </>
  );
}
