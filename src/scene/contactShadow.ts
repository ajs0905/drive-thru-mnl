/**
 * The soft shadows drawn on the road under and beside cars: the dark contact patch that
 * plants a car on the asphalt, and the lighter patch its body throws away from the sun
 * (car/sunShadow.ts). Neither is in the sun's shadow map (see carModel.ts), so they follow
 * every frame and show on Low too.
 *
 * Each is one flat square of 2 triangles, scaled to the car's footprint (`instanceMatrix` or
 * the mesh's own scale, in meters). The vertex shader grows it by the soft edge and the
 * fragment shader works out how far a pixel is from the footprint's rounded outline, so the
 * edge is equally soft all round whatever the car's size, with no texture and no ring of
 * triangles: cheaper to draw than the 60-triangle blob it replaced, and smoother.
 */
import { BufferAttribute, BufferGeometry, ShaderMaterial } from 'three';

export interface SoftShadow {
  /** How dark it is in the middle (0 to 1). */
  darkness: number;
  /** Where it starts to fade, inside the footprint's outline (m), and how far past the outline it reaches (m). */
  inner: number;
  reach: number;
  /** The outline's corner radius (m). */
  corner: number;
}

/** Under the car: nearly black between the wheels, still dark at the body's edge, gone a hand past it. */
export const CONTACT: SoftShadow = { darkness: 0.82, inner: 0.35, reach: 0.42, corner: 0.5 };
/** Thrown by the sun: light and softer. */
export const SUN_PATCH: SoftShadow = { darkness: 0.3, inner: 0.45, reach: 0.3, corner: 0.6 };

/**
 * How far over the road under the wheels the two are drawn (m). The physics ground is level
 * with the side streets, and the avenues and zebras are drawn up to 8 cm higher (cityGeometry.ts
 * ROAD_Y, CROSSING_Y): at 4 cm the shadows were there but under the avenues' asphalt.
 */
export const SHADOW_LIFT = { contact: 0.09, sun: 0.085 };

/** A 1 x 1 m square on the ground, facing up. */
export function shadowQuad(): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, -0.5]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

const n = (v: number) => v.toFixed(3);

export function softShadowMaterial(s: SoftShadow): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
varying vec2 vAt;
varying vec2 vHalf;
void main() {
  mat4 place = modelMatrix;
  #ifdef USE_INSTANCING
    place = modelMatrix * instanceMatrix;
  #endif
  vec2 size = vec2(length(place[0].xyz), length(place[2].xyz));
  vec2 grown = size + 2.0 * ${n(s.reach)};
  vAt = position.xz * grown;
  vHalf = size * 0.5;
  gl_Position = projectionMatrix * viewMatrix * place * vec4(position.x * grown.x / size.x, 0.0, position.z * grown.y / size.y, 1.0);
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `#include <logdepthbuf_pars_fragment>
varying vec2 vAt;
varying vec2 vHalf;
void main() {
  #include <logdepthbuf_fragment>
  // Distance from the footprint's rounded outline: negative inside it.
  vec2 q = abs(vAt) - vHalf + ${n(s.corner)};
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - ${n(s.corner)};
  gl_FragColor = vec4(0.0, 0.0, 0.0, ${n(s.darkness)} * (1.0 - smoothstep(${n(-s.inner)}, ${n(s.reach)}, d)));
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
