import { describe, expect, it } from 'vitest';
import { GRAPHICS_ROWS, graphicsName, parsePicks, presetGraphics, presetOf, settingsOf, stepPreset, stepRow } from './graphics';
import { QUALITIES, QUALITY } from './quality';

const row = (id: string) => GRAPHICS_ROWS.findIndex((r) => r.id === id);

describe('graphics rows', () => {
  it('each preset gives exactly its tier in quality.ts', () => {
    for (const q of QUALITIES) {
      expect(settingsOf(presetGraphics(q))).toEqual(QUALITY[q]);
      expect(presetOf(presetGraphics(q))).toBe(q);
    }
  });

  it('covers every setting except traffic, which is gameplay, and what only follows the preset', () => {
    const covered = new Set(GRAPHICS_ROWS.flatMap((r) => r.keys));
    expect(Object.keys(QUALITY.low).filter((k) => !covered.has(k as never)).sort()).toEqual(['copsNear', 'streetsNear', 'traffic', 'trafficNear', 'works']);
  });

  it('turns Custom when a row changes, and back when it matches again', () => {
    const changed = stepRow(presetGraphics('medium'), row('shadows'), 1);
    expect(graphicsName(changed)).toBe('Custom');
    expect(settingsOf(changed)).toEqual({ ...QUALITY.medium, shadowMap: QUALITY.high.shadowMap, shadowEvery: QUALITY.high.shadowEvery });
    expect(presetOf(stepRow(changed, row('shadows'), -1))).toBe('medium');
  });

  it('goes around at both ends', () => {
    const g = stepRow(presetGraphics('low'), row('shadows'), -1);
    expect(g.picks[row('shadows')]).toBe(2);
    expect(stepRow(g, row('shadows'), 1).picks[row('shadows')]).toBe(0);
    expect(presetOf(stepPreset(presetGraphics('high'), 1))).toBe('low');
    expect(presetOf(stepPreset(presetGraphics('low'), -1))).toBe('high');
    const custom = stepRow(presetGraphics('medium'), row('clouds'), 1);
    expect([presetOf(stepPreset(custom, 1)), presetOf(stepPreset(custom, -1))]).toEqual(['low', 'high']);
  });

  it('reads back saved rows, and drops ones it does not know', () => {
    const g = stepRow(presetGraphics('low'), row('blur'), 1);
    expect(parsePicks('low', g.picks.join(','))).toEqual(g);
    for (const bad of [null, '', '1,2', 'a,b', g.picks.map(() => 9).join(','), `${g.picks.join(',')},0`]) expect(parsePicks('low', bad)).toBeNull();
  });
});
