/**
 * Everything lying flat in the city (roads, sidewalks, lots, decks): a little asphalt grain
 * up close, and the low sun glancing off it. Dry asphalt is matte: only the sun's side of
 * the road shines, and only a little, where nothing shades it.
 *
 * Wet, it's damp asphalt with puddles standing in its dips (groundNoise.ts `PUDDLES`), never
 * one mirror: darker, blurred reflections on the damp part, the street upside down in the
 * puddles (streetMirror.ts; on Low the sky's colors), rings where drops land, and lane paint
 * that stays rough and readable.
 */
import { STYLE } from './lightStyle';
import { MIRROR, STREET } from './streetMirror';
import { DataTexture, LinearFilter, RedFormat, Vector4, type MeshLambertMaterial, type WebGLProgramParametersWithUniforms } from 'three';
import type { Terrain } from '../map/types';
import { distanceToSegment, pointInRing } from '../geometry/polygon';
import { terrainBox } from '../geometry/terrain';
import { GROUND_NOISE, groundNoise, PUDDLES } from './groundNoise';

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
    // Less and less on a steep bank, so it doesn't stop at a line.
    float level = smoothstep(0.6, 0.92, groundN.y);
    sheen *= sheen * lookSheen * sunlit * level;
    if (sheen > 0.004) outgoingLight += lookLight(lookSky(normalize(reflect(toward, groundN) + vec3(0.0, 0.03, 0.0)))) * sheen * mix(0.6, 0.24, grain);
    float dist = length(vLookDir);
    float wetness = lookWetAt(dist) * level;
    if (wetness > 0.0) {
      float near = 1.0 - smoothstep(12.0, 45.0, dist);
      // Grass and planting soak it up: no puddles there.
      float green = smoothstep(0.01, 0.05, diffuseColor.g - max(diffuseColor.r, diffuseColor.b));
      float puddle = lookPuddle(at.xz, dist) * (1.0 - green);
      // Paint stays rough and sits on top of the water's film.
      float paint = smoothstep(0.28, 0.5, dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)));
      puddle *= 1.0 - 0.85 * paint;
      float rough = mix(mix(0.45, 0.65, grain), mix(0.16, 0.24, patches), puddle);
      rough = mix(rough, 0.7, paint);
      // Bumps: the grain where it's damp, slow little waves and drop rings where water stands.
      vec2 bump = (texture2D(groundNoise, at.xz / 3.1).rg - vec2(0.5)) * 0.34 * (1.0 - puddle) * near;
      vec2 slow = vec2(lookTime * 0.02, -lookTime * 0.016);
      bump += (vec2(texture2D(groundNoise, at.xz / 6.3 + slow).r, texture2D(groundNoise, at.zx / 6.3 - slow).r) - 0.5) * 0.12 * puddle * (1.0 - smoothstep(10.0, 50.0, dist));
      float drops = 0.0;
      if (dist < 22.0 && lookRain > 0.0) {
        // One set of rings on Low, two on the others.
        for (int k = 0; k < (streetOn > 0.5 ? 2 : 1); k++) {
          vec2 g = at.xz * (k == 0 ? 2.7 : 4.1) + float(k) * 17.3;
          vec2 id = floor(g);
          float h = lookHash(id + float(k) * 31.0);
          float beat = lookTime * 1.5 + h * 9.0;
          float t = fract(beat);
          float h2 = lookHash(id + floor(beat) * 7.0);
          if (h2 > lookRain * 1.5) continue;
          vec2 to = fract(g) - 0.5 - (vec2(h2, fract(h2 * 13.0)) - 0.5) * 0.36;
          float d = length(to);
          float ring = (1.0 - smoothstep(0.0, 0.05, abs(d - t * 0.27))) * (1.0 - t) * (1.0 - t) * (1.0 - smoothstep(9.0, 22.0, dist));
          bump += to / max(d, 0.02) * ring * 0.2 * puddle;
          // On the damp part a drop is only a speck.
          drops += ring * puddle * 0.4 + (1.0 - smoothstep(0.03, 0.07, d)) * step(t, 0.16) * (1.0 - puddle) * (1.0 - smoothstep(6.0, 18.0, dist)) * 0.6;
        }
      }
      vec3 r = normalize(reflect(toward, groundN) + vec3(bump.x, 0.0, bump.y));
      // The street itself, where the last frame has it: sharp in the puddles, smeared up and down on the damp.
      vec4 seen = vec4(0.0);
      if (puddle > 0.02) seen = lookStreet(at, r, 1.7 + 1.3 * (1.0 - puddle) + 1.2 * smoothstep(10.0, 60.0, dist));
      vec3 damped = normalize(reflect(toward, groundN) + vec3(bump.x, 0.0, bump.y) * 0.5);
      vec4 low = lookStreet(at, normalize(damped + vec3(0.0, 0.03, 0.0)), 4.3);
      vec4 high = lookStreet(at, normalize(damped + vec3(0.0, 0.2, 0.0)), 5.2);
      float smeared = min(low.a, high.a) * 0.9;
      vec3 smear = low.rgb * 0.6 + high.rgb * 0.4, mirrored = seen.rgb;
      // Where it doesn't: the sky, and the dark foot of the city standing in it.
      if (smeared < 0.89) smear = mix(lookLight(lookSky(normalize(r + vec3(0.0, 0.25 + rough * 0.5, 0.0)))) * 0.85 + lookNight * vec3(0.016, 0.014, 0.022), smear, smeared);
      if (puddle > 0.02 && seen.a < 0.99) {
        float around = atan(r.z, r.x);
        float edge = 0.05 + 0.22 * lookNoise(vec2(around * 13.0, 4.0));
        float standing = 1.0 - smoothstep(edge - 0.1, edge + 0.14, r.y);
        // At night the puddles hold the lit city's haze: cool and even, no lamp in them.
        vec3 plain = lookLight(lookSky(normalize(r + vec3(0.0, 0.06, 0.0))) * mix(0.9, 0.62, standing)) + lookNight * vec3(0.085, 0.078, 0.125) * (1.0 - 0.45 * standing);
        mirrored = mix(plain, seen.rgb, seen.a);
      }
      float gloss = 0.8 * (1.0 - smoothstep(0.18, 0.52, rough)) * (1.0 - green);
      float f = mix(0.05 + 0.55 * pow(graze, 3.8) * (1.0 - 0.6 * paint), 0.08 + 0.62 * pow(graze, 2.8), gloss) * wetness * (1.0 - 0.8 * green);
      vec3 damp = outgoingLight * mix(mix(0.74, 0.55, puddle), 0.9, max(paint, green));
      outgoingLight = mix(outgoingLight, damp, wetness) * (1.0 - f) + mix(smear, mirrored, gloss) * f;
      // The city's own light on the wet street at night.
      outgoingLight += lookNight * wetness * ${STYLE.ground.toFixed(1)} * vec3(0.024, 0.02, 0.024) * (0.55 + 0.9 * graze) * (0.7 + 0.6 * grain);
      if (drops > 0.0) outgoingLight += lookLight(lookSky(vec3(0.0, 0.3, 0.95)) * 0.8 + 0.12) * drops * 0.16;
    }
  }
}
#endif
`;

/** Adds it to a Lambert shader (call from onBeforeCompile). */
export function addGround(shader: WebGLProgramParametersWithUniforms) {
  shader.uniforms.groundNoise = { value: groundNoise() };
  Object.assign(shader.uniforms, MIRROR);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform sampler2D groundNoise;')
    .replace('#include <lights_lambert_pars_fragment>', `#include <lights_lambert_pars_fragment>\n${PUDDLES}\n${STREET}`)
    .replace('#include <opaque_fragment>', `${GROUND}\n#include <opaque_fragment>`);
}

/**
 * No flat ground where the streets lie lower (MapData.terrain): a small picture of how far each
 * point is inside that outline, and the ground's material leaves out what's inside.
 */
export function openGround<M extends MeshLambertMaterial>(material: M, terrain?: Terrain): M {
  const ring = terrain?.outline;
  if (!terrain || !ring?.length) return material;
  const box = terrainBox(terrain);
  const [nx, ny, reach] = [terrain.nx * 2, terrain.ny * 2, 8];
  const px = new Uint8Array(nx * ny);
  const [w, h] = [box.maxX - box.minX, box.maxY - box.minY];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p: [number, number] = [box.minX + ((i + 0.5) / nx) * w, box.minY + ((j + 0.5) / ny) * h];
    let d = Infinity;
    for (let k = 0; k < ring.length; k++) d = Math.min(d, distanceToSegment(p, ring[k], ring[(k + 1) % ring.length]));
    px[j * nx + i] = 127.5 + (Math.min(reach, d) / reach) * (pointInRing(p, ring) ? 127.5 : -127.5);
  }
  const map = new DataTexture(px, nx, ny, RedFormat);
  map.magFilter = map.minFilter = LinearFilter;
  map.needsUpdate = true;
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (q, r) => {
    before.call(material, q, r);
    q.uniforms.lowMap = { value: map };
    q.uniforms.lowBox = { value: new Vector4(box.minX, box.minY, w, h) };
    q.fragmentShader = q.fragmentShader.replace('void main() {', 'uniform sampler2D lowMap;\nuniform vec4 lowBox;\nvoid main() {').replace('#include <color_fragment>', `#include <color_fragment>
      { vec3 lowP = vLookDir + cameraPosition; vec2 lowUv = (vec2(lowP.x, -lowP.z) - lowBox.xy) / lowBox.zw;
      if (lowUv.x > 0.0 && lowUv.y > 0.0 && lowUv.x < 1.0 && lowUv.y < 1.0 && texture2D(lowMap, lowUv).r > 0.5) discard; }`);
  };
  material.customProgramCacheKey = () => 'city-ground-open';
  return material;
}

/** Makes a plain Lambert material the city's ground. */
export function groundMaterial<M extends MeshLambertMaterial>(material: M): M {
  material.onBeforeCompile = addGround;
  material.customProgramCacheKey = () => 'city-ground';
  return material;
}
