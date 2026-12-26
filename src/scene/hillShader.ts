/**
 * Lifts everything that's drawn onto the real ground (geometry/hills.ts), in the vertex shader: cars, props,
 * trees, lights and signs keep their flat places and heights over the street, and each of their points goes up by
 * the ground's height under it. The big still meshes (roads, ground, buildings, C5) are laid over the hills when
 * they're built instead, and say so with `laid`.
 *
 * On the CPU the world stays flat: what's worked out against the camera there takes `flatten`, or `inSight` for
 * a thing that's tested against the view.
 */
import { DataTexture, FloatType, Frustum, LOD, Matrix4, MeshDepthMaterial, RedFormat, ShaderChunk, ShaderLib, Sphere, Vector3, type Camera, type IUniform, type Material, type PerspectiveCamera } from 'three';
import { HILLS, hillAt, setHills } from '../geometry/hills';
import type { HillGrid } from '../map/types';

/** Picture dots per cell of the ground's grid: straight lines between them. */
const FINE = 3;
const picture = new DataTexture(new Float32Array(1), 1, 1, RedFormat, FloatType);
picture.needsUpdate = true;
// Every material shares this one picture: three.js copies the uniforms of its own materials, pictures too.
picture.clone = () => picture;
/** x, y: the picture's first dot (three.js space); z: dots per meter, 0 without hills. */
const box = new Float32Array([0, 0, 0]);
export const HILL_UNIFORMS: Record<string, IUniform> = { hillMap: { value: picture }, hillBox: { value: box } };

/**
 * For any vertex shader: how high the ground lies at (x, z). The four dots round it are read one by one: the graphics
 * chip's own blending goes in 256 steps from dot to dot, and on a slope each point of a moving car would jump
 * between them, so the car trembles.
 */
export const HILL_GLSL = /* glsl */ `
#ifndef HILLS
#define HILLS
uniform highp sampler2D hillMap;
uniform highp vec3 hillBox;
float hillAt(vec2 p) {
  highp vec2 at = (p - hillBox.xy) * hillBox.z;
  ivec2 last = textureSize(hillMap, 0) - 1;
  if (hillBox.z == 0.0 || at.x <= 0.0 || at.y <= 0.0 || at.x >= float(last.x) || at.y >= float(last.y)) return 0.0;
  ivec2 i = ivec2(at);
  highp vec2 f = at - vec2(i);
  highp float a = texelFetch(hillMap, i, 0).r, b = texelFetch(hillMap, i + ivec2(1, 0), 0).r;
  highp float c = texelFetch(hillMap, i + ivec2(0, 1), 0).r, d = texelFetch(hillMap, i + 1, 0).r;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
#endif
`;

for (const name of ['basic', 'lambert', 'sprite', 'points', 'depth', 'distance'] as const) {
  const lib = ShaderLib[name];
  lib.vertexShader = lib.vertexShader.replace('#include <common>', `#include <common>\n#ifndef LAID\n${HILL_GLSL}#endif`).replace('vec4 mvPosition = modelViewMatrix[ 3 ];', 'vec4 mvPosition = modelMatrix[ 3 ];\nmvPosition.y += hillAt( mvPosition.xz );\nmvPosition = viewMatrix * mvPosition;');
  Object.assign(lib.uniforms, HILL_UNIFORMS);
}
ShaderChunk.project_vertex = ShaderChunk.project_vertex.replace(
  'mvPosition = modelViewMatrix * mvPosition;',
  `#ifdef HILLS
  mvPosition = modelMatrix * mvPosition;
  mvPosition.y += hillAt( mvPosition.xz );
  mvPosition = viewMatrix * mvPosition;
#else
  mvPosition = modelViewMatrix * mvPosition;
#endif`,
);
ShaderChunk.worldpos_vertex = ShaderChunk.worldpos_vertex.replace(
  'worldPosition = modelMatrix * worldPosition;',
  `worldPosition = modelMatrix * worldPosition;
  #ifdef HILLS
    worldPosition.y += hillAt( worldPosition.xz );
  #endif`,
);
// Drawn higher or lower than three.js thinks: it leaves nothing out that the hills could lift into view.
let most = 0;
const inView = Frustum.prototype.intersectsSphere;
const reach = new Sphere();
Frustum.prototype.intersectsSphere = function (s) {
  if (!most) return inView.call(this, s);
  reach.copy(s).radius += most;
  return inView.call(this, reach);
};

/** Takes a map's hills, for the CPU and the graphics chip. */
export function showHills(grid?: HillGrid, k = 1) {
  const before = HILLS.n;
  setHills(grid, k);
  if (HILLS.n === before) return;
  picture.dispose();
  most = 0;
  box.fill(0);
  if (!HILLS.on) return;
  const [nx, ny] = [(HILLS.nx - 1) * FINE + 1, (HILLS.ny - 1) * FINE + 1];
  const step = HILLS.s / FINE;
  const px = new Float32Array(nx * ny);
  // Its rows run north to south, as z does.
  const top = HILLS.y0 + (ny - 1) * step;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const h = hillAt(HILLS.x0 + i * step, top - j * step);
    px[j * nx + i] = h;
    most = Math.max(most, Math.abs(h));
  }
  picture.image = { data: px, width: nx, height: ny };
  picture.needsUpdate = true;
  box.set([HILLS.x0, -top, 1 / step]);
}

/** For a material whose mesh is laid over the hills already (MeshBuilder's `hills`). */
export function laid<M extends Material>(material: M): M {
  material.defines = { ...material.defines, LAID: '' };
  return material;
}
/** What such a mesh's shadow is drawn with. */
export const LAID_DEPTH = laid(new MeshDepthMaterial());

const drawnFrom = { matrixWorld: new Matrix4(), zoom: 1 };
/** Which of a car's models to draw goes by how far it is on the hills, too. */
export function onHills(lod: LOD): LOD {
  lod.update = (camera) => {
    drawnFrom.matrixWorld.copy(camera.matrixWorld);
    const e = drawnFrom.matrixWorld.elements;
    e[13] -= hillAt(e[12], -e[14]);
    drawnFrom.zoom = (camera as PerspectiveCamera).zoom;
    LOD.prototype.update.call(lod, drawnFrom as unknown as Camera);
  };
  return lod;
}

const at = new Vector3();
/** A point in the drawn world (the camera) back in the flat one. The same vector every time. */
export const flatten = (p: Vector3) => at.set(p.x, p.y - hillAt(p.x, -p.z), p.z);
const ball = new Sphere();
/** Is a ball round something in the flat world in the view, up on the hills? */
export function inSight(view: Frustum, s: Sphere): boolean {
  ball.copy(s).center.y += hillAt(s.center.x, -s.center.z);
  return inView.call(view, ball);
}
