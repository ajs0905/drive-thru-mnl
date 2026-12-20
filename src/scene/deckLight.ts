/**
 * The light under a parking deck, on screen: its light map (geometry/parkingLight.ts) as
 * a texture, and the unlit materials that take it. Every surface under the decks (floor,
 * ceiling, walls, columns, signs, the props there) is multiplied by the map's light at its
 * own place and height, worked out in the fragment shader from its world position: no
 * second set of texture coordinates, and it works for instanced props as well. The daylight
 * from outside is kept apart in the map (its alpha), so it goes when night falls.
 *
 * Baking takes a moment (about 50 ms for the biggest building), so the texture starts out
 * a plain dim light and `bake` fills it in later (ParkingDecks.tsx, one building at a time).
 */
import { DataTexture, LinearFilter, MeshBasicMaterial, RGBAFormat, UnsignedByteType, Vector4, type MeshBasicMaterialParameters } from 'three';
import { DECK, type ParkingDeck } from '../geometry/parkingDecks';
import { DECK_LIGHT, deckLightMap, deckLightSize } from '../geometry/parkingLight';

/** Before the map is baked: this much light everywhere. */
const UNBAKED = 0.5;

export interface DeckLight {
  texture: DataTexture;
  uniforms: Record<string, { value: unknown }>;
  /** Works out the light map and puts it in the texture. */
  bake: () => void;
}

export function deckLight(deck: ParkingDeck): DeckLight {
  const { width, rowHeight, floors } = deckLightSize(deck);
  const rows = rowHeight * Math.max(1, floors);
  const data = new Uint8Array(width * rows * 4);
  const plain = Math.round((UNBAKED / DECK_LIGHT.most) * 255);
  for (let i = 0; i < data.length; i += 4) data.set([plain, plain, plain, 0], i);
  const texture = new DataTexture(data, width, rows, RGBAFormat, UnsignedByteType);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  const f = deck.frame;
  const uniforms = {
    deckLight: { value: texture },
    // The frame: its middle and its `u` direction (map space); its half size and the map's size (m).
    deckFrame: { value: new Vector4(f.o[0], f.o[1], f.U[0], f.U[1]) },
    deckSize: { value: new Vector4(f.hu, f.hv, width / DECK_LIGHT.perM, rowHeight / DECK_LIGHT.perM) },
    // The floors in the map, a floor's rows, the ground floor's height and floor to floor (m).
    deckFloors: { value: new Vector4(Math.max(1, floors), rowHeight, DECK.base, DECK.level) },
    deckMost: { value: DECK_LIGHT.most },
  };
  return {
    texture,
    uniforms,
    bake: () => {
      if (floors > 0 && deckLightMap(deck, data)) texture.needsUpdate = true;
    },
  };
}

const VERTEX_DECL = 'varying vec3 vDeckPos;';
const VERTEX = `
  vec4 deckPos = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    deckPos = instanceMatrix * deckPos;
  #endif
  vDeckPos = (modelMatrix * deckPos).xyz;`;
const FRAGMENT_DECL = `
uniform sampler2D deckLight;
uniform vec4 deckFrame;
uniform vec4 deckSize;
uniform vec4 deckFloors;
uniform float deckMost;
varying vec3 vDeckPos;`;
const DAY_TINT = `vec3(${DECK_LIGHT.dayTint.map((v) => v.toFixed(2)).join(', ')})`;
const FRAGMENT = `
  {
    vec2 deckRel = vec2(vDeckPos.x, -vDeckPos.z) - deckFrame.xy;
    vec2 deckUv = vec2(dot(deckRel, deckFrame.zw), dot(deckRel, vec2(-deckFrame.w, deckFrame.z)));
    float deckK = clamp(floor((vDeckPos.y - deckFloors.z + 0.3) / deckFloors.w), 0.0, deckFloors.x - 1.0);
    float deckS = clamp((deckUv.x + deckSize.x) / deckSize.z, 0.0, 1.0);
    float deckT = clamp((deckUv.y + deckSize.y) / deckSize.w, 0.5 / deckFloors.y, 1.0 - 0.5 / deckFloors.y);
    vec4 deckLit = texture2D(deckLight, vec2(deckS, (deckK + deckT) / deckFloors.x)) * deckMost;
    // The lamps, and what's left of the daylight at this hour.
    diffuseColor.rgb *= clamp(deckLit.rgb + deckLit.a * ${DAY_TINT} * (1.0 - 0.92 * lookNight), ${DECK_LIGHT.least.toFixed(2)}, deckMost);
  }`;

/** An unlit material lit by a deck's light map instead. */
export function deckLitMaterial(params: MeshBasicMaterialParameters, light: DeckLight): MeshBasicMaterial {
  const material = new MeshBasicMaterial(params);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, light.uniforms);
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>\n${VERTEX_DECL}`).replace('#include <project_vertex>', `#include <project_vertex>\n${VERTEX}`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>\n${FRAGMENT_DECL}`).replace('#include <map_fragment>', `#include <map_fragment>\n${FRAGMENT}`);
  };
  material.customProgramCacheKey = () => 'deck-light';
  return material;
}
