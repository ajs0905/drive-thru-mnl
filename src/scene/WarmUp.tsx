/**
 * Under the loading screen: every shader the drive will need, made before it's needed. A
 * shader made at the moment something is first drawn stops the game for a good part of a
 * second on a phone: the first time a car backs up, the first cop with its lights on, the
 * first smoke. `compile` goes over the whole scene, hidden things too; the cops aren't in it
 * yet, so one is made here for it (never drawn), and kept: a shader goes when the last thing
 * using it does, and would be made again for the next cop.
 */
import { useLoader, useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { COPS } from '../car/cops';
import { prepareCarModel } from './carModel';
import { CopSmoke } from './copSmoke';

/** When it goes over them (ms after the drive is set up). */
const WAITS = [0, 1500];

export function WarmUp() {
  const { gl, scene, camera } = useThree();
  const gltf = useLoader(GLTFLoader, `${import.meta.env.BASE_URL}${COPS['patrol-sedan'].model}`);
  useEffect(() => {
    const cop = prepareCarModel(gltf.scene);
    const smoke = new CopSmoke();
    cop.root.add(smoke.group);
    // After the rest of the drive is in the scene, and again once its slower models are.
    const waits = WAITS.map((ms) =>
      setTimeout(() => {
        gl.compile(scene, camera);
        gl.compile(cop.root, camera, scene);
      }, ms),
    );
    return () => {
      waits.forEach(clearTimeout);
      cop.dispose();
      smoke.dispose();
    };
  }, [gl, scene, camera, gltf]);
  return null;
}
