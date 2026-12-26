/**
 * The look of the moment (looks.ts), shared by everything that's drawn.
 *
 * All of its numbers sit in one array that is a uniform of every three.js material, the
 * same array object in each: when the time of day moves, `setLook` changes the array and the
 * whole city follows, with no shader compiled again and nothing to loop over. The sky, the
 * haze, the windows, the cars' reflections and the road read the same sky from it.
 *
 * The haze replaces three.js's fog, in its own shader chunk: it takes the color of the sky
 * behind it, so the far city melts into it, and the grade (shade color, darker corners) is
 * applied there too, as the last step, with no extra pass.
 */
import { Color, ShaderChunk, ShaderLib, Vector3, type Material, type WebGLProgramParametersWithUniforms } from 'three';
import './hillShader';
import { direction, mixLooks, STUDIO, SUNSET_BEARING, type LiveLook, type Look, type Rgb } from './looks';

/** Where things are in the array (each is three numbers). */
const AT = { sun: 0, glow: 1, hazeAway: 2, hazeSun: 3, skyAway: 4, skySun: 5, zenith: 6, cloudLit: 7, cloudDark: 8, haze: 9, sky: 10, windows: 11, lamps: 12, grade: 13, shade: 14, surface: 15, screen: 16, light: 17, lightColor: 18, fill: 19, weather: 20, strike: 21 };
const COUNT = Object.keys(AT).length;

const linear = new Color();
const toLinear = (c: Rgb, k = 1): Rgb => {
  linear.setRGB(c[0], c[1], c[2], 'srgb');
  return [linear.r * k, linear.g * k, linear.b * k];
};

function write(data: Float32Array, l: LiveLook) {
  const put = (at: number, v: readonly number[]) => data.set(v, at * 3);
  put(AT.sun, direction(SUNSET_BEARING, l.sunUp));
  for (const k of ['glow', 'hazeAway', 'hazeSun', 'skyAway', 'skySun', 'zenith', 'cloudLit', 'cloudDark', 'shade'] as const) put(AT[k], l[k]);
  put(AT.haze, [l.haze, l.hazePower, l.cover]);
  data[AT.sky * 3] = l.stars;
  data[AT.sky * 3 + 1] = l.disc;
  put(AT.windows, [l.windows, l.windowLight, l.shops]);
  put(AT.lamps, [l.lamps, 0.88 + 0.06 * l.lamps, l.sunPatch]);
  put(AT.grade, [l.vignette, l.saturation, l.contrast]);
  put(AT.surface, [l.glass, l.sheen, l.night]);
  data[AT.screen * 3 + 2] = l.shadeAmount;
  put(AT.light, direction(l.light.bearing, l.light.up));
  put(AT.lightColor, toLinear(l.light.color));
  put(AT.fill, toLinear(l.fillSky, Math.min(1.1, l.fill) * (1 + 0.9 * l.night)));
}

const still = (l: Look): LiveLook => {
  const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
  const out = Object.fromEntries(Object.entries(l).map(([k, v]) => [k, typeof v === 'string' ? rgb(v) : v]));
  return { ...out, light: { ...l.light, color: rgb(l.light.color) } } as LiveLook;
};

const data = new Float32Array(COUNT * 3);
/** The uniform every material shares. */
export const LOOK_UNIFORM = { value: data };
const studio = new Float32Array(COUNT * 3);
write(studio, still(STUDIO));
studio.set([1, 1], AT.screen * 3);
/** The same for a car shown on its own (the Showroom's viewer): always bright, whatever the time. */
export const STUDIO_UNIFORM = { value: studio };

/** The look that's showing, for what's worked out outside the shaders (lights, halos, what to draw at all). */
export const LOOK = { now: mixLooks({ from: 'day', to: 'day', t: 0 }), version: 0 };
/** Toward the sun or the moon, whichever is up. */
export const LIGHT_DIR = new Vector3();

export function setLook(l: LiveLook) {
  write(data, l);
  LOOK.now = l;
  LOOK.version++;
  LIGHT_DIR.set(...direction(l.light.bearing, l.light.up));
}
setLook(LOOK.now);

/** The rain: how wet the road is, how hard it rains (0 to 1), and how much of it a roof over the camera keeps out. */
export function setWeather(wet: number, rain: number, roof: number) {
  data.set([wet, rain, roof], AT.weather * 3);
}

/** Lightning: its light (0 to 1), its bearing (radians) and its bolt's shape (0: none), weather.ts. */
export function setStrike(flash: number, bearing: number, bolt: number) {
  data.set([flash, bearing, bolt], AT.strike * 3);
}

/** Once a frame: the clouds' clock and the screen's size (pixels), for the darker corners. */
export function tickLook(time: number, width: number, height: number) {
  data[AT.sky * 3 + 2] = time;
  data[AT.screen * 3] = width;
  data[AT.screen * 3 + 1] = height;
}

const at = (k: keyof typeof AT) => `look[${AT[k]}]`;

/** The look's numbers and the sky, for any shader (fragment ones also get `lookGrade`). */
const SHARED = /* glsl */ `
#ifndef LOOK
#define LOOK
uniform vec3 look[${COUNT}];
#define lookWindows ${at('windows')}.x
#define lookWindowLight ${at('windows')}.y
#define lookShops ${at('windows')}.z
#define lookLamps ${at('lamps')}.x
#define lookContact ${at('lamps')}.y
#define lookSunPatch ${at('lamps')}.z
#define lookGlass ${at('surface')}.x
#define lookSheen ${at('surface')}.y
#define lookNight ${at('surface')}.z
#define lookWet ${at('weather')}.x
#define lookRain ${at('weather')}.y
#define lookRoof ${at('weather')}.z
#define lookFlash ${at('strike')}.x
#define lookTime ${at('sky')}.z
#define lookLightDir ${at('light')}
#define lookLightColor ${at('lightColor')}
#define lookFill ${at('fill')}
float lookHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float lookNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(lookHash(i), lookHash(i + vec2(1, 0)), f.x), mix(lookHash(i + vec2(0, 1)), lookHash(i + vec2(1, 1)), f.x), f.y);
}
// How much a direction looks toward the sunset (0 to 1).
float lookSunward(vec3 d) { return max(0.5 + 0.5 * dot(normalize(d.xz + 1e-5), normalize(${at('sun')}.xz)), 0.0); }
// The sky without its clouds, as it ends up on screen.
vec3 lookSky(vec3 d) {
  float s = pow(lookSunward(d), 2.2);
  float y = max(d.y, 0.0);
  vec3 c = mix(mix(${at('hazeAway')}, ${at('hazeSun')}, s), mix(${at('skyAway')}, ${at('skySun')}, s), smoothstep(0.0, 0.28, y));
  c = mix(c, ${at('zenith')}, smoothstep(0.16, 0.85, y) * (1.0 - 0.35 * s));
  if (lookFlash > 0.0) {
    // Lightning: brightest round where it struck, and low over the city. All that reads the sky lights up with it.
    float near = 0.5 + 0.5 * dot(normalize(d.xz + 1e-5), vec2(sin(${at('strike')}.y), -cos(${at('strike')}.y)));
    c += (vec3(0.93, 0.95, 1.0) - c) * lookFlash * (0.34 + 0.5 * near * near * near) * (1.0 - 0.45 * y);
  }
  float a = max(dot(d, ${at('sun')}), 0.0);
  if (a < 0.6) return c; // the glow round the sun is gone by here
  return c + ${at('glow')} * ${at('sky')}.y * (0.16 * pow(a, 10.0) + 0.3 * pow(a, 90.0));
}
// How wet the road is this far away (m): under a flyover or a deck with the car, it's dry round it.
float lookWetAt(float far) { return lookWet * (1.0 - lookRoof * (1.0 - smoothstep(9.0, 16.0, far))); }
// A screen color as light, before the tone mapping.
vec3 lookLight(vec3 c) { c = min(c, vec3(0.98)); return c * c * (0.75 + 0.6 * c * c); }
// How much of what's this far away (m) the haze covers.
float lookHaze(float far) { return 1.0 - exp(-pow(far / ${at('haze')}.x, ${at('haze')}.y)); }
#endif
`;
export const LOOK_VERTEX = SHARED;
export const LOOK_FRAGMENT = `${SHARED}
#ifndef LOOK_GRADE
#define LOOK_GRADE
vec3 lookGrade(vec3 c) {
  float l = dot(c, vec3(0.3, 0.59, 0.11));
  c = mix(vec3(l), c, ${at('grade')}.y);
  c = (c - 0.5) * ${at('grade')}.z + 0.5;
  // Shade is never black: it takes the evening's color.
  c += ${at('shade')} * 0.5 * ${at('screen')}.z * (1.0 - smoothstep(0.0, 0.5, l));
  vec2 v = gl_FragCoord.xy / ${at('screen')}.xy - 0.5;
  return max(c, 0.0) * (1.0 - ${at('grade')}.x * smoothstep(0.1, 0.75, dot(v, v) * 1.6));
}
#endif
`;
/** The clouds' time, for the sky's own shader. */
export const LOOK_SKY = { time: `${at('sky')}.z`, stars: `${at('sky')}.x`, disc: `${at('sky')}.y`, cover: `${at('haze')}.z`, strike: at('strike'), sun: at('sun'), lit: at('cloudLit'), dark: at('cloudDark') };

// Every built-in material the game uses: the shared numbers, and the haze in place of the fog.
for (const name of ['basic', 'lambert', 'sprite', 'points'] as const) (ShaderLib[name].uniforms as Record<string, unknown>).look = LOOK_UNIFORM;
ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG
  varying vec3 vLookDir;
#endif
`;
// From the camera to the point, in the world (m).
ShaderChunk.fog_vertex = `#ifdef USE_FOG
  vLookDir = mvPosition.xyz * mat3(viewMatrix);
#endif
`;
ShaderChunk.fog_pars_fragment = `${LOOK_FRAGMENT}
#ifdef USE_FOG
  varying vec3 vLookDir;
#endif
`;
ShaderChunk.fog_fragment = `#ifdef USE_FOG
  {
    float far = length(vLookDir);
    vec3 toward = vLookDir / max(far, 1e-3);
    // Thinner higher up, so towers stand out of it.
    float haze = lookHaze(far) * (1.0 - 0.35 * smoothstep(0.1, 0.5, toward.y));
    // Close by there's none to see, and no need to work out the sky.
    if (haze > 0.002) gl_FragColor.rgb = mix(gl_FragColor.rgb, lookSky(toward), haze);
    gl_FragColor.rgb = lookGrade(gl_FragColor.rgb);
  }
#endif
`;

/** Gives a material the studio's fixed look in place of the time of day's (call from onBeforeCompile). */
export function studioLook(shader: WebGLProgramParametersWithUniforms) {
  shader.uniforms.look = STUDIO_UNIFORM;
}

/** The far hills: the sky behind them, a little darker, gone where they meet the ground. */
export function lookHills<M extends Material>(material: M): M {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <fog_fragment>',
      `{
        vec3 toward = normalize(vLookDir);
        vec3 sky = lookSky(toward);
        gl_FragColor.rgb = lookGrade(mix(sky, sky * vec3(0.72, 0.75, 0.85), 0.75 * smoothstep(0.0, 0.03, toward.y)));
      }`,
    );
  };
  material.customProgramCacheKey = () => 'far-hills';
  return material;
}
