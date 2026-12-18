/**
 * The graphics rows in Settings: each one picks between a few values of the real
 * settings in quality.ts. A preset sets every row to that tier's values, and the rows
 * together are called "Custom" when they match no preset.
 */
import { initialQuality, QUALITIES, QUALITY, saveQuality, type Quality, type QualitySettings } from './quality';

export interface GraphicsRow {
  id: string;
  label: string;
  help: string;
  options: string[];
  /** The option each preset picks: low, medium, high. */
  presets: [number, number, number];
  /** The tier whose values each option uses. */
  from: Quality[];
  /** The settings the row changes. */
  keys: (keyof QualitySettings)[];
}

const ON_OFF = { options: ['Off', 'On'], presets: [0, 1, 1] as [number, number, number], from: ['low', 'high'] as Quality[] };
const THREE = { presets: [0, 1, 2] as [number, number, number], from: ['low', 'medium', 'high'] as Quality[] };

const percent = ([lo, hi]: [number, number]) => `${Math.round(lo * 100)} to ${Math.round(hi * 100)}%`;

export const GRAPHICS_ROWS: GraphicsRow[] = [
  { id: 'scale', label: 'Render scale', help: 'Drops on its own if the frame rate dips.', options: QUALITIES.map((q) => percent(QUALITY[q].dpr)), ...THREE, keys: ['dpr'] },
  { id: 'aa', label: 'Anti-aliasing', help: 'Smooths jagged edges.', ...ON_OFF, keys: ['msaa'] },
  { id: 'shadows', label: 'Shadows', help: 'Shadows from the sun.', options: ['Off', 'Medium', 'High'], ...THREE, keys: ['shadowMap', 'shadowEvery'] },
  { id: 'clouds', label: 'Clouds', help: 'Clouds in the sky.', ...ON_OFF, keys: ['clouds'] },
  { id: 'trees', label: 'Trees', help: 'Full trees or simple ones.', ...ON_OFF, options: ['Simple', 'Detailed'], keys: ['treeModels'] },
  { id: 'detail', label: 'Detail distance', help: 'How far out rooftops, street lights and trees show.', options: ['Near', 'Medium', 'Far'], ...THREE, keys: ['propsDistance', 'treeDistance', 'dressingMid', 'dressingFar'] },
  { id: 'clutter', label: 'Street clutter', help: 'Benches, bins and hydrants on the sidewalks.', options: ['Off', 'Near', 'Far'], ...THREE, keys: ['dressingNear'] },
  { id: 'parked', label: 'Parked cars', help: 'How far out parked cars show.', options: ['Near', 'Medium', 'Far'], ...THREE, keys: ['parkedNear', 'parkedFar'] },
  { id: 'filler', label: 'City past the map', help: 'The blocks around the area you can drive.', ...ON_OFF, options: ['Light', 'Full'], keys: ['filler'] },
  { id: 'blur', label: 'Speed blur', help: 'Blur at the edges when you go fast.', ...ON_OFF, keys: ['speedBlur'] },
];

/** The picked option of each row, in GRAPHICS_ROWS order, and the tier the traffic and the cop count come from (not a setting). */
export interface Graphics {
  tier: Quality;
  picks: number[];
}

export function presetGraphics(tier: Quality): Graphics {
  return { tier, picks: GRAPHICS_ROWS.map((r) => r.presets[QUALITIES.indexOf(tier)]) };
}

/** The preset these rows match, or 'custom'. */
export function presetOf(g: Graphics): Quality | 'custom' {
  return QUALITIES.find((q) => presetGraphics(q).picks.every((p, i) => p === g.picks[i])) ?? 'custom';
}

/** One row moved by `by` options, going around at the ends. */
export function stepRow(g: Graphics, row: number, by: number): Graphics {
  const n = GRAPHICS_ROWS[row].options.length;
  const picks = g.picks.map((p, i) => (i === row ? (p + by + n) % n : p));
  const preset = presetOf({ tier: g.tier, picks });
  return { tier: preset === 'custom' ? g.tier : preset, picks };
}

/** The next preset by `by`, going around. From Custom, forward is Low and back is High. */
export function stepPreset(g: Graphics, by: number): Graphics {
  const now = presetOf(g);
  if (now === 'custom') return presetGraphics(by > 0 ? 'low' : 'high');
  const n = QUALITIES.length;
  return presetGraphics(QUALITIES[(QUALITIES.indexOf(now) + by + n) % n]);
}

/** The renderer's settings for these rows. */
export function settingsOf(g: Graphics): QualitySettings {
  const out: Record<string, unknown> = { ...QUALITY[g.tier] };
  GRAPHICS_ROWS.forEach((row, i) => {
    for (const key of row.keys) out[key] = QUALITY[row.from[g.picks[i]]][key];
  });
  return out as unknown as QualitySettings;
}

/** "Low", "Medium", "High" or "Custom". */
export function graphicsName(g: Graphics): string {
  const p = presetOf(g);
  return p.charAt(0).toUpperCase() + p.slice(1);
}

const KEY = 'drive-thru-mnl.graphics';

/** The saved rows as Graphics, or null when they aren't ones this version knows. */
export function parsePicks(tier: Quality, saved: string | null): Graphics | null {
  if (!saved) return null;
  const at = saved.split(',').map(Number);
  const ok = at.length === GRAPHICS_ROWS.length && at.every((p, i) => Number.isInteger(p) && p >= 0 && p < GRAPHICS_ROWS[i].options.length);
  return ok ? { tier, picks: at } : null;
}

/** `?q=` or the saved preset or a guess from the device (initialQuality), with the saved rows on top when they were Custom. */
export function initialGraphics(): Graphics {
  const tier = initialQuality();
  if (new URLSearchParams(window.location.search).has('q')) return presetGraphics(tier);
  try {
    return parsePicks(tier, window.localStorage.getItem(KEY)) ?? presetGraphics(tier);
  } catch {
    return presetGraphics(tier);
  }
}

export function saveGraphics(g: Graphics) {
  saveQuality(g.tier);
  try {
    if (presetOf(g) === 'custom') window.localStorage.setItem(KEY, g.picks.join(','));
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage refused: the choice lasts until the page closes.
  }
}
