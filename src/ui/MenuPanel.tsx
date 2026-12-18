/**
 * The full pages behind the main menu's SETTINGS and HOW IT'S BUILT (Settings opens from
 * the pause menu too). Settings is one line per row with the value between two arrows, and
 * one line of help at the bottom for the row in focus.
 */
import { useState, type ReactNode } from 'react';
import { GRAPHICS_ROWS, graphicsName, stepPreset, stepRow, type Graphics } from '../scene/graphics';
import { cityCounts } from './drive';
import { APP_VERSION } from './version';

const REPO_URL = 'https://github.com/ajs0905/drive-thru-mnl';

function Arrow({ left = false }: { left?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={left ? 'M15 4l-8 8 8 8' : 'M9 4l8 8-8 8'} />
    </svg>
  );
}

function Page({ title, closing, onClose, children }: { title: string; closing: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <div className={closing ? 'page out' : 'page'} role="dialog" aria-modal="true" aria-label={title}>
      <div className="page-in">
        <button type="button" className="page-back" onClick={onClose}>
          <Arrow left />
          BACK
        </button>
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

interface Row {
  label: string;
  help: string;
  value: string;
  step: (by: number) => void;
}

export function SettingsPage({
  graphics,
  onGraphics,
  stats,
  onStats,
  reduceFlashing,
  onReduceFlashing,
  closing,
  onClose,
}: {
  graphics: Graphics;
  onGraphics: (g: Graphics) => void;
  stats: boolean;
  onStats: (on: boolean) => void;
  reduceFlashing: boolean;
  onReduceFlashing: (on: boolean) => void;
  closing: boolean;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'graphics' | 'display'>('graphics');
  const [focus, setFocus] = useState(0);
  const onOff = (on: boolean) => (on ? 'On' : 'Off');
  const rows: Row[] =
    tab === 'graphics'
      ? [
          { label: 'Preset', help: 'Sets every row below. Change any row and it turns Custom.', value: graphicsName(graphics), step: (by) => onGraphics(stepPreset(graphics, by)) },
          ...GRAPHICS_ROWS.map((r, i) => ({ label: r.label, help: r.help, value: r.options[graphics.picks[i]], step: (by: number) => onGraphics(stepRow(graphics, i, by)) })),
        ]
      : [
          { label: 'Show FPS', help: 'A small counter in the corner.', value: onOff(stats), step: () => onStats(!stats) },
          { label: 'Reduce flashing', help: 'Steady police lights, and no blinking after a reset.', value: onOff(reduceFlashing), step: () => onReduceFlashing(!reduceFlashing) },
        ];
  return (
    <Page title="SETTINGS" closing={closing} onClose={onClose}>
      <div className="page-tabs" role="tablist">
        {(['graphics', 'display'] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={t === tab}
            onClick={() => {
              setTab(t);
              setFocus(0);
            }}
          >
            {t.toUpperCase()}
          </button>
        ))}
      </div>
      <div className="page-rows">
        {rows.map((r, i) => (
          <div key={r.label} className={i === focus ? 'page-row on' : 'page-row'} onMouseEnter={() => setFocus(i)} onClick={() => setFocus(i)} onFocus={() => setFocus(i)}>
            <span>{r.label}</span>
            <button type="button" aria-label={`Previous: ${r.label}`} onClick={() => r.step(-1)}>
              <Arrow left />
            </button>
            <b aria-live="polite">{r.value}</b>
            <button type="button" aria-label={`Next: ${r.label}`} onClick={() => r.step(1)}>
              <Arrow />
            </button>
          </div>
        ))}
      </div>
      <p className="page-help">{rows[focus].help}</p>
    </Page>
  );
}

export function AboutPage({ closing, onClose }: { closing: boolean; onClose: () => void }) {
  return (
    <Page title="HOW IT'S BUILT" closing={closing} onClose={onClose}>
      <div className="page-text">
        <p>Every street, building and flyover here comes from OpenStreetMap.</p>
        <p>A pipeline turns the map data into a city you can drive. It fills in missing building heights, lifts the flyovers, paves the junctions and puts up the signs.</p>
        <p>
          <b>BGC, Taguig. {cityCounts()}.</b>
        </p>
        <p>
          Source code:{' '}
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            github.com/ajs0905/drive-thru-mnl
          </a>
        </p>
      </div>
      <p className="page-help dim">
        Map data ©{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          OpenStreetMap contributors
        </a>
        <br />v{APP_VERSION}
      </p>
    </Page>
  );
}
