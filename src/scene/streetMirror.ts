/**
 * The street in the wet road: the frame before this one, kept as a texture, and where its
 * camera stood. The road looks up what stands along each reflected line of sight in it
 * (groundMaterial.ts), so lit windows, shops and the sky show upside down in the puddles and
 * smeared on the damp asphalt, with nothing drawn twice. Its smaller copies are the blur.
 */
import { DataTexture, FramebufferTexture, LinearFilter, LinearMipmapLinearFilter, Matrix4, Vector2, type Camera, type Texture, type WebGLRenderer } from 'three';

const blank = new DataTexture(new Uint8Array(4), 1, 1);
blank.needsUpdate = true;

/** Uniforms shared by everything flat: the frame, its camera, and how much to go by it (0: there's none). */
export const MIRROR = { street: { value: blank as Texture }, streetView: { value: new Matrix4() }, streetOn: { value: 0 } };

const size = new Vector2();
let made: FramebufferTexture | null = null;

/** Keeps the frame just drawn (call right after it, before the browser takes it). `inRoad`: the road mirrors it too, not only the drops on the screen. */
export function keepStreet(gl: WebGLRenderer, camera: Camera, inRoad: boolean) {
  gl.getDrawingBufferSize(size);
  if (!made || made.image.width !== size.x || made.image.height !== size.y || made.generateMipmaps !== inRoad) {
    made?.dispose();
    made = new FramebufferTexture(size.x, size.y);
    made.magFilter = LinearFilter;
    made.minFilter = inRoad ? LinearMipmapLinearFilter : LinearFilter;
    made.generateMipmaps = inRoad;
    MIRROR.street.value = made;
  }
  gl.copyFramebufferToTexture(made);
  MIRROR.streetView.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  MIRROR.streetOn.value = inRoad ? 1 : 0;
  if (!inRoad) return;
  // Its smaller copies: three.js leaves those to us for a copied frame.
  const ctx = gl.getContext();
  const kept = (gl.properties.get(made) as { __webglTexture?: WebGLTexture }).__webglTexture;
  gl.state.activeTexture(ctx.TEXTURE0);
  gl.state.bindTexture(ctx.TEXTURE_2D, kept as WebGLTexture);
  ctx.generateMipmap(ctx.TEXTURE_2D);
  gl.state.unbindTexture();
}

export function dropStreet() {
  MIRROR.streetOn.value = 0;
}

/** GLSL: the street seen from `p` (m, world) along `r`: its light, and how much of it is in the kept frame. */
export const STREET = /* glsl */ `
uniform sampler2D street;
uniform mat4 streetView;
uniform float streetOn;
vec4 lookStreet(vec3 p, vec3 r, float blur) {
  // What it meets is taken to stand this far off: right for the far side of a street, close enough for the rest.
  vec4 clip = streetView * vec4(p + r * 42.0, 1.0);
  if (streetOn < 0.5 || clip.w <= 0.0) return vec4(0.0);
  vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
  float there = smoothstep(0.0, 0.08, uv.x) * smoothstep(1.0, 0.92, uv.x) * smoothstep(1.0, 0.85, uv.y) * step(0.0, uv.y);
  if (there <= 0.0) return vec4(0.0);
  // Never finer than the picture can be read here: ripples pull it apart into dots otherwise.
  vec2 px = vec2(textureSize(street, 0));
  float apart = max(length(dFdx(uv) * px), length(dFdy(uv) * px));
  vec3 c = textureLod(street, uv, clamp(log2(max(apart, 1.0)) + 0.6, blur, 6.0)).rgb;
  return vec4(lookLight(min(c, vec3(0.9))), there);
}
`;
