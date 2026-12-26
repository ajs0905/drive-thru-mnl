/**
 * The soft shadows drawn on the road under and beside cars: the dark contact patch that
 * plants a car on the asphalt, and the shadow its body throws away from the sun. Neither is
 * in the sun's shadow map: that map is only drawn again every few frames while the camera
 * moves (Sun.tsx), so a moving car would leave its shadow behind. Drawn here they follow
 * every frame, and show on Low too.
 *
 * Each is one square of 18 triangles laid on the ground, scaled to the car's footprint (`instanceMatrix` or
 * the mesh's own scale, in meters). The vertex shader grows it by the soft edge and the
 * fragment shader works out how far a pixel is from the footprint's rounded outline, so the
 * edge is equally soft all round whatever the car's size, with no texture.
 */
import { BufferAttribute, BufferGeometry, ShaderMaterial } from 'three';
import { HILL_GLSL, HILL_UNIFORMS } from './hillShader';
import { LOOK_FRAGMENT, LOOK_UNIFORM, LOOK_VERTEX } from './look';

/** Under the car: nearly black out to the wheels (and over the foot of the tires, so no light on the road catches them), gone a forearm past it (inner and reach: m from the outline). */
export const CONTACT = { inner: 0.1, reach: 0.4, corner: 0.5 };
/**
 * Thrown by the sun: the footprint slid along the ground as far as the car's height throws
 * it, narrower and shorter from where the body ends and the cabin starts (`cabin`: from which
 * share of the throw, and the cabin's share of the width and length). Crisp at the wheels,
 * softer toward the roof's end (`edge`, m). The color is the blue of the buildings' shade.
 * A sun lower than `lowest` (its height, as a share of 1) throws no farther: a longer one
 * stops looking like a car's.
 */
export const SUN_SHADOW = { height: 1.1, lowest: 0.3, cabin: { from: 0.55, size: [0.8, 0.55] }, edge: [0.12, 0.5], corner: 0.45, color: [0.02, 0.04, 0.13] };

/**
 * How far over the road under the wheels the two are drawn (m): just enough to clear the
 * highest asphalt and zebras drawn over the flat ground the wheels stand on (cityGeometry.ts).
 */
export const SHADOW_LIFT = { contact: 0.05, sun: 0.04 };

/** The contact shadow is drawn after every light on the road (renderOrder 2): it stays dark under a car whatever shines round it. */
export const OVER_LIGHTS = 3;

/** A 1 x 1 m square on the ground, facing up, cut in 3 x 3 so it bends with a slope instead of sinking into it. */
const CUTS = 3;
export function shadowQuad(): BufferGeometry {
  const g = new BufferGeometry();
  const [at, index]: number[][] = [[], []];
  for (let i = 0; i <= CUTS; i++) for (let j = 0; j <= CUTS; j++) at.push(i / CUTS - 0.5, 0, j / CUTS - 0.5);
  for (let i = 0; i < CUTS; i++) for (let j = 0; j < CUTS; j++) {
    const a = i * (CUTS + 1) + j;
    const b = a + CUTS + 1;
    index.push(a, a + 1, b + 1, a, b + 1, b);
  }
  g.setAttribute('position', new BufferAttribute(new Float32Array(at), 3));
  g.setIndex(index);
  return g;
}

const n = (v: number) => v.toFixed(3);

/** A flat shadow material: `vertex` sets vAt (m from the car's middle, in its frame), vHalf and the world point, `fragment` the darkness `a`. */
function groundShadow(varyings: string, vertex: string, fragment: string, color: string): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { look: LOOK_UNIFORM, ...HILL_UNIFORMS },
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
${LOOK_VERTEX}
${HILL_GLSL}
varying vec2 vAt;
varying vec2 vHalf;
varying float vFar;
${varyings}
void main() {
  mat4 place = modelMatrix;
  #ifdef USE_INSTANCING
    place = modelMatrix * instanceMatrix;
  #endif
  vec2 size = vec2(length(place[0].xyz), length(place[2].xyz));
  vHalf = size * 0.5;
  ${vertex}
  vec3 world = place[3].xyz + place[0].xyz * (vAt.x / size.x) + place[2].xyz * (vAt.y / size.y);
  world.y += hillAt(world.xz);
  vec4 mv = viewMatrix * vec4(world, 1.0);
  vFar = length(mv.xyz);
  gl_Position = projectionMatrix * mv;
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `${LOOK_FRAGMENT}
#include <logdepthbuf_pars_fragment>
varying vec2 vAt;
varying vec2 vHalf;
varying float vFar;
${varyings}
// Distance from a rounded box's outline: negative inside it.
float outline(vec2 p, vec2 half_, float corner) {
  vec2 q = abs(p) - half_ + corner;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - corner;
}
void main() {
  #include <logdepthbuf_fragment>
  ${fragment}
  // Fades into the haze with the car above it.
  gl_FragColor = vec4(${color}, a * (1.0 - lookHaze(vFar)));
}`,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    // Drawn just over the road surface without fighting it.
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

export const contactMaterial = () =>
  groundShadow(
    '',
    `vAt = position.xz * (size + 2.0 * ${n(CONTACT.reach)});`,
    `float a = lookContact * (1.0 - smoothstep(${n(-CONTACT.inner)}, ${n(CONTACT.reach)}, outline(vAt, vHalf, ${n(CONTACT.corner)})));`,
    'vec3(0.0)',
  );

/** The scale's `y` is how much of the sun reaches the car (carSurroundings.ts): in a building's shade it throws none. */
export const sunShadowMaterial = () => {
  const { height, lowest, cabin, edge, corner, color } = SUN_SHADOW;
  return groundShadow(
    'varying vec2 vThrow;\nvarying float vSun;',
    `vSun = length(place[1].xyz);
  vec2 away = -lookLightDir.xz / max(${n(lowest)}, lookLightDir.y) * ${n(height)};
  vThrow = vec2(dot(away, place[0].xz) / size.x, dot(away, place[2].xz) / size.y);
  vAt = mix(min(vec2(0.0), vThrow) - vHalf - ${n(edge[1])}, max(vec2(0.0), vThrow) + vHalf + ${n(edge[1])}, position.xz + 0.5);`,
    `float d = 100.0;
  for (int i = 0; i < 7; i++) {
    float up = float(i) / 6.0;
    vec2 part = vHalf * mix(vec2(1.0), vec2(${cabin.size.map(n).join(', ')}), smoothstep(${n(cabin.from - 0.1)}, ${n(cabin.from + 0.15)}, up));
    d = min(d, outline(vAt - vThrow * up, part, ${n(corner)}));
  }
  float up = clamp(dot(vAt, vThrow) / max(dot(vThrow, vThrow), 1e-3), 0.0, 1.0);
  float soft = mix(${n(edge[0])}, ${n(edge[1])}, up);
  float a = lookSunPatch * vSun * (1.0 - smoothstep(-soft, soft, d));`,
    `vec3(${color.map(n).join(', ')})`,
  );
};
