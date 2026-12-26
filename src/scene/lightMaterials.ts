/**
 * Light drawn as flat soft shapes, added on top of the scene: pools under the street
 * lights, headlight beams on the road, tail lamps' red, a light bar's wash. No real light
 * sources, which would cost every lit pixel of the city. Each material is for an instanced
 * mesh of unit quads (`lightQuad`): the instance's matrix places and sizes it, its color (if
 * it has any) is the light's. Their strength follows the look's street lights, so by day
 * there's nothing to see, and whoever draws them hides them (`lampsOn`).
 *
 * They lie `ROAD_LIGHT_Y` over the ground: over the highest asphalt (cityGeometry.ts ROAD_Y).
 */
import { AddEquation, BufferAttribute, BufferGeometry, CustomBlending, OneFactor, OneMinusSrcColorFactor, ShaderMaterial, type Side } from 'three';
import { GROUND_NOISE, groundNoise, PUDDLES } from './groundNoise';
import { BEAM_SIDE } from './carSurroundings';
import { HILL_GLSL, HILL_UNIFORMS } from './hillShader';
import { LOOK, LOOK_UNIFORM, LOOK_VERTEX } from './look';

/** How high the street lights' pools lie (m, over the highest crossing), and how far over the road under its wheels a car's lights do. */
export const ROAD_LIGHT_Y = 0.26;
export const CAR_LIGHT_LIFT = 0.045;

/** Whether the street lights and headlights show at all right now. */
export const lampsOn = () => LOOK.now.lamps > 0.02;

/** A 2 x 2 square on the ground round its middle, facing up; `n` pieces each way, so a wide light follows the ground's bend. */
export function lightQuad(n = 1): BufferGeometry {
  const g = new BufferGeometry();
  const [p, t]: number[][] = [[], []];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    p.push((i / n) * 2 - 1, 0, (j / n) * 2 - 1);
    const k = j * (n + 1) + i;
    if (i < n && j < n) t.push(k, k + n + 1, k + n + 2, k, k + n + 2, k + 1);
  }
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setIndex(t);
  return g;
}

/**
 * The fan a pair of headlights lights: on the same -1 to 1 square, its +z ahead, but only as wide as
 * the light gets (`FAN`: how far along, and half how wide). A whole square would work out as many
 * pixels again beside the car, right by the camera, for light that isn't there.
 */
const FAN = [
  [-1, 0.26],
  [-0.625, 0.54],
  [-0.25, 0.82],
  [0.167, 0.88],
  [0.583, 0.94],
  [1, 1],
];
export function beamFan(): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(FAN.flatMap(([z, x]) => [-x, 0, z, x, 0, z])), 3));
  g.setIndex(FAN.slice(1).flatMap((_, i) => [0, 2, 3, 0, 3, 1].map((k) => k + i * 2)));
  return g;
}

const FLAT = `
  vec4 world = place * vec4(position, 1.0);
  world.y += hillAt(world.xz);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;`;

/** `vertex` sets vWorld and gl_Position (from `place`), `fragment` the light `c` (from vAt, -1 to 1 across the quad, and vTint). */
function light(vertex: string, fragment: string, side: Side = 0, varyings = ''): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { look: LOOK_UNIFORM, ...HILL_UNIFORMS, groundNoise: { value: groundNoise() } },
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
${LOOK_VERTEX}
${HILL_GLSL}
varying vec2 vAt;
varying vec3 vTint;
varying vec3 vWorld;
varying float vFar;
${varyings}
void main() {
  vAt = position.xz;
  #ifdef USE_INSTANCING_COLOR
    vTint = instanceColor;
  #else
    vTint = vec3(1.0);
  #endif
  mat4 place = modelMatrix * instanceMatrix;${vertex}
  vFar = length(vWorld - cameraPosition);
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
${LOOK_VERTEX}
uniform sampler2D groundNoise;
varying vec2 vAt;
varying vec3 vTint;
varying vec3 vWorld;
varying float vFar;
${varyings}
// The road's grain under the light: anything broader would read as damp.
${PUDDLES}
float dryGrain() { return 1.0 + (texture2D(groundNoise, vWorld.xz / ${GROUND_NOISE.grain.toFixed(1)}).g - 0.5) * 0.3; }
// Damp, a light sparkles in the grain; it slips off standing water, which mirrors instead.
float grain() {
  float wet = lookWetAt(vFar);
  if (wet <= 0.0) return dryGrain();
  float sparkle = pow(texture2D(groundNoise, vWorld.xz / ${GROUND_NOISE.grain.toFixed(1)}).g, 5.0) * (1.0 - smoothstep(5.0, 16.0, vFar)) * wet;
  return dryGrain() * mix(1.0, mix(0.66, 0.34, lookPuddle(vWorld.xz, vFar)), wet) + sparkle * 0.3;
}
void main() {
  #include <logdepthbuf_fragment>
  float far = vFar;
  ${fragment}
  gl_FragColor = vec4(min(c, 0.92) * (far > 25.0 ? 1.0 - 0.8 * lookHaze(far) : 1.0), 1.0);
}`,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    // Added on top, less the brighter it already is there: lights that overlap (headlights under a street light) never burn out to white.
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcColorFactor,
    side,
    // Over the road it lies on, without fighting it.
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -8,
  });
}

const WARM = 'vec3(1.0, 0.76, 0.46)';

/** A street light's pool: wide and even under the lamp, then falling away. */
export const poolMaterial = () =>
  light(
    FLAT,
    `float d = length(vAt);
  if (d > 1.0) discard;
  float a = 1.0 / (1.0 + d * d * 3.6);
  vec3 c = ${WARM} * 1.1 * pow(lookLamps, 1.5) * a * a * (1.0 - smoothstep(0.5, 1.0, d)) * grain();`,
  );

/** A street light's glow, round its lens and facing the camera: mostly below it, since it shines down. From far off it's a point of light, where the lens is too small to see. */
export const glowMaterial = () =>
  light(
    `
  vWorld = place[3].xyz;
  vWorld.y += hillAt(vWorld.xz);
  vec4 mv = viewMatrix * vec4(vWorld, 1.0);
  mv.xy += position.xz * vec2(1.0, 0.8) * max(length(place[0].xyz), -mv.z * 0.0035);
  gl_Position = projectionMatrix * mv;`,
    `float d = length(vAt);
  if (d > 1.0) discard;
  float a = pow(1.0 - d, 2.6) * mix(1.0, 0.3, smoothstep(0.0, 0.3, vAt.y)) * (1.0 - 0.4 * smoothstep(60.0, 200.0, far));
  a += 1.3 * (1.0 - smoothstep(0.05, 0.16, d)) * smoothstep(45.0, 110.0, far);
  vec3 c = ${WARM} * 0.8 * lookLamps * a;`,
    2,
  );

/** The lit air under a street light: a soft cone from the lens down to the road, turned to face the camera. Faded out down the street, where a row of them would pile up into a pillar of light. */
export const coneMaterial = () =>
  light(
    `
  vec3 lamp = place[3].xyz;
  float down = position.z * 0.5 + 0.5;
  vec2 away = normalize(lamp.xz - cameraPosition.xz);
  float wide = mix(0.071, 1.0, down);
  vWorld = lamp - vec3(0.0, down * (lamp.y - 0.3), 0.0);
  vWorld.xz += vec2(-away.y, away.x) * position.x * wide * length(place[0].xyz);
  vWorld.y += hillAt(lamp.xz);
  // Across in shares of the cone's foot: its straight sides stay straight over both triangles.
  vAt = vec2(position.x * wide, down);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  if (distance(lamp, cameraPosition) > 160.0) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);`,
    `float across = vAt.x / mix(0.071, 1.0, vAt.y);
  float a = pow(max(0.0, 1.0 - across * across), 1.6) * pow(max(0.0, 1.0 - vAt.y), 1.3) * smoothstep(0.0, 0.03, vAt.y);
  vec3 c = ${WARM} * 0.3 * pow(lookLamps, 1.5) * a * (1.0 + 0.9 * lookRain) * smoothstep(3.0, 10.0, far) * (1.0 - smoothstep(45.0, 160.0, far));`,
    2,
  );

/**
 * Headlights on the road: two lamps whose light fans out over the lane and the ones beside it,
 * softer the farther it gets, with no edge to see. Drawn on `beamFan`, +z ahead, starting at
 * the bumper. A wall stops them: the matrix's y column (a flat quad has no use for it) holds one over
 * the distance to the wall on the left, in front and on the right (carSurroundings.ts `walls`).
 */
export const beamMaterial = () =>
  light(
    `
  vWalls = instanceMatrix[1].xyz;
  vSize = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[2].xyz) * 2.0);
  vLamp = pow(lookLamps, 1.2);
  vec4 world = place * vec4(position.x, 0.0, position.z, 1.0);
  world.y += hillAt(world.xz);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;`,
    `float z = (vAt.y * 0.5 + 0.5) * vSize.y;
  float x = vAt.x * vSize.x;
  float wide = 0.85 + 0.4 * z;
  float l = (x - 0.6) / wide, r = (x + 0.6) / wide;
  float a = exp(-l * l * 1.3) + exp(-r * r * 1.3);
  float ahead = 1.0 - z / vSize.y;
  a *= smoothstep(-0.3, 2.5, z) * (0.6 + 0.4 * smoothstep(0.0, 10.0, z)) * ahead * sqrt(max(ahead, 0.0)) * (1.0 - smoothstep(0.55, 1.0, abs(vAt.x) / min(0.26 + 0.747 * (vAt.y + 1.0), 0.82 + 0.144 * (vAt.y + 0.25))));
  // How far along the way to the wall this is, 1 at its foot.
  float side = clamp(x / max(z, 0.1) / ${BEAM_SIDE.toFixed(2)}, -1.0, 1.0);
  float wall = z * mix(vWalls.y, side > 0.0 ? vWalls.x : vWalls.z, abs(side));
  a *= 1.0 - smoothstep(0.9, 1.02, wall);
  if (a < 0.004) discard;
  vec3 c = vTint * vLamp * a * grain();`,
    0,
    'varying vec3 vWalls;\nvarying vec2 vSize;\nvarying float vLamp;',
  );

/** The tail lamps on the road right behind a car: one soft red wash from the bumper (the quad's +z) backward. */
export const tailMaterial = () =>
  light(
    FLAT,
    `float z = 0.5 - vAt.y * 0.5;
  float spread = mix(0.4, 0.7, z);
  float l = (vAt.x - 0.46) / spread, r = (vAt.x + 0.46) / spread;
  float a = (exp(-l * l * 2.6) + exp(-r * r * 2.6) + 0.35 * exp(-vAt.x * vAt.x * 3.0)) * (1.0 - smoothstep(0.62, 1.0, abs(vAt.x)));
  a *= smoothstep(0.0, 0.06, z) * pow(max(0.0, 1.0 - z), 2.3);
  // Wet, the lamps are mirrored: brighter, and in the puddles most of all.
  float wet = mix(1.0, 1.3 + 1.1 * lookPuddle(vWorld.xz, far), lookWetAt(far));
  vec3 c = vTint * 0.45 * pow(lookLamps, 1.4) * a * dryGrain() * wet;`,
  );

/** A light bar's flash over the road round the car. */
export const washMaterial = () =>
  light(
    FLAT,
    `float d = length(vAt);
  if (d > 1.0) discard;
  float a = 1.0 / (1.0 + d * d * 3.6);
  vec3 c = vTint * pow(lookLamps, 0.7) * a * a * (1.0 - smoothstep(0.5, 1.0, d)) * dryGrain() * mix(1.0, 0.75 + 0.9 * lookPuddle(vWorld.xz, far), lookWetAt(far));`,
  );

/**
 * A lamp mirrored in the wet road: a short soft streak on the ground, worked out per lamp from
 * where the camera would see it. A street light's lies near its post's foot (rough wet asphalt
 * smears a high light back toward it; at the true mirror point the lamps of both curbs lined up
 * in the middle of the road). A car's own lamps stay joined to the car. `ground`: how high the road is.
 */
export const streakMaterial = (ground: number) =>
  light(
    `
  vec3 lamp = place[3].xyz;
  float ground = ${ground.toFixed(3)};
  vec2 to = lamp.xz - cameraPosition.xz;
  float dist = max(length(to), 0.01);
  vec2 dir = to / dist;
  float high = max(lamp.y - ground, 0.05), eye = max(cameraPosition.y - hillAt(cameraPosition.xz) - ground, 0.3);
  float hit = dist * eye / (eye + high);
  hit = mix(hit, dist * 0.86, smoothstep(2.2, 5.0, high));
  float low = 1.0 - smoothstep(1.3, 2.2, high);
  float from = mix(hit - min(hit * 0.34, 9.0), hit * 0.8, low), upto = mix(min(dist * 1.04, hit * 1.3), dist * 0.985, low);
  float along = position.z * 0.5 + 0.5;
  float wide = length(place[0].xyz) * (0.55 + 0.01 * hit);
  vec2 p = cameraPosition.xz + dir * mix(from, upto, along) + vec2(-dir.y, dir.x) * position.x * wide;
  vWorld = vec3(p.x, ground + hillAt(p), p.y);
  vAt = vec2(position.x, mix(from, upto, along) - hit);
  vSpan = vec2(hit - from, mix(1.0, 1.9, low) * (upto - hit));
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
  if (dist > 95.0 || lookWet <= 0.0) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);`,
    `float a = exp(-vAt.x * vAt.x * 4.5);
  a *= pow(max(0.0, 1.0 - (vAt.y < 0.0 ? -vAt.y / max(vSpan.x, 0.1) : vAt.y / max(vSpan.y, 0.1))), 1.4);
  float puddle = lookPuddle(vWorld.xz, far);
  // Broken up by the grain; bright only where water stands.
  a *= mix(dryGrain(), 0.6 + 0.8 * texture2D(groundNoise, vWorld.xz / 6.3 + vec2(0.0, lookTime * 0.03)).r, puddle);
  a *= mix(0.3, 0.85, puddle);
  vec3 c = vTint * a * lookWetAt(far) * (1.0 - smoothstep(22.0, 85.0, far));`,
    2,
    'varying vec2 vSpan;',
  );
