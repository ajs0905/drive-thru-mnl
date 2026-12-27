/** The tablet's smaller apps: Settings (the main menu's rows), How To Play and About. */
import { useState, type ReactNode } from 'react';
import { AboutText } from '../AboutText';
import { SETTINGS_TABS, settingsRows, type SettingsState, type SettingsTab } from '../settingsRows';
import { Padlock } from './icons';
import { useArrows } from './keys';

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
  ['ESC', 'Tablet and pause'],
  ['SHIFT', 'Nitro'],
];

const APPS: [key: string, app: string][] = [
  ['P', 'LalaDrop'],
  ['C', 'KamoteCam'],
  ['B', 'Showroom'],
];
const KeyCard = ([key, what]: [string, string]) => (
  <div key={key} className="gd-card">
    <Key wide={key === 'SPACE'}>{key}</Key>
    <span className="gd-what">
      {what}
      {what === 'Nitro' && <Padlock />}
    </span>
  </div>
);

/** The touch screen's buttons, numbered: where each number goes on the little phone, and what its button does. */
const TOUCH: [x: number, y: number, what: string][] = [
  [38.5, 113, 'Steer left and right'],
  [23, 75, 'Look back'],
  [199, 90, 'Brake and reverse'],
  [256, 81, 'Gas'],
  [200, 69, 'Handbrake and drift'],
  [229, 57, 'Nitro'],
  [235, 38, 'Reset: back on the road'],
  [183, 15, 'LalaDrop, KamoteCam, Showroom'],
  [256, 9, 'Tablet, pauses the game'],
  [38, 13, 'Tap for the big map'],
];

function Controls({ touch }: { touch: boolean }) {
  return (
    <>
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
                <circle cx="38.5" cy="75" r="8" />
                <rect x="201" y="91" width="25" height="25" rx="5" />
                <rect x="231" y="80" width="25" height="36" rx="5" />
                <circle cx="214" cy="74" r="9.5" />
                <circle cx="249" cy="38" r="7" />
                <circle cx="243" cy="62" r="10.5" stroke="#3fc6f2" strokeWidth="2.2" />
                <path d="M107 116q-3 0-1-3a34 34 0 0 1 52 0q2 3-1 3z" />
              </g>
              {TOUCH.map(([x, y], i) => (
                <g key={i}>
                  <circle cx={x} cy={y} r="6.5" fill={TOUCH[i][2] === 'Nitro' ? '#1487b8' : '#1f9d55'} />
                  <text x={x} y={y + 3} textAnchor="middle" fontSize="8.5" fontWeight="900" fill="#ffffff">
                    {i + 1}
                  </text>
                </g>
              ))}
            </svg>
          </div>
          <ol>
            {TOUCH.map(([, , what]) => (
              <li key={what} className={what === 'Nitro' ? 'nitro' : ''}>
                <span>{what}</span>
                {what === 'Nitro' && <Padlock />}
              </li>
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

/** The pages after Controls: each step is a picture from the game (public/how-to-play), a title and a line or two. */
const PAGES = {
  LalaDrop: [
    ['run', 'Pick a run', 'Open LalaDrop, pick a run, then press Drive there.'],
    ['route', 'Follow the blue line', 'It shows the way on your minimap. Stop in the bay to deliver.'],
    ['cargo', 'Time and cargo', 'Deliver before the target time. Every crash damages the cargo and lowers your pay.'],
    ['violations', 'Violations', "Don't do any violations (beating the red light, counterflow and others). See the violations in KamoteCam. At 6, the cops get alerted when you deliver."],
  ],
  Pursuit: [
    ['chase', 'Getting chased', 'Break a traffic rule where a cop can see you, or go live in KamoteCam.'],
    ['alert', 'Alert Levels', 'More violations, more cops.'],
    ['cooldown', 'Getting away', 'Get out of sight to fill EVADE. Then stay hidden until COOLDOWN fills.'],
    ['bay', 'Hiding bays', 'Parking decks have green hiding bays. Stop in one and COOLDOWN fills 3x faster.'],
    ['busted', 'Busted', "Slow down near a cop or get boxed in, and the bar fills up. A full bar means you're busted and will pay the fine."],
  ],
  Cars: [['cars', 'Buy more cars', 'You start with MNL 01. Buy the rest in the Showroom with the money you earn.']],
} as const;
const TABS = ['Controls', 'LalaDrop', 'Pursuit', 'Cars'] as const;

function Steps({ page }: { page: keyof typeof PAGES }) {
  const [at, setAt] = useState(0);
  const steps = PAGES[page];
  const last = steps.length - 1;
  const [img, title, text] = steps[at];
  const go = (by: number) => setAt((i) => Math.min(last, Math.max(0, i + by)));
  useArrows('horizontal', go);
  return (
    <div className="gd-steps">
      <img src={`${import.meta.env.BASE_URL}how-to-play/${img}.webp`} width="320" height="180" alt="" />
      <div>
        {last > 0 && (
          <small>
            {at + 1} of {last + 1}
          </small>
        )}
        <b>{title}</b>
        <p>{text}</p>
        {last > 0 && (
          <nav>
            <button type="button" aria-label="Previous" disabled={at === 0} onClick={() => go(-1)}>
              <Arrow d="M15 4l-8 8 8 8" />
            </button>
            <button type="button" aria-label="Next" disabled={at === last} onClick={() => go(1)}>
              <Arrow d="M9 4l8 8-8 8" />
            </button>
            {steps.map(([key], i) => (
              <i key={key} className={i === at ? 'on' : ''} />
            ))}
          </nav>
        )}
      </div>
    </div>
  );
}

export function GuideApp({ touch }: { touch: boolean }) {
  const [tab, setTab] = useState<(typeof TABS)[number]>('Controls');
  return (
    <>
      <Bar title="How To Play" />
      <div className="gd-tabs" role="tablist">
        {TABS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={t === tab} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      {tab === 'Controls' ? <Controls touch={touch} /> : <Steps key={tab} page={tab} />}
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
