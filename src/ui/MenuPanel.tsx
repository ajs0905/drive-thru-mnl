/**
 * The full pages behind the main menu's SETTINGS and HOW IT'S BUILT. Settings is one line per row with the value between two arrows, and
 * one line of help at the bottom for the row in focus.
 */
import { useState, type ReactNode } from 'react';
import { SETTINGS_TABS, settingsRows, type SettingsState, type SettingsTab } from './settingsRows';
import { AboutText } from './AboutText';
import { APP_VERSION } from './version';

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

export function SettingsPage({ settings, closing, onClose }: { settings: SettingsState; closing: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<SettingsTab>('graphics');
  const [focus, setFocus] = useState(0);
  const rows = settingsRows(tab, settings);
  return (
    <Page title="SETTINGS" closing={closing} onClose={onClose}>
      <div className="page-tabs" role="tablist">
        {SETTINGS_TABS.map((t) => (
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
        <AboutText />
      </div>
      <p className="page-help dim">
        Map data ©{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          OpenStreetMap contributors
        </a>
        <br />
        Ground heights produced using Copernicus WorldDEM-90 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved
        <br />v{APP_VERSION}
      </p>
    </Page>
  );
}
