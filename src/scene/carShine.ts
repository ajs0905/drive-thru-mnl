/**
 * Car paint, glass and rims that catch the street, on top of the city's flat Lambert look.
 *
 * Each car vertex has a `shine` value (baked by the car converters): 0 matte (tires, trim),
 * 1 glossy paint, 2 glass, 3 metal. Shiny parts reflect a made-up street, worked out from the
 * reflected view direction: the look's sky (look.ts), a rough skyline of gray blocks standing
 * in it (with some windows lit at night), and the dark road below. No environment map,
 * no texture and no extra pass: a few math operations per car pixel, the same on every tier.
 *
 * - Paint: the color holds up in the shade (the sky lights it from all sides, where plain
 *   Lambert let dark paints go black), under a clear coat that mirrors the street a little
 *   face on and a lot at a glance (Fresnel), with a small sharp sun glint where the sun reaches.
 * - Glass is mostly reflection: dark windows that show the sky on top and the street below.
 * - Metal (rims) reflects a lot in its own color (black rims stay black), with a softer glint.
 *
 * Under a parking deck (Kamote Mode) a car is lit by the parking's lights, not the sun:
 * `setCarIndoor` takes it `CAR_INDOOR.dim` darker, with a garage ceiling's reflection in
 * place of the street's and no sun glint (0 out in the daylight, 1 all the way inside).
 */
import { Color, type Material, type WebGLProgramParametersWithUniforms } from 'three';
import { studioLook } from './look';

export const CAR_SHINE = {
  /** The reflected street: the skyline's blocks, and the road. */
  skyline: '#7d8894',
  ground: '#3c3d42',
  /** Skyline: blocks round the horizon, and their least and most height (as the sine of the angle up). */
  blocks: 56,
  height: [0.04, 0.3],
  /** Paint: how much of the sky's light it takes in the shade; the clear coat's mirror face on and at a glance; the sun glint (strength, sharpness). */
  paint: { fill: 0.45, base: 0.075, grazing: 0.6, glint: 0.4, sharpness: 150 },
  glass: { base: 0.32, grazing: 0.6, glint: 2.6, sharpness: 280 },
  metal: { base: 0.42, grazing: 0.33, glint: 0.7, sharpness: 36 },
};

/** A car under a parking deck: how much of its daylight look stays, and what its shiny parts reflect (the ceiling and its lights). */
export const CAR_INDOOR = { dim: 0.5, reflect: '#8d96a3' };

const vec3 = (hex: string) => {
  const c = new Color(hex);
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`;
};
const num = (n: number) => n.toFixed(4);

/** GLSL for the shine, added to the end of a Lambert material's lighting. */
function shineChunk(): string {
  const { paint: p, glass: g, metal: m, height, blocks } = CAR_SHINE;
  const pick = (k: 'base' | 'grazing' | 'glint' | 'sharpness') =>
    `(vShine < 1.5 ? ${num(p[k])} : vShine < 2.5 ? ${num(g[k])} : ${num(m[k])})`;
  return `
  if (vShine > 0.5) {
    vec3 shineV = transformDirectionByInverseViewMatrix(normalize(vViewPosition), viewMatrix);
    vec3 shineN = transformDirectionByInverseViewMatrix(normalize(normal), viewMatrix);
    vec3 shineR = normalize(reflect(-shineV, shineN));
    vec3 mirrored = lookLight(lookSky(normalize(shineR + vec3(0.0, 0.02, 0.0))));
    // The skyline: blocks of different heights round the horizon.
    float around = atan(shineR.z, shineR.x) * ${num(blocks / (2 * Math.PI))};
    float block = ${num(height[0])} + ${num(height[1] - height[0])} * fract(sin(floor(around) * 12.9898) * 43758.5453);
    mirrored = mix(mix(mirrored, ${vec3(CAR_SHINE.skyline)} * (1.0 - 0.86 * lookNight) + vec3(1.0, 0.62, 0.3) * lookWindowLight * lookWindows * 0.35 * lookNight, 0.7), mirrored, smoothstep(block - 0.02, block + 0.02, shineR.y));
    mirrored = mix(${vec3(CAR_SHINE.ground)} * (1.0 - 0.63 * lookNight), mirrored, smoothstep(-0.1, 0.0, shineR.y));
    // At night the lit city all round is brighter than the sky: a little of it in the glass and the clear coat, so a car keeps its outline.
    mirrored += lookNight * mix(vec3(0.085, 0.07, 0.085), vec3(0.04, 0.05, 0.085), smoothstep(0.0, 0.7, shineR.y)) * (vShine > 1.5 && vShine < 2.5 ? 1.5 : 1.1);
    mirrored = mix(mirrored, ${vec3(CAR_INDOOR.reflect)} * (shineR.y > 0.0 ? 1.0 : 0.45), carIndoor);
    float outdoor = 1.0 - carIndoor;
    if (vShine < 1.5) outgoingLight += diffuseColor.rgb * lookFill * ${num(p.fill)} * (0.55 + 0.45 * shineN.y) * outdoor;
    else if (vShine < 2.5) outgoingLight *= 0.6;
    // Metal mirrors in its own color: silver rims the street, black ones hardly any of it.
    if (vShine > 2.5) mirrored *= min(vec3(1.0), diffuseColor.rgb * 2.2 + 0.05);
    float glance = 1.0 - clamp(dot(shineN, shineV), 0.0, 1.0);
    glance *= glance;
    outgoingLight = mix(outgoingLight, mirrored, clamp(${pick('base')} + ${pick('grazing')} * glance * glance, 0.0, 1.0));
    // The sun's glint, only where the sun reaches (its light on this pixel, over what the pixel's color would send back).
    float sunlit = clamp(dot(reflectedLight.directDiffuse, vec3(1.0)) / max(dot(diffuseColor.rgb, vec3(1.0)), 1e-3) * 2.0, 0.0, 1.0);
    float glint = pow(max(dot(shineR, lookLightDir), 0.0), ${pick('sharpness')});
    outgoingLight += (vShine < 1.5 ? mix(lookLightColor, diffuseColor.rgb * 2.0, 0.5) : lookLightColor) * (1.0 - 0.85 * lookNight) * glint * ${pick('glint')} * sunlit * outdoor;
  }
  // In a parking deck: at night its lamps are all the light there is.
  outgoingLight = mix(outgoingLight, diffuseColor.rgb * 0.4 + outgoingLight * 0.5, carIndoor * lookNight);
  outgoingLight *= mix(1.0, ${num(CAR_INDOOR.dim)}, carIndoor);
`;
}

/** Adds the shine to a Lambert shader (call from onBeforeCompile). */
export function addCarShine(shader: WebGLProgramParametersWithUniforms) {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float shine;\nvarying float vShine;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvShine = shine;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying float vShine;\nuniform float carIndoor;')
    .replace('#include <opaque_fragment>', `${shineChunk()}\n#include <opaque_fragment>`);
}

/** Makes a car material shiny (its geometry needs a `shine` attribute). `studio`: shown on its own, in the same bright light at any time of day. */
export function withCarShine<M extends Material>(material: M, key: string, extra?: (shader: WebGLProgramParametersWithUniforms) => void, studio = false): M {
  const indoor = indoorOf(material);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.carIndoor = indoor;
    if (studio) studioLook(shader);
    extra?.(shader);
    addCarShine(shader);
  };
  material.customProgramCacheKey = () => `car-shine-${key}`;
  return material;
}

/** A car material's indoor setting (made with the material, 0 to start). */
function indoorOf(material: Material): { value: number } {
  const data = material.userData as { carIndoor?: { value: number } };
  data.carIndoor ??= { value: 0 };
  return data.carIndoor;
}

/** How far under a parking deck a car is (0: out in the daylight, 1: inside), for a material made with `withCarShine`. */
export function setCarIndoor(material: Material, t: number) {
  indoorOf(material).value = Math.max(0, Math.min(1, t));
}
