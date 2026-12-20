/**
 * Building shader: a Lambert material that paints windows from per-vertex data
 * instead of textures. Each wall vertex carries wallAux = [u, v, length, windows]:
 *   u        meters along this wall
 *   v        meters above the building's base
 *   length   the wall's length (windows are spaced evenly to fill it)
 *   windows  style packed by windowCode() in src/geometry/extrude.ts
 *
 * Kinds: 0 plain (roofs, warehouses), 1 glass curtain wall, 2 office grid,
 * 3 apartment rows, 4 house windows, 5 parking decks (open bands between posts). With
 * the shops flag (geometry/buildingForm.ts) the ground floor is shop windows between
 * thin mullions under a band of shop signs, each sign a color picked per pair of bays.
 * Walls also darken over their bottom 4 m (cheap baked ambient occlusion: the
 * ground blocks part of the sky there). Each window gets a slightly different tint from a hash of its column, floor and
 * the building's variant, so facades don't look stamped. Once windows get smaller
 * than a few pixels the pattern blends to its average color, so distant towers
 * don't shimmer.
 *
 * The glass mirrors the look's sky (look.ts), and the look says how many windows are lit
 * and how brightly: offices in runs along a floor, homes one by one, and the shops.
 */
import { MeshLambertMaterial } from 'three';
import { hexToRgb, srgbToLinear } from '../geometry/meshBuilder';
import { FLOOR_HEIGHT, WINDOWS_SHOPS } from '../geometry/extrude';
import { SHOPS } from '../geometry/buildingForm';

/** Shopfront glass and sign colors. */
export const SHOP_COLORS = { glass: ['#26343c', '#5a7480'], signs: ['#c23a2c', '#e9b324', '#2f6c9e', '#3f8f5a', '#efe9dc'] } as const;

const vec3 = (hex: string) => `vec3(${srgbToLinear(hexToRgb(hex)).map((c) => c.toFixed(4)).join(', ')})`;

/** Window colors: [dark, light] per kind, picked between by the per-window hash. */
export const WINDOW_COLORS = {
  glass: ['#456682', '#7fa3bf'],
  office: ['#3a4a58', '#6d8291'],
  apartment: ['#33383d', '#6b6f6a'],
  house: ['#2e3236', '#5c5a52'],
  parking: ['#3a3c3e', '#46484a'],
} as const;

const FUNCTIONS = /* glsl */ `
varying vec4 vWallAux;

float winHash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

// 1 inside [lo, hi], 0 outside, antialiased by aa (in the same units as x).
float winBand(float x, float lo, float hi, float aa) {
  return smoothstep(lo - aa, lo + aa, x) * (1.0 - smoothstep(hi - aa, hi + aa, x));
}
`;

const PAINT = /* glsl */ `
{
  // Baked contact shading: walls darken toward the ground, where little sky reaches.
  if (vWallAux.z > 0.0) diffuseColor.rgb *= mix(0.68, 1.0, smoothstep(0.0, 4.0, vWallAux.y));
  float code = floor(vWallAux.w + 0.5);
  float shops = step(${(WINDOWS_SHOPS - 0.5).toFixed(1)}, code) * step(0.0, vWallAux.z - 0.001);
  code -= shops * ${WINDOWS_SHOPS}.0;
  float kind = mod(code, 8.0);
  float shopTop = ${SHOPS.top.toFixed(2)};
  if (shops > 0.5 && vWallAux.y < shopTop) {
    float variant = mod(floor(code / 8.0), 16.0);
    float u = vWallAux.x;
    float v = vWallAux.y;
    float len = vWallAux.z;
    float bays = max(1.0, floor(len / 3.2));
    float cell = u / (len / bays);
    float aaU = fwidth(cell);
    float aaV = fwidth(v);
    float far = smoothstep(0.15, 0.45, aaU);
    float pane = winBand(fract(cell), 0.05, 0.95, aaU) * winBand(v, 0.3, 3.2, aaV);
    pane = mix(pane, 0.8, far);
    float sign = winBand(v, 3.42, shopTop - 0.12, aaV);
    float pick = winHash(vec3(floor(cell / 2.0), variant, 7.0));
    vec3 signColor = pick < 0.2 ? ${vec3(SHOP_COLORS.signs[0])} : pick < 0.4 ? ${vec3(SHOP_COLORS.signs[1])} : pick < 0.6 ? ${vec3(SHOP_COLORS.signs[2])} : pick < 0.8 ? ${vec3(SHOP_COLORS.signs[3])} : ${vec3(SHOP_COLORS.signs[4])};
    vec3 shopGlass = mix(${vec3(SHOP_COLORS.glass[0])}, ${vec3(SHOP_COLORS.glass[1])}, mix(winHash(vec3(floor(cell), variant, 3.0)), 0.5, far));
    // A dark frame, glass in the bays, the signs above.
    diffuseColor.rgb *= 0.75;
    diffuseColor.rgb = mix(diffuseColor.rgb, shopGlass, pane);
    diffuseColor.rgb = mix(diffuseColor.rgb, signColor, sign);
    // Open shops: lit from the ceiling, with soft shapes of what's inside lower down.
    float open = mix(step(winHash(vec3(floor(cell / 2.0), variant, 5.0)), 0.85), 0.8, far);
    vec3 inside = mix(vec3(1.0, 0.66, 0.34), vec3(1.0, 0.86, 0.66), winHash(vec3(floor(cell / 2.0), variant, 9.0)));
    float goods = (1.0 - smoothstep(1.4, 2.0, v)) * (1.0 - far);
    if (goods * pane > 0.0) goods *= smoothstep(0.35, 0.65, lookNoise(vec2(u * 1.3, v * 1.6 + variant * 7.0)));
    totalEmissiveRadiance += (inside * pane * (0.35 + 0.65 * smoothstep(0.1, 2.9, v)) * (0.85 - 0.3 * goods) + signColor * sign * 0.75) * open * lookShops;
  } else if (kind > 0.5) {
    float variant = mod(floor(code / 8.0), 16.0);
    float floors = mod(floor(code / 128.0), 256.0);
    float u = vWallAux.x;
    float v = vWallAux.y;
    float len = vWallAux.z;

    // Per kind: column spacing (m), window width (share of a column), window band within a floor.
    float spacing = 2.4; float width = 0.7; float lo = 0.3; float hi = 0.85;
    vec3 dark = ${vec3(WINDOW_COLORS.office[0])}; vec3 light = ${vec3(WINDOW_COLORS.office[1])};
    if (kind < 1.5) { spacing = 1.5; width = 0.9; lo = 0.1; hi = 0.92;
      dark = ${vec3(WINDOW_COLORS.glass[0])}; light = ${vec3(WINDOW_COLORS.glass[1])}; }
    else if (kind > 2.5 && kind < 3.5) { spacing = 3.0; width = 0.55; lo = 0.3; hi = 0.8;
      dark = ${vec3(WINDOW_COLORS.apartment[0])}; light = ${vec3(WINDOW_COLORS.apartment[1])}; }
    else if (kind > 3.5 && kind < 4.5) { spacing = 3.6; width = 0.36; lo = 0.33; hi = 0.75;
      dark = ${vec3(WINDOW_COLORS.house[0])}; light = ${vec3(WINDOW_COLORS.house[1])}; }
    else if (kind > 4.5) { spacing = 7.5; width = 0.93; lo = 0.38; hi = 0.92;
      dark = ${vec3(WINDOW_COLORS.parking[0])}; light = ${vec3(WINDOW_COLORS.parking[1])}; }
    spacing *= 0.9 + 0.2 * variant / 15.0;

    // Whole windows only: spread an exact number of columns along the wall.
    float cols = max(1.0, floor(len / spacing));
    float cell = u / (len / cols);
    float row = v / ${FLOOR_HEIGHT.toFixed(2)};
    float col = floor(cell);
    float level = floor(row);

    float aaU = fwidth(cell);
    float aaV = fwidth(row);
    float mask = winBand(fract(cell), 0.5 - width * 0.5, 0.5 + width * 0.5, aaU)
               * winBand(fract(row), lo, hi, aaV);
    // Far away: the average share of glass instead of sub-pixel windows.
    float far = smoothstep(0.15, 0.45, max(aaU, aaV));
    mask = mix(mask, width * (hi - lo), far);
    // No windows above the top floor, on walls too short for one, or in the dark below 0.
    mask *= step(level + 0.5, floors) * step(1.6, len) * step(0.0, v);
    // Above a shop floor, windows start over its signs.
    mask *= 1.0 - shops * (1.0 - step(shopTop, v));

    float tint = winHash(vec3(col, level, variant));
    // Curtain walls vary less window to window; everything blends to the middle far away.
    if (kind < 1.5) tint = 0.35 + 0.3 * tint;
    vec3 glass = mix(dark, light, mix(tint, 0.5, far));
    // A hint of sky reflected toward the top of tall glass.
    if (kind < 2.5) glass = mix(glass, ${vec3('#b9d3e6')}, 0.25 * clamp(level / max(floors, 1.0), 0.0, 1.0));
    float cover = mask * mix(1.0, 0.75, far);
    diffuseColor.rgb = mix(diffuseColor.rgb, glass, cover);
    #ifdef USE_FOG
    // The sky in the glass, a little different pane to pane.
    if (cover > 0.01 && lookGlass > 0.0) {
      vec3 wallN = normalize(vNormal * mat3(viewMatrix));
      vec3 toward = normalize(vLookDir);
      vec3 r = reflect(toward, wallN);
      r.y = abs(r.y) + 0.04 + 0.1 * (tint - 0.5);
      float mirror = (kind < 1.5 ? 1.0 : kind < 2.5 ? 0.7 : 0.4) * lookGlass * (0.35 + 0.65 * pow(1.0 - abs(dot(toward, wallN)), 2.0)) * (0.8 + 0.4 * tint);
      diffuseColor.rgb *= 1.0 - cover * mirror * 0.7;
      totalEmissiveRadiance += lookLight(lookSky(normalize(r))) * cover * mirror;
    }
    #endif
    // Lights on. Far away, by the block: single windows are too small to see.
    if (cover > 0.01) {
      float office = step(kind, 2.5);
      float one = winHash(vec3(col, level, variant + 20.0));
      float run = winHash(vec3(floor(col / 5.0), level, variant + 40.0));
      float block = winHash(vec3(floor(col / 7.0), floor(level / 3.0), variant + 60.0));
      float pick = mix(mix(one, mix(run, one, 0.25), office), block, far * 0.8);
      // Parking floors are always lit.
      float on = kind > 4.5 ? 0.7 : smoothstep(lookWindows + 0.02, lookWindows - 0.02, pick);
      vec3 bulb = mix(mix(vec3(1.0, 0.5, 0.17), vec3(1.0, 0.72, 0.38), one), mix(vec3(1.0, 0.64, 0.3), vec3(0.62, 0.78, 1.0), step(0.72, winHash(vec3(floor(level / 2.0), variant, 8.0)))), office);
      // Ceiling lights: brighter toward the top of the window.
      bulb *= mix(0.6 + 0.6 * smoothstep(lo, hi, fract(row)), 0.9, far);
      totalEmissiveRadiance += bulb * cover * on * (0.25 + 0.85 * one * one) * lookWindowLight * mix(1.0, 0.8, far);
    }
  }
}
`;

export function createBuildingMaterial(): MeshLambertMaterial {
  const m = new MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 wallAux;\nvarying vec4 vWallAux;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWallAux = wallAux;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${FUNCTIONS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${PAINT}`);
  };
  m.customProgramCacheKey = () => 'building-windows-v5';
  return m;
}
