/** The rows of Settings, the same on the main menu's page and in the tablet's app: what each one is called, what it's set to, and stepping it. */
import { stepTime, TIME_NAMES, type TimeSetting } from '../scene/timeOfDay';
import { GRAPHICS_ROWS, graphicsName, stepPreset, stepRow, type Graphics } from '../scene/graphics';

export interface SettingsState {
  graphics: Graphics;
  onGraphics: (g: Graphics) => void;
  dark: boolean;
  onDark: (on: boolean) => void;
  stats: boolean;
  onStats: (on: boolean) => void;
  time: TimeSetting;
  onTime: (time: TimeSetting) => void;
}

export type SettingsTab = 'graphics' | 'display';
export const SETTINGS_TABS: SettingsTab[] = ['graphics', 'display'];

export interface SettingsRow {
  label: string;
  help: string;
  value: string;
  step: (by: number) => void;
}

export function settingsRows(tab: SettingsTab, s: SettingsState): SettingsRow[] {
  if (tab === 'graphics')
    return [
      { label: 'Preset', help: 'Sets every row below. Change any row and it turns Custom.', value: graphicsName(s.graphics), step: (by) => s.onGraphics(stepPreset(s.graphics, by)) },
      ...GRAPHICS_ROWS.map((r, i) => ({ label: r.label, help: r.help, value: r.options[s.graphics.picks[i]], step: (by: number) => s.onGraphics(stepRow(s.graphics, i, by)) })),
    ];
  const flip = (label: string, help: string, on: boolean, set: (on: boolean) => void): SettingsRow => ({ label, help, value: on ? 'On' : 'Off', step: () => set(!on) });
  return [
    { label: 'Time of day', help: 'Auto goes from day to sunset to night as you drive.', value: TIME_NAMES[s.time], step: (by) => s.onTime(stepTime(s.time, by)) },
    flip('Dark mode', 'For the apps on the tablet.', s.dark, s.onDark),
    flip('Show FPS', 'A small counter in the corner.', s.stats, s.onStats),
  ];
}
