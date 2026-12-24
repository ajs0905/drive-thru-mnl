/**
 * The sun by day and the moon by night: a directional light from the look's light (look.ts)
 * plus sky and ground fill light, all following the time of day.
 * With shadows on, the shadow map covers a square around where the camera is looking
 * (the controls' target), sized by how far away the camera is, so close-ups get
 * sharp shadows and overviews still get some. The square moves in whole shadow-map
 * texels, which keeps shadow edges from crawling as the camera pans. The city doesn't
 * move, so the shadow map is only re-rendered when that square moves or resizes, and
 * while the camera keeps moving at most every `shadowEvery` frames (the light stays
 * put in between, so shadows don't slide). The same goes for the sun moving across the sky.
 * The moon throws no shadows, so at night the shadow map isn't rendered at all.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { DirectionalLight, HemisphereLight, SRGBColorSpace, Vector3, type Camera } from 'three';
import { LIGHT_DIR, LOOK } from './look';
import { WEATHER } from './weather';
import { normalBiasFor, shadowHalfSize, snapToTexel } from './shadowFrame';

const SUN_DISTANCE = 2500;
/** Lightning: how much it adds to the light from all round, by day and at night. No light of its own: shadows drawn again for a flash would stutter. */
const FLASH = [1, 4.5];
/** How far the light turns (the cosine of about 0.05 degrees) before its shadows are drawn again. */
const TURNED = 0.9999996;

function useSun(shadowMap: number, shadowEvery: number) {
  const sun = useMemo(() => {
    const fill = new HemisphereLight();
    const light = new DirectionalLight();
    light.castShadow = shadowMap > 0;
    if (shadowMap > 0) {
      light.shadow.mapSize.set(shadowMap, shadowMap);
      light.shadow.camera.near = 1;
      light.shadow.camera.far = SUN_DISTANCE * 2;
      light.shadow.bias = -0.1 / (SUN_DISTANCE * 2); // 10 cm along the light
      light.shadow.normalBias = normalBiasFor(shadowHalfSize(0), shadowMap);
      light.shadow.autoUpdate = false;
      light.shadow.needsUpdate = true;
    }
    const focus = new Vector3();
    // What the shadow map was last rendered for, and when.
    const shown = { half: 0, x: NaN, z: NaN, frame: -Infinity, dir: new Vector3(), look: -1 };
    const clock = { frame: 0 };
    const place = (half: number) => {
      light.position.copy(focus).addScaledVector(LIGHT_DIR, SUN_DISTANCE);
      light.target.position.copy(focus);
      light.target.updateMatrixWorld();
      if (shadowMap > 0 && half !== shown.half) {
        const cam = light.shadow.camera;
        cam.left = -half;
        cam.right = half;
        cam.top = half;
        cam.bottom = -half;
        cam.updateProjectionMatrix();
        // Small enough that things stay on their shadows (shadowFrame.ts).
        light.shadow.normalBias = normalBiasFor(half, shadowMap);
      }
    };
    /** The colors and strengths of the hour, and a flash of lightning on top. */
    const follow = () => {
      fill.intensity = LOOK.now.fill * (1 + WEATHER.flash * (1 - WEATHER.inside) * (FLASH[0] + (FLASH[1] - FLASH[0]) * LOOK.now.night));
      if (shown.look === LOOK.version) return;
      const { light: l, fillSky, fillGround } = LOOK.now;
      light.color.setRGB(l.color[0], l.color[1], l.color[2], SRGBColorSpace);
      light.intensity = l.strength;
      light.shadow.intensity = l.shadows ? 1 : 0;
      fill.color.setRGB(fillSky[0], fillSky[1], fillSky[2], SRGBColorSpace);
      fill.groundColor.setRGB(fillGround[0], fillGround[1], fillGround[2], SRGBColorSpace);
      shown.look = LOOK.version;
    };
    /**
     * Per frame. Returns true while a shadow update is still waiting (the caller asks
     * for another frame, so the shadows catch up after the camera stops).
     */
    const update = (camera: Camera, target: Vector3 | undefined): boolean => {
      clock.frame++;
      follow();
      focus.copy(target ?? new Vector3());
      const half = shadowHalfSize(camera.position.distanceTo(focus));
      if (shadowMap === 0 || light.shadow.intensity === 0) {
        place(half); // no shadows: only the direction matters
        shown.half = half;
        shown.x = NaN; // drawn afresh when the sun is back
        return false;
      }
      focus.x = snapToTexel(focus.x, half, shadowMap);
      focus.z = snapToTexel(focus.z, half, shadowMap);
      const resized = Math.abs(half - shown.half) > half * 0.05;
      const moved = focus.x !== shown.x || focus.z !== shown.z;
      const turned = shown.dir.dot(LIGHT_DIR) < TURNED;
      if (!resized && !moved && !turned) return false;
      // Throttled while moving: the light stays where its shadow map was rendered until the next update.
      if (clock.frame - shown.frame < shadowEvery) return true;
      const newHalf = resized ? half : shown.half;
      place(newHalf);
      Object.assign(shown, { half: newHalf, x: focus.x, z: focus.z, frame: clock.frame });
      shown.dir.copy(LIGHT_DIR);
      light.shadow.needsUpdate = true;
      return false;
    };
    return { light, fill, update };
  }, [shadowMap, shadowEvery]);
  useEffect(() => () => sun.light.dispose(), [sun]);
  return sun;
}

export function Sun({ shadowMap, shadowEvery }: { shadowMap: number; shadowEvery: number }) {
  const sun = useSun(shadowMap, shadowEvery);
  const controls = useThree((s) => s.controls) as unknown as { target?: Vector3 } | null;
  useFrame(({ camera, invalidate }) => {
    if (sun.update(camera, controls?.target)) invalidate();
  });
  return (
    <>
      <primitive object={sun.light} />
      <primitive object={sun.light.target} />
      <primitive object={sun.fill} />
    </>
  );
}
