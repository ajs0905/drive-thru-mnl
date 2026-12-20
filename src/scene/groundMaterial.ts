/**
 * Everything lying flat in the city (roads, sidewalks, lots, decks): a little asphalt grain
 * up close, and the low sun glancing off it. Dry asphalt is matte: only the sun's side of
 * the road shines, and only a little, where nothing shades it.
 */
import type { MeshLambertMaterial, WebGLProgramParametersWithUniforms } from 'three';
import { GROUND_NOISE, groundNoise } from './groundNoise';

const GROUND = /* glsl */ `
#ifdef USE_FOG
{
  vec3 groundN = normalize(vNormal * mat3(viewMatrix));
  if (groundN.y > 0.6) {
    vec3 at = cameraPosition + vLookDir;
    float patches = texture2D(groundNoise, at.xz / ${GROUND_NOISE.patches.toFixed(1)}).r;
    float grain = texture2D(groundNoise, at.xz / ${GROUND_NOISE.grain.toFixed(1)}).g;
    outgoingLight *= 1.0 + (grain - 0.5) * 0.26 + (patches - 0.5) * 0.1;
    vec3 toward = normalize(vLookDir);
    float graze = 1.0 - clamp(-dot(toward, groundN), 0.0, 1.0);
    float sunlit = clamp(dot(reflectedLight.directDiffuse, vec3(1.0)) / max(dot(diffuseColor.rgb, vec3(1.0)), 1e-3) * 1.6, 0.0, 1.0);
    float sheen = graze * graze * graze;
    sheen *= sheen * lookSheen * sunlit;
    if (sheen > 0.004) outgoingLight += lookLight(lookSky(normalize(reflect(toward, groundN) + vec3(0.0, 0.03, 0.0)))) * sheen * mix(0.6, 0.24, grain);
  }
}
#endif
`;

/** Adds it to a Lambert shader (call from onBeforeCompile). */
export function addGround(shader: WebGLProgramParametersWithUniforms) {
  shader.uniforms.groundNoise = { value: groundNoise() };
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform sampler2D groundNoise;')
    .replace('#include <opaque_fragment>', `${GROUND}\n#include <opaque_fragment>`);
}

/** Makes a plain Lambert material the city's ground. */
export function groundMaterial<M extends MeshLambertMaterial>(material: M): M {
  material.onBeforeCompile = addGround;
  material.customProgramCacheKey = () => 'city-ground';
  return material;
}
