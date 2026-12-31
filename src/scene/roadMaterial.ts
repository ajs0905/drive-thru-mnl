/**
 * Road shader: a Lambert material that paints markings from per-vertex data instead
 * of textures. Each vertex carries roadAux = [u, v, half, mark]:
 *   u     meters along the road (dashes)
 *   v     meters across from the centerline, left positive (lines)
 *   half  half the road width (edge lines, lane spacing)
 *   mark  style packed by markCode() in src/geometry/road.ts
 *
 * Mode 5 is the asphalt of the generated streets: C5's right beside its roads, over into the city's own from there (worksNear.ts); `half` over 0: that much of it anyway.
 * Modes: 0 plain (junctions, paths), 1 lane markings, 2 zebra crossing
 * (white bars on the road's asphalt color, covering lane lines), 3 sidewalk (curb
 * and slab joints), 4 one line (white, or yellow with rank 1).
 * The asphalt itself (its grain, the low sun on it) is groundMaterial.ts.
 * Lines fade out once they get thinner than a pixel, so distant roads don't shimmer.
 */
import { CanvasTexture, MeshLambertMaterial, RepeatWrapping, SRGBColorSpace, Vector4 } from 'three';
import { picture, WORN } from './asphalt';
import { hexToRgb, srgbToLinear } from '../geometry/meshBuilder';
import { PALETTE } from './cityGeometry';
import { addGround } from './groundMaterial';
import type { WorksNear } from './worksNear';

const vec3 = (hex: string) => `vec3(${srgbToLinear(hexToRgb(hex)).map((c) => c.toFixed(4)).join(', ')})`;

const FUNCTIONS = /* glsl */ `
varying vec4 vRoadAux;
uniform sampler2D wornMap;
uniform sampler2D nearMap;
uniform vec4 nearBox;

// How much of C5's asphalt lies here: all beside its roads, none far off.
float roadNear(vec2 p) {
  if (nearBox.z < 1.0) return 0.0;
  vec2 uv = (p - nearBox.xy) / nearBox.zw;
  return texture2D(nearMap, uv).r * step(abs(uv.x - 0.5), 0.5) * step(abs(uv.y - 0.5), 0.5);
}

// Coverage of a line of width w centered at c, antialiased.
float roadLine(float x, float c, float w) {
  float aa = max(fwidth(x), 1e-4);
  float d = abs(x - c);
  return clamp((w * 0.5 - d) / aa + 0.5, 0.0, 1.0) * min(1.0, w / aa);
}

// 1 on the dash, 0 in the gap; blends to the average coverage when dashes get tiny.
float roadDash(float u, float period, float duty) {
  float f = fract(u / period);
  float aa = max(fwidth(u) / period, 1e-4);
  float on = smoothstep(0.0, aa, f) * (1.0 - smoothstep(duty - aa, duty, f));
  return mix(on, duty, clamp(aa * 4.0 - 1.0, 0.0, 1.0));
}
`;

const PAINT = /* glsl */ `
{
  float u = vRoadAux.x;
  float v = vRoadAux.y;
  float h = vRoadAux.z;
  float code = floor(vRoadAux.w + 0.5);
  float mode = mod(code, 8.0);
  float oneway = mod(floor(code / 8.0), 2.0);
  float rank = mod(floor(code / 16.0), 4.0);
  float lanes = mod(floor(code / 64.0), 8.0);
  float flags = floor(code / 512.0);

  // The streets' own asphalt, the bit of it a line carries along its sides, what's between a crossing's bars or under a plain road's lines. With a half over 0: worn that much at least (up on a flyover).
  if (mode > 3.5 || (mode > 0.5 && mode < 2.5)) {
    vec3 roadAt = cameraPosition + vLookDir;
    float near = roadNear(vec2(roadAt.x, -roadAt.z));
    if (mode > 4.5) near = max(near, min(h, 1.0));
    if (near > 0.004) diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(wornMap, vec2(roadAt.x / 40.0, -roadAt.z / 12.0)).rgb, near);
  }
  if (mode < 0.5 || mode > 4.5) {
    // Nothing painted on it.
  } else if (mode < 1.5) {
    float white = 0.0;
    float yellow = 0.0;
    // No gaps in the lane lines up to a stop line, on the side that comes to it.
    float solid = mod(floor(flags / (v < 0.0 ? 2.0 : 4.0)), 2.0);
    float lane = max(solid, roadDash(u, 9.0, 0.35));
    if (rank >= 1.0 && h >= 2.8 && mod(flags, 2.0) < 0.5) white = roadLine(abs(v), h - 0.35, 0.15);
    if (oneway > 0.5) {
      float lw = 2.0 * h / lanes;
      for (int k = 1; k < 7; k++) {
        if (float(k) < lanes) white = max(white, roadLine(v, -h + float(k) * lw, 0.12) * lane);
      }
    } else if (rank >= 1.0 && lanes >= 2.0) {
      if (rank >= 2.0) yellow = max(roadLine(v, -0.2, 0.15), roadLine(v, 0.2, 0.15));
      else yellow = roadLine(v, 0.0, 0.15) * max(step(2.0, flags), roadDash(u, 6.0, 0.5));
      float per = max(1.0, floor(lanes / 2.0));
      float lw = h / per;
      for (int k = 1; k < 4; k++) {
        if (float(k) < per) white = max(white, roadLine(abs(v), float(k) * lw, 0.12) * lane);
      }
    }
    diffuseColor.rgb = mix(diffuseColor.rgb, ${vec3(PALETTE.marking)}, white * 0.9);
    diffuseColor.rgb = mix(diffuseColor.rgb, ${vec3(PALETTE.markingYellow)}, yellow * 0.9);
  } else if (mode > 1.5 && mode < 2.5) {
    float stripe = roadDash(u, 1.2, 0.5) * step(abs(v), h - 0.25);
    diffuseColor.rgb = mix(diffuseColor.rgb, ${vec3(PALETTE.marking)}, stripe * 0.92);
  } else if (mode > 3.5 && mode < 4.5) {
    float dash = lanes < 1.5 ? 1.0 : lanes < 2.5 ? roadDash(u, 9.0, 0.35) : roadDash(u, 3.0, 0.5);
    diffuseColor.rgb = mix(diffuseColor.rgb, rank > 0.5 ? ${vec3(PALETTE.markingYellow)} : ${vec3(PALETTE.marking)}, roadLine(v, 0.0, 2.0 * h) * dash * 0.9);
  } else if (mode > 2.5) {
    float curb = 1.0 - smoothstep(0.2, 0.28, v);
    float joint = roadLine(fract(u / 1.5) * 1.5, 0.75, 0.04);
    diffuseColor.rgb *= mix(1.0, 0.72, curb) * mix(1.0, 0.9, joint);
  }
}
`;

/** C5's asphalt, for the flyovers; `k`: how big its picture is. */
function wornMap(k: number): CanvasTexture {
  const t = new CanvasTexture(picture(WORN, k).color);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function createRoadMaterial(k = 0.5, near: WorksNear | null = null): MeshLambertMaterial {
  const worn = wornMap(k);
  const m = new MeshLambertMaterial({
    vertexColors: true,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  m.addEventListener('dispose', () => { worn.dispose(); near?.map.dispose(); });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.wornMap = { value: worn };
    shader.uniforms.nearMap = { value: near?.map ?? worn };
    shader.uniforms.nearBox = { value: near?.box ?? new Vector4() };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 roadAux;\nvarying vec4 vRoadAux;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoadAux = roadAux;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FUNCTIONS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${PAINT}`);
    addGround(shader);
  };
  m.customProgramCacheKey = () => 'road-markings-v7';
  return m;
}
