/**
 * Quality tiers: the same city everywhere, with the expensive effects switched by
 * device. Picked by hand for now (HUD, or ?q=low|medium|high); resolution adapts to
 * the frame rate within each tier. Automatic tier switching comes with the tiles and
 * tiers milestone (docs/ARCHITECTURE.md §8).
 */
import { TRAFFIC_TIERS } from '../traffic/tiers';

export type Quality = 'low' | 'medium' | 'high';
export const QUALITIES: Quality[] = ['low', 'medium', 'high'];

export interface QualitySettings {
  /**
   * Pixel ratio range. Rendering starts at the top and steps down (to the bottom at
   * most) when the frame rate drops, then back up when there's headroom.
   */
  dpr: [number, number];
  /** Hardware anti-aliasing (MSAA) on the canvas. */
  msaa: boolean;
  /** Sun shadows near the camera: shadow map size, or 0 for none. */
  shadowMap: number;
  /** While the camera moves, re-render the shadow map at most every this many frames. */
  shadowEvery: number;
  /** Share of filler city blocks past the map (0..1). */
  filler: number;
  /** Procedural clouds in the sky shader (noise on every sky pixel). */
  clouds: boolean;
  /** Rooftop details and street fixtures are drawn only within this distance of the camera's focus (m). */
  propsDistance: number;
  /** Trees, the same way: they stay visible farther than small props. */
  treeDistance: number;
  /** Cars of traffic kept around the player while driving, and how far (m) from the camera they're drawn as the full model (past that, a 32-triangle box car). */
  traffic: number;
  trafficNear: number;
  /** Parked cars: real models out to `parkedNear` (m), simple box cars out to `parkedFar`, none past it. */
  parkedNear: number;
  parkedFar: number;
  /** Tree models (50 to 82 triangles, branches, palm fronds) instead of a trunk and one crown (38). */
  treeModels: boolean;
  /** Speed blur at the screen's edges while driving fast (two extra full-screen passes while it shows). */
  speedBlur: boolean;
  /**
   * Street and lot dressing (scene/Dressing.tsx): landmarks (cranes, containers, pavilions)
   * out to `dressingFar` (m), street clutter (benches, bins, hydrants, sheds) out to
   * `dressingNear`; 0 leaves the clutter out.
   */
  dressingNear: number;
  dressingFar: number;
  /** Street and traffic lights (tall, along every street) out to this distance (m). */
  dressingMid: number;
  /** From this far from the camera (m) a cop car is drawn with its lighter model. There are as many cops on every setting. */
  copsNear: number;
  /** How C5 by SM Aura is drawn (scene/C5Works.tsx): everything, plain materials, or those with fewer shapes too. */
  works: 'full' | 'half' | 'plain';
  /** Streets are drawn with curbs, edge lines and arrows up to this far from the camera (m), simpler past it. */
  streetsNear: number;
}

export const QUALITY: Record<Quality, QualitySettings> = {
  low: { dpr: [0.6, 1], msaa: false, shadowMap: 0, shadowEvery: 0, filler: 0.4, clouds: false, propsDistance: 500, treeDistance: 1000, treeModels: false, parkedNear: 35, parkedFar: 170, speedBlur: false, dressingNear: 0, dressingFar: 600, dressingMid: 220, traffic: TRAFFIC_TIERS.low.count, trafficNear: TRAFFIC_TIERS.low.near, copsNear: 30, works: 'plain', streetsNear: 250 },
  medium: { dpr: [0.75, 1.25], msaa: true, shadowMap: 1024, shadowEvery: 4, filler: 1, clouds: true, propsDistance: 900, treeDistance: 1800, treeModels: true, parkedNear: 70, parkedFar: 300, speedBlur: true, dressingNear: 90, dressingFar: 900, dressingMid: 320, traffic: TRAFFIC_TIERS.medium.count, trafficNear: TRAFFIC_TIERS.medium.near, copsNear: 50, works: 'half', streetsNear: 350 },
  high: { dpr: [1, 1.25], msaa: true, shadowMap: 2048, shadowEvery: 2, filler: 1, clouds: true, propsDistance: 1400, treeDistance: 3000, treeModels: true, parkedNear: 100, parkedFar: 450, speedBlur: true, dressingNear: 120, dressingFar: 1400, dressingMid: 450, traffic: TRAFFIC_TIERS.high.count, trafficNear: TRAFFIC_TIERS.high.near, copsNear: 60, works: 'full', streetsNear: 500 },
};

/** Pixel ratio for a performance factor (1 = full) within a tier's range, never above the screen's. */
export function dprFor(range: [number, number], factor: number, screen: number): number {
  const [lo, hi] = range;
  return Math.min(screen, lo + (hi - lo) * Math.max(0, Math.min(1, factor)));
}

/** Frame rates below this lower the resolution; above `RAISE_FPS` raise it again. */
export const LOWER_FPS = 45;
export const RAISE_FPS = 57;
/** Past this share of a frame spent on the game's own work (frameCap.ts `framePace`), it's the processor that's slow, not the graphics card. */
export const BUSY = 0.7;

/**
 * Next performance factor after measuring an average frame rate over a run of
 * consecutive frames, and what a frame's own work took (`work`, ms; 0: not known). Steps down faster than up, so it settles instead of bouncing.
 */
export function nextFactor(factor: number, fps: number, work = 0): number {
  // The processor is what's slow: a coarser picture wouldn't make it faster.
  if (fps < LOWER_FPS && work * fps > BUSY * 1000) return factor;
  if (fps < LOWER_FPS) return Math.max(0, Math.round((factor - 0.2) * 10) / 10);
  if (fps > RAISE_FPS) return Math.min(1, Math.round((factor + 0.1) * 10) / 10);
  return factor;
}

/**
 * When the resolution changes. Each change makes the canvas anew, which a phone feels, so it
 * goes down after a slow stretch but back up only after `calm` s with headroom, and twice as
 * long again each time going up turned out too much (up to `most` s): it used to go up and
 * down over and over in a long chase.
 */
export const RESOLUTION = { calm: 4, most: 60, soon: 8 };

export class ResolutionPace {
  private good = 0;
  private wait = RESOLUTION.calm;
  private raisedFor = Infinity;

  /** The next factor after `time` s at `fps` on average. */
  next(factor: number, fps: number, time: number, work = 0): number {
    this.raisedFor += time;
    const to = nextFactor(factor, fps, work);
    if (to < factor) {
      if (this.raisedFor < RESOLUTION.soon) this.wait = Math.min(RESOLUTION.most, this.wait * 2);
      this.good = 0;
      return to;
    }
    this.good = to > factor ? this.good + time : 0;
    if (to === factor || this.good < this.wait) return factor;
    this.good = 0;
    this.raisedFor = 0;
    return to;
  }
}

/** Continuous rendering (`?render=always`), for benchmarks. Otherwise frames are drawn only when something changes. */
export function alwaysRender(): boolean {
  return new URLSearchParams(window.location.search).get('render') === 'always';
}

const KEY = 'drive-thru-mnl.quality';
const isQuality = (q: unknown): q is Quality => typeof q === 'string' && (QUALITIES as string[]).includes(q);

/** URL (?q=) first, then the saved choice, then a guess from the device. */
export function initialQuality(): Quality {
  const fromUrl = new URLSearchParams(window.location.search).get('q');
  if (isQuality(fromUrl)) return fromUrl;
  try {
    const saved = window.localStorage.getItem(KEY);
    if (isQuality(saved)) return saved;
  } catch {
    // storage can be unavailable (private mode, sandboxed frames)
  }
  return guessQuality({
    coarsePointer: window.matchMedia?.('(pointer: coarse)').matches ?? false,
    memoryGb: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
    cores: navigator.hardwareConcurrency,
  });
}

/** Phones and tablets start on Low, small desktops on Medium, the rest on High. */
export function guessQuality(d: { coarsePointer: boolean; memoryGb?: number; cores?: number }): Quality {
  if (d.coarsePointer) return 'low';
  if ((d.memoryGb !== undefined && d.memoryGb <= 4) || (d.cores !== undefined && d.cores <= 4)) return 'medium';
  return 'high';
}

export function saveQuality(q: Quality) {
  try {
    window.localStorage.setItem(KEY, q);
  } catch {
    // ignore: the choice just won't be remembered
  }
}

/**
 * Reversed depth (EXT_clip_control) keeps depth precise far away without writing depth
 * from the shader, so the GPU can skip hidden pixels early. Without the extension the
 * renderer falls back to a logarithmic depth buffer (slower, same precision).
 */
export function supportsReversedDepth(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ok = !!gl?.getExtension('EXT_clip_control');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return ok;
  } catch {
    return false;
  }
}

/** Whether the browser can draw 3D at all (WebGL 2, which three.js needs). Checked when PLAY is pressed, before anything loads. */
export function supportsWebgl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch {
    return false;
  }
}
