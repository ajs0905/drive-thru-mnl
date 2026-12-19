/**
 * The tablet: what pausing opens, in place of a pause menu. It's picked up over the
 * stopped game, wakes to its lock screen and opens on the home screen, with the game's
 * modes, cars and settings as apps (LalaDrop, KamoteCam, Showroom, Settings, How To Play,
 * About). The HUD's app buttons and keys open it straight on an app. Putting it down goes
 * back to driving.
 *
 * It has one fixed size (600 x 316) scaled to fit, the same on a phone and a PC.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { CARS } from '../../game/cars';
import type { GameSession } from '../../game/session';
import type { MapViewData } from '../../geometry/mapView';
import type { SettingsState } from '../settingsRows';
import type { Trip } from '../trip';
import { Home } from './Home';
import { AppIcon, AppMark, Padlock, type AppId } from './icons';
import { KamoteCam } from './KamoteCam';
import { LalaDrop } from './LalaDrop';
import { Showroom } from './Showroom';
import { AboutApp, GuideApp, SettingsApp } from './SmallApps';
import { dropFor, ICON_AT, PICK_UP, PUT_DOWN, tabletScale } from './size';
import './tablet.css';

/** How long the lock screen takes to slide away (ms), an app to close, and each app's opening to play out. */
const UNLOCK = 240;
const APP_CLOSE = 280;
const INTRO: Record<AppId, number> = { laladrop: 2080, kamotecam: 1600, showroom: 1620, settings: 1500, guide: 1500, about: 1500 };
/** The tablet coming up straight on an app: its opening starts this long into the pick-up (ms). */
const DIRECT = 160;
/** The key that puts the tablet down again from the app it opens (App.tsx APP_KEYS). */
const APP_KEY: Partial<Record<AppId, string>> = { laladrop: 'KeyP', kamotecam: 'KeyC', showroom: 'KeyB' };

const BASE = import.meta.env.BASE_URL;
const WALLPAPER = `${BASE}tablet-wallpaper.webp`;
// Decoded ahead (this file loads with the drive), so the tablet's first time up doesn't wait for its pictures.
const pictures = [WALLPAPER, ...CARS.flatMap((c) => [`${BASE}${c.picture}`, `${BASE}models/cars/${c.id}-showroom.png`])].map((src) => {
  const image = new Image();
  image.src = src;
  return { image, ready: image.decode().catch(() => undefined) };
});

export interface TabletProps {
  game: GameSession;
  view: MapViewData;
  touch: boolean;
  /** What it opens on: the lock and home screens, or an app at once (How To Play on the first drive). */
  start: 'home' | AppId;
  settings: SettingsState;
  /** It's down again: back to driving. */
  onClose: () => void;
  onTrip: (trip: Trip) => void;
  /** Puts the car back on the road (phones have no reset key). */
  onReset: () => void;
  /** Back to the main menu. */
  onQuit: () => void;
}

export default function Tablet({ game, view, touch, start: asked, settings, onClose, onTrip, onReset, onQuit }: TabletProps) {
  useSyncExternalStore(game.subscribe, game.getVersion);
  // In a chase it only pauses the game: it stays on its lock screen, whatever it was opened on.
  const locked = game.chase !== null;
  const start = locked ? 'home' : asked;
  // Still below the screen while it's made and first drawn, so that doesn't eat into the pick-up; then up, and down again.
  const [move, setMove] = useState<'wait' | 'up' | 'down'>('wait');
  const down = move === 'down';
  const [boot, setBoot] = useState<'lock' | 'unlock' | 'on'>(start === 'home' ? 'lock' : 'on');
  const [app, setApp] = useState<AppId | null>(start === 'home' ? null : start);
  const [closing, setClosing] = useState(false);
  // An app's opening playing. `held`: the tablet is still coming up with it.
  const [intro, setIntro] = useState(start !== 'home');
  const [direct, setDirect] = useState(start !== 'home');
  const [held, setHeld] = useState(start !== 'home');
  const [power, setPower] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const later = useCallback((fn: () => void, ms: number) => void timers.current.push(setTimeout(fn, ms)), []);
  const introTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const scrim = useRef<HTMLDivElement>(null);
  const appEl = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ scale: 1, drop: 600 });

  useLayoutEffect(() => {
    const el = scrim.current;
    if (!el) return;
    // The app's own size, whichever way it's turned.
    const fit = () => {
      const scale = tabletScale(el.offsetWidth, el.offsetHeight);
      setSize({ scale, drop: dropFor(el.offsetHeight, scale) });
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 5000);
    return () => clearInterval(t);
  }, []);

  // Picked up once it's been drawn and its wallpaper is decoded.
  useEffect(() => {
    const pending = timers.current;
    let frame = 0;
    let gone = false;
    void pictures[0].ready.then(() => {
      if (gone) return;
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => setMove((m) => (m === 'wait' ? 'up' : m)));
      });
    });
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      pending.forEach(clearTimeout);
      clearTimeout(introTimer.current);
    };
  }, []);
  useEffect(() => {
    if (move !== 'up' || start === 'home') return;
    const t = setTimeout(() => setHeld(false), DIRECT);
    introTimer.current = setTimeout(() => setIntro(false), DIRECT + INTRO[start]);
    return () => {
      clearTimeout(t);
      clearTimeout(introTimer.current);
    };
  }, [move, start]);
  const unlock = useCallback(() => {
    if (locked) return;
    setBoot((b) => (b === 'lock' ? 'unlock' : b));
    later(() => setBoot((b) => (b === 'unlock' ? 'on' : b)), UNLOCK);
  }, [later, locked]);

  /** Puts the tablet down, then does what it was put down for. */
  const putDown = useCallback(
    (then?: () => void) => {
      if (down) return;
      setMove('down');
      later(() => {
        onClose();
        then?.();
      }, PUT_DOWN);
    },
    [down, later, onClose],
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (e.code === 'Escape') {
        if (power) setPower(false);
        else putDown();
      } else if (power) return;
      else if (boot === 'lock') {
        // "Press any key to open", but not the browser's own ones (F5, F11, F12...).
        if (/^F\d+$/.test(e.key)) return;
        e.preventDefault();
        unlock();
      } else if (app && APP_KEY[app] === e.code) putDown();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [power, putDown, boot, unlock, app]);

  const open = (id: AppId) => {
    if (app) return;
    setApp(id);
    setDirect(false);
    setIntro(true);
    introTimer.current = setTimeout(() => setIntro(false), INTRO[id]);
  };
  const home = () => {
    if (closing) return;
    if (!app) return putDown();
    // Closed while it's still opening: its opening stops where it is and goes back with it, from the size it had.
    clearTimeout(introTimer.current);
    if (appEl.current) appEl.current.style.setProperty('--from', getComputedStyle(appEl.current).transform);
    setClosing(true);
    later(() => {
      setIntro(false);
      setApp(null);
      setClosing(false);
    }, APP_CLOSE);
  };
  const checkpoint = () => putDown(() => game.toCheckpoint());
  const abandon = () => game.abandon();
  const trip = (t: Trip) => putDown(() => onTrip(t));
  const at = app ? ICON_AT[app] : [0, 0];
  const time = `${now.getHours() % 12 || 12}:${String(now.getMinutes()).padStart(2, '0')}`;

  return (
    <div ref={scrim} className={`tb ${move}${settings.dark ? ' dark' : ''}`} role="dialog" aria-modal="true" aria-label="Tablet: the game is paused">
      <div className="tb-dim" />
      <div className="tb-scale" style={{ transform: `scale(${size.scale})`, '--drop': `${size.drop}px`, '--pick-up': `${PICK_UP}ms`, '--put-down': `${PUT_DOWN}ms` } as CSSProperties}>
        <div className="tb-lift">
          <div className="tb-body">
            <i className="tb-camera" />
            {/* Locked in a chase, so there's no leaving to get out of one. */}
            <button type="button" className="tb-power" disabled={locked} aria-label={locked ? 'Main menu (locked in a chase)' : 'Power: back to the main menu'} onClick={() => setPower(true)}>
              <i />
              {locked ? (
                <Padlock size={8} />
              ) : (
                <svg width="6.8" height="6.8" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 2.5v9M6.2 6.2a8.5 8.5 0 1 0 11.6 0" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" />
                </svg>
              )}
              <span className="caps">MAIN MENU</span>
            </button>
            <button type="button" className="tb-home" aria-label={app ? 'Home' : 'Put the tablet down'} onClick={home}>
              <i />
              {app ? 'HOME' : 'DRIVE'}
            </button>
            <div className="tb-screen">
              <div className="tb-desk">
                <img className="tb-wall" src={WALLPAPER} alt="" draggable={false} />
                <div inert={(app !== null && !closing) || boot === 'lock'} className={`tb-front ${boot}`}>
                  <Home game={game} touch={touch} onReset={() => putDown(onReset)} onOpen={open} onCheckpoint={checkpoint} onAbandon={abandon} />
                </div>
              </div>
              {app && (
                <div ref={appEl} className={`tb-app${intro ? ' opening' : ''}${direct ? ' direct' : ''}${held ? ' held' : ''}${closing ? ' closing' : ''}`} style={{ transformOrigin: `${at[0]}px ${at[1]}px` }}>
                  {app === 'laladrop' && <LalaDrop game={game} view={view} touch={touch} dark={settings.dark} onTrip={trip} onCheckpoint={checkpoint} onAbandon={abandon} />}
                  {app === 'kamotecam' && <KamoteCam game={game} view={view} touch={touch} onChase={() => putDown(() => game.startChase())} onAbandon={abandon} />}
                  {app === 'showroom' && <Showroom game={game} onTrip={trip} />}
                  {app === 'settings' && <SettingsApp settings={settings} />}
                  {app === 'guide' && <GuideApp touch={touch} />}
                  {app === 'about' && <AboutApp />}
                  {intro && <Intro app={app} />}
                </div>
              )}
              <StatusBar className={app && !closing ? 'tb-status in-app' : 'tb-status'} time={time} />
              {boot !== 'on' && (
                <button type="button" className={boot === 'unlock' ? 'tb-lock away' : 'tb-lock'} disabled={locked} aria-label={locked ? 'Locked in a chase' : 'Unlock'} onClick={unlock}>
                  <img className="tb-wall" src={WALLPAPER} alt="" draggable={false} />
                  <StatusBar className="tb-status" time="" />
                  <b>{time}</b>
                  <span>{now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</span>
                  <span className="tb-ping">
                    <AppIcon app="laladrop" size={24} />
                    <span>
                      <b>LalaDrop</b>
                      {game.runs.length} runs open near you.
                    </span>
                    <small>now</small>
                  </span>
                  <span className="tb-fill" />
                  <small>{locked ? 'Focus on getting away first before using the tablet!' : touch ? 'Tap to open' : 'Click or press any key to open'}</small>
                  {!locked && <i />}
                </button>
              )}
              {start === 'home' && <div className="tb-black" />}
              {power && (
                <div className="tb-scrim">
                  <div className="tb-ask" role="alertdialog" aria-label="Power off?">
                    <b>Power off?</b>
                    <span>Leave the drive and go back to the main menu.</span>
                    <div>
                      <button type="button" className="tb-btn" onClick={() => setPower(false)}>
                        Cancel
                      </button>
                      <button type="button" className="tb-btn off" onClick={onQuit}>
                        Main menu
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      <button type="button" className="tb-resume" aria-label={start === 'guide' ? 'Start driving' : 'Resume driving'} onClick={() => putDown()}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M5 5l14 14M19 5L5 19" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" />
        </svg>
        {touch ? <span>{start === 'guide' ? 'DRIVE' : 'RESUME'}</span> : <kbd>ESC</kbd>}
      </button>
    </div>
  );
}

function StatusBar({ className, time }: { className: string; time: string }) {
  return (
    <div className={className} aria-hidden="true">
      <span className="caps">{time}</span>
      <svg width="14" height="12" viewBox="0 0.65 14 12">
        <path d="M1.2 4.6a8.4 8.4 0 0 1 11.6 0 M3.4 6.9a5.3 5.3 0 0 1 7.2 0" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        <circle cx="7" cy="9.3" r="1.35" fill="currentColor" />
      </svg>
      <svg width="22" height="12" viewBox="0 0 22 12">
        <rect x="0.65" y="1.9" width="18" height="8.2" rx="2.2" fill="none" stroke="currentColor" strokeWidth="1.3" opacity="0.55" />
        <rect x="2.3" y="3.5" width="12" height="5" rx="1" fill="currentColor" />
        <rect x="19.6" y="4.4" width="1.7" height="3.2" rx="0.85" fill="currentColor" opacity="0.55" />
      </svg>
    </div>
  );
}

/** Each app's own opening, over it while it grows out of its icon. */
function Intro({ app }: { app: AppId }) {
  if (app === 'laladrop')
    return (
      <div className="in in-ld" aria-hidden="true">
        <i className="paint" />
        <b>LalaDrop</b>
        <span className="parcel">
          <AppMark app="laladrop" color="#1f9d55" size={30} />
        </span>
      </div>
    );
  if (app === 'kamotecam')
    return (
      <div className="in in-kc" aria-hidden="true">
        <i className="corner a" />
        <i className="corner b" />
        <i className="corner c" />
        <i className="corner d" />
        <span>
          <i className="kc-dot" />
          KamoteCam
        </span>
      </div>
    );
  if (app === 'showroom')
    return (
      <div className="in in-sr" aria-hidden="true">
        <span>
          {Array.from({ length: 15 }, (_, i) => (
            <i key={i} />
          ))}
        </span>
        <b>SHOWROOM</b>
      </div>
    );
  const [tile, mark] = { settings: ['#5b6673', '#fff'], guide: ['#c98a00', '#fff'], about: ['#ffffff', '#2563eb'] }[app];
  return (
    <div className="in in-mark" style={{ '--intro': tile } as CSSProperties} aria-hidden="true">
      <AppMark app={app} color={mark} size={42} />
    </div>
  );
}
