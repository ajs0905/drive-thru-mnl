/** The tablet's smaller apps: Settings (the main menu's rows), How To Play and About. */
import { useState, type ReactNode } from 'react';
import { AboutText } from '../AboutText';
import { SETTINGS_TABS, settingsRows, type SettingsState, type SettingsTab } from '../settingsRows';

function Bar({ title, note }: { title: string; note?: string }) {
  return (
    <header className="tb-bar">
      <b>{title}</b>
      <span className="tb-note">{note}</span>
    </header>
  );
}

const Arrow = ({ d }: { d: string }) => (
  <svg width="11" height="11" viewBox="0 0 24 24" aria-hidden="true">
    <path d={d} fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="square" />
  </svg>
);

export function SettingsApp({ settings }: { settings: SettingsState }) {
  const [tab, setTab] = useState<SettingsTab>('graphics');
  const [focus, setFocus] = useState(0);
  const rows = settingsRows(tab, settings);
  return (
    <>
      <Bar title="Settings" />
      <div className="st">
        <div className="st-tabs" role="tablist">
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
        <div className="st-rows">
          {rows.map((r, i) => (
            <div key={r.label} className={i === focus ? 'on' : ''} onMouseEnter={() => setFocus(i)} onClick={() => setFocus(i)} onFocus={() => setFocus(i)}>
              <span>{r.label}</span>
              <button type="button" aria-label={`Previous: ${r.label}`} onClick={() => r.step(-1)}>
                <Arrow d="M15 4l-8 8 8 8" />
              </button>
              <b aria-live="polite">{r.value}</b>
              <button type="button" aria-label={`Next: ${r.label}`} onClick={() => r.step(1)}>
                <Arrow d="M9 4l8 8-8 8" />
              </button>
            </div>
          ))}
        </div>
        <span className="st-help">{rows[focus].help}</span>
      </div>
    </>
  );
}

const Key = ({ wide, children }: { wide?: boolean; children?: ReactNode }) => <kbd className={wide ? 'wide' : ''}>{children}</kbd>;
const Tip = ({ d }: { d: string }) => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
    <path d={d} fill="currentColor" />
  </svg>
);

const KEYS: [key: string, what: string][] = [
  ['SPACE', 'Handbrake and drift'],
  ['L', 'Look back'],
  ['R', 'Reset the car'],
  ['M', 'Big map'],
  ['ESC', 'Tablet, pauses the game'],
];

const APPS: [key: string, app: string][] = [
  ['P', 'LalaDrop'],
  ['C', 'KamoteCam'],
  ['B', 'Showroom'],
];
const KeyCard = ([key, what]: [string, string]) => (
  <div key={key} className={key === 'ESC' ? 'gd-card two' : 'gd-card'}>
    <Key wide={key === 'SPACE'}>{key}</Key>
    <span>{what}</span>
  </div>
);

/** The touch screen's buttons, numbered: where each number goes on the little phone, and what its button does. */
const TOUCH: [x: number, y: number, what: string][] = [
  [38, 78, 'Steer left and right'],
  [186, 88, 'RESET: back on the road'],
  [209, 81, 'Brake and reverse'],
  [250, 90, 'Gas'],
  [250, 62, 'BACK: look back'],
  [205, 43, 'Handbrake and drift'],
  [183, 15, 'LalaDrop, KamoteCam, Showroom'],
  [246, 30, 'Tablet, pauses the game'],
  [38, 13, 'Minimap: tap for the big map'],
];

export function GuideApp({ touch }: { touch: boolean }) {
  return (
    <>
      <Bar title="How To Play" note={touch ? 'Touch controls' : 'Keyboard'} />
      {touch ? (
        <div className="gd-touch">
          <div className="gd-card">
            <svg width="264" height="124" viewBox="0 0 264 124" role="img" aria-label="The touch controls on the screen, numbered">
              <rect x="1" y="1" width="262" height="122" rx="12" fill="#2b313b" stroke="#15202b" strokeWidth="2" />
              <rect x="104" y="7" width="56" height="13" rx="3" fill="#0b6b3a" />
              <g fill="none" stroke="#ffffff" strokeWidth="1.6">
                <rect x="9" y="8" width="34" height="34" rx="6" />
                <circle cx="196" cy="15" r="5" />
                <circle cx="209" cy="15" r="5" />
                <circle cx="222" cy="15" r="5" />
                <rect x="236" y="9" width="19" height="12" rx="2.5" />
                <circle cx="25" cy="98" r="11" />
                <circle cx="52" cy="98" r="11" />
                <circle cx="186" cy="103" r="8" />
                <rect x="199" y="92" width="20" height="20" rx="4" />
                <rect x="226" y="80" width="18" height="32" rx="4" />
                <circle cx="235" cy="64" r="8" />
                <circle cx="220" cy="43" r="8" />
              </g>
              {TOUCH.map(([x, y], i) => (
                <g key={i}>
                  <circle cx={x} cy={y} r="6.5" fill="#1f9d55" />
                  <text x={x} y={y + 3} textAnchor="middle" fontSize="8.5" fontWeight="900" fill="#ffffff">
                    {i + 1}
                  </text>
                </g>
              ))}
            </svg>
          </div>
          <ol>
            {TOUCH.map(([, , what]) => (
              <li key={what}>{what}</li>
            ))}
          </ol>
        </div>
      ) : (
        <div className="gd-keys">
          <div className="gd-card">
            <span className="gd-both">
              <span className="gd-cross">
                <Key>W</Key>
                <Key>A</Key>
                <Key>S</Key>
                <Key>D</Key>
              </span>
              <small>or</small>
              <span className="gd-cross">
                <Key>
                  <Tip d="M5 1 9 7H1z" />
                </Key>
                <Key>
                  <Tip d="M1 5 7 1v8z" />
                </Key>
                <Key>
                  <Tip d="M5 9 1 3h8z" />
                </Key>
                <Key>
                  <Tip d="M9 5 3 1v8z" />
                </Key>
              </span>
            </span>
            <span>Gas, brake, reverse and steer</span>
          </div>
          {KEYS.slice(0, 3).map(KeyCard)}
          <div className="gd-card">
            <span className="gd-apps">
              {APPS.map(([key, app]) => (
                <span key={key}>
                  <Key>{key}</Key>
                  {app}
                </span>
              ))}
            </span>
            <span>Open the tablet on an app</span>
          </div>
          {KEYS.slice(3).map(KeyCard)}
        </div>
      )}
    </>
  );
}

export function AboutApp() {
  return (
    <>
      <Bar title="About" note="How it's built" />
      <div className="ab">
        <div className="gd-card">
          <AboutText />
        </div>
      </div>
    </>
  );
}
