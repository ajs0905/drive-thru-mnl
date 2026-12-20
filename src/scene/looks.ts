/**
 * What each time of day looks like, and the mix of two of them: sky and haze colors, the
 * sun or the moon, the fill light, and how strongly windows, street lights and headlights
 * show. Plain numbers (no three.js): scene/look.ts hands them to everything that's drawn.
 *
 * Sky colors are screen colors (sRGB), as they end up on screen. The sky has a warm side
 * toward the sunset and a cool one away from it, each with a horizon (the haze, which the
 * city fades into) and a color over it, up to one zenith.
 */
import type { TimeBlend, TimeOfDay } from './timeOfDay';

/** A light in the sky: its compass bearing and height (degrees), color, strength, and whether it throws shadows. */
export interface SkyLight {
  bearing: number;
  up: number;
  color: string;
  strength: number;
  shadows: boolean;
}

export interface Look {
  /** How high the sun's disc stands (degrees; it's always down the sunset side), and how much of it and its glow shows. */
  sunUp: number;
  disc: number;
  glow: string;
  /** The sun by day, the moon by night. */
  light: SkyLight;
  /** Horizon and the sky over it: toward the sunset, and away from it. */
  hazeSun: string;
  hazeAway: string;
  skySun: string;
  skyAway: string;
  zenith: string;
  cloudLit: string;
  cloudDark: string;
  /** Clouds' cover (0 to 1), and how much the stars and the moon show. */
  cover: number;
  stars: number;
  /** The haze: how far (m) until it covers about two thirds, and how sharply it comes on. */
  haze: number;
  hazePower: number;
  /** Light from all round: from the sky, from the ground, and its strength. */
  fillSky: string;
  fillGround: string;
  fill: number;
  /** Brightness going into the tone mapping. */
  exposure: number;
  /** Lit windows: their share, how bright, and how bright the shops are. */
  windows: number;
  windowLight: number;
  shops: number;
  /** Street lights and headlights on the road (0: off, nothing drawn). */
  lamps: number;
  /** How much the glass mirrors the sky, and the low sun's sheen on the road (dry asphalt is matte: little). */
  glass: number;
  sheen: number;
  /** 1 at night: darker reflections in the cars, the city's glow in their glass. */
  night: number;
  /** The car's own shadow from the sun (its darkness). */
  sunPatch: number;
  /** The grade: darker corners, color, contrast, and what color the shade takes (and how much). */
  vignette: number;
  saturation: number;
  contrast: number;
  shade: string;
  shadeAmount: number;
}

/** The sunset's bearing (degrees): a real one for Manila from May to July, and close to straight down BGC's east to west streets. */
export const SUNSET_BEARING = 282;

const DAY: Look = {
  sunUp: 17, disc: 1, glow: '#fff0c0',
  light: { bearing: SUNSET_BEARING, up: 17, color: '#ffd8a0', strength: 3, shadows: true },
  hazeSun: '#ffe39a', hazeAway: '#c6bbb0', skySun: '#ffe2ac', skyAway: '#b4c3d4', zenith: '#7da5d0', cloudLit: '#fff1d2', cloudDark: '#c3bcbf',
  cover: 0.5, stars: 0, haze: 620, hazePower: 1.25,
  fillSky: '#c3d3ea', fillGround: '#a89070', fill: 1.5, exposure: 0.9,
  windows: 0.1, windowLight: 0.5, shops: 0.35, lamps: 0, glass: 0.5, sheen: 0.2, night: 0, sunPatch: 0.6,
  vignette: 0.16, saturation: 1.04, contrast: 1.03, shade: '#2a2340', shadeAmount: 0.1,
};
const SUNSET: Look = {
  sunUp: 9, disc: 1, glow: '#ffe1a0',
  light: { bearing: SUNSET_BEARING, up: 9, color: '#ffa65a', strength: 3.1, shadows: true },
  hazeSun: '#fed27c', hazeAway: '#bf9791', skySun: '#ffc084', skyAway: '#c99fa4', zenith: '#8d86b4', cloudLit: '#ffc9a0', cloudDark: '#b08aa0',
  cover: 0.5, stars: 0, haze: 560, hazePower: 1.25,
  fillSky: '#b9a6cf', fillGround: '#8a6558', fill: 1.12, exposure: 0.9,
  windows: 0.3, windowLight: 0.6, shops: 0.55, lamps: 0.6, glass: 0.6, sheen: 0.28, night: 0, sunPatch: 0.72,
  vignette: 0.22, saturation: 1.06, contrast: 1.03, shade: '#2b1742', shadeAmount: 0.22,
};
const NIGHT: Look = {
  sunUp: -8, disc: 0, glow: '#ffe1a0',
  light: { bearing: 118, up: 42, color: '#a9b4e0', strength: 0.5, shadows: false },
  hazeSun: '#453a5c', hazeAway: '#5f4466', skySun: '#25264a', skyAway: '#302a50', zenith: '#0e1128', cloudLit: '#54406a', cloudDark: '#262446',
  cover: 0.42, stars: 1, haze: 700, hazePower: 1.25,
  fillSky: '#9b98b0', fillGround: '#665560', fill: 0.92, exposure: 1,
  windows: 0.34, windowLight: 0.62, shops: 0.62, lamps: 1, glass: 0.4, sheen: 0.04, night: 1, sunPatch: 0,
  vignette: 0.3, saturation: 0.96, contrast: 1.02, shade: '#1c1638', shadeAmount: 0.2,
};
export const LOOKS: Record<TimeOfDay, Look> = { day: DAY, sunset: SUNSET, night: NIGHT };

/** A plain bright sky with nothing in it, for a car shown on its own (the Showroom, its pictures). */
export const STUDIO: Look = { ...DAY, disc: 0, hazeSun: '#cdd9e3', hazeAway: '#cdd9e3', skySun: '#9fbfe0', skyAway: '#9fbfe0', zenith: '#6f9fd8' };

type Keys<T> = { [K in keyof Look]: Look[K] extends T ? K : never }[keyof Look];
export type Rgb = [number, number, number];
/** A look in numbers (colors 0 to 1, sRGB), ready to draw. */
export type LiveLook = { [K in Keys<number>]: number } & { [K in Keys<string>]: Rgb } & {
  light: { bearing: number; up: number; color: Rgb; strength: number; shadows: boolean };
};

const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
const lerp = (a: number, b: number, t: number) => (t === 1 ? b : a + (b - a) * t);
const ease = (t: number) => t * t * (3 - 2 * t);
/** The sun's light never comes in flatter than this (degrees): shadows would stretch to nothing. */
const LOWEST_LIGHT = 4;

/**
 * The look between two times. Everything slides from one to the other, except the light in
 * the sky: the sun dims out as it sinks before the moon comes up somewhere else (and back),
 * so shadows never swing across the city. The sun rises again already in its place, faded in.
 */
export function mixLooks({ from, to, t }: TimeBlend): LiveLook {
  const [a, b, k] = [LOOKS[from], LOOKS[to], ease(Math.max(0, Math.min(1, t)))];
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(a) as (keyof Look)[]) {
    const [x, y] = [a[key], b[key]];
    if (typeof x === 'number') out[key] = lerp(x, y as number, k);
    else if (typeof x === 'string') {
      const [p, q] = [rgb(x), rgb(y as string)];
      out[key] = p.map((v, i) => lerp(v, q[i], k));
    }
  }
  if (a.sunUp < 0 && k > 0) {
    out.sunUp = b.sunUp;
    out.disc = b.disc * Math.max(0, (k - 0.5) * 2);
  }
  const same = a.light.shadows === b.light.shadows;
  const near = same || k < 0.5 ? a.light : b.light;
  const [ca, cb] = [rgb(a.light.color), rgb(b.light.color)];
  const up = same ? lerp(a.light.up, b.light.up, k) : near.shadows ? Math.min(near.up, Math.max(LOWEST_LIGHT, out.sunUp as number)) : near.up;
  out.light = {
    bearing: near.bearing,
    up,
    color: same ? ca.map((v, i) => lerp(v, cb[i], k)) : rgb(near.color),
    strength: same ? lerp(a.light.strength, b.light.strength, k) : near.strength * Math.abs(1 - 2 * k),
    shadows: near.shadows,
  };
  return out as LiveLook;
}

/** A bearing and height (degrees) as a direction in three.js space (x east, y up, z south). */
export function direction(bearing: number, up: number): [number, number, number] {
  const [b, e] = [(bearing * Math.PI) / 180, (up * Math.PI) / 180];
  return [Math.sin(b) * Math.cos(e), Math.sin(e), -Math.cos(b) * Math.cos(e)];
}
