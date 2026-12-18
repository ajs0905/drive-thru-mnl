/**
 * The loading screen after PLAY: the dark BGC map, the logo, and at the bottom right the
 * percent, a short bar and the step in progress (drive.ts). Once it's full the bar makes
 * way for what starts the drive: a key, a click or a tap. A phone or tablet held upright is
 * asked to turn sideways first. MenuLoading is the same screen on the way back to the menu.
 */
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { LOADING_MAP, LOGO } from './backdrop';
import { BACK } from './drive';

/** How long the full bar stays and slides away (ms, menu.css `.load-status.full`). */
const FULL = 620;

function Backdrop({ children }: { children: ReactNode }) {
  return (
    <>
      <img className="load-map" src={LOADING_MAP} alt="" draggable={false} />
      <img className="load-logo" src={LOGO} alt="Drive Thru MNL: No Traffic Edition?" draggable={false} />
      {children}
      <span className="load-credit">Map data © OpenStreetMap contributors</span>
    </>
  );
}

export function LoadScreen({ done, text, ready, turn, leaving, touch, onGo }: { done: number; text: string; /** Everything is loaded. */ ready: boolean; /** Held upright: asked to turn it, and after a while offered a way on without (rotation lock). */ turn: 'ask' | 'help' | null; /** Clearing off the drive. */ leaving: boolean; touch: boolean; onGo: () => void }) {
  // The full bar is gone: the line that starts the drive is up.
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!ready) return;
    const t = setTimeout(() => setAsking(true), FULL);
    return () => clearTimeout(t);
  }, [ready]);
  const canGo = asking && turn !== 'ask';
  const go = useEffectEvent(onGo);
  useEffect(() => {
    if (!canGo) return;
    const onKey = (e: KeyboardEvent) => {
      // Any key but the browser's own (F5, F11, F12...), and not one still held from before.
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat || /^F\d+$/.test(e.key)) return;
      e.preventDefault();
      go();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canGo]);
  return (
    <div className={`load${canGo ? ' ready' : ''}${leaving ? ' leaving' : ''}`} onClick={canGo ? onGo : undefined}>
      <Backdrop>
        {!asking && (
          <div className={ready ? 'load-status full' : 'load-status'} role="progressbar" aria-label={text} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(done * 100)}>
            <b>{Math.round(done * 100)}%</b>
            <span className="load-bar">
              <i style={{ width: `${(done * 100).toFixed(1)}%` }} />
            </span>
            <span className="load-step">{text}</span>
          </div>
        )}
        {asking && turn && (
          <div className="load-turn" role="status">
            <svg viewBox="0 0 52 52" aria-hidden="true">
              <rect x="13" y="4" width="26" height="44" rx="4" fill="#15171a" stroke="#fff" strokeWidth="3.5" />
              <rect x="21" y="41" width="10" height="3" rx="1.5" fill="#fff" />
            </svg>
            <span>TURN YOUR {window.innerWidth < 600 ? 'PHONE' : 'TABLET'} SIDEWAYS</span>
            <small>{turn === 'help' ? 'ROTATION LOCK ON? TAP HERE' : ''}</small>
          </div>
        )}
        {asking && !turn && (
          <button type="button" className="load-go">
            <span>{touch ? 'TAP ANYWHERE TO CONTINUE' : 'PRESS ANY KEY TO CONTINUE'}</span>
          </button>
        )}
      </Backdrop>
    </div>
  );
}

/** From the drive back to the main menu (App.tsx `goToMenu`): the drive is put away under it. */
export function MenuLoading({ leaving }: { leaving: boolean }) {
  return (
    <div className={leaving ? 'load back leaving' : 'load back'}>
      <Backdrop>
        <div className="load-status" role="status">
          <span className="load-bar">
            <i style={{ animationDuration: `${BACK.run}ms` }} />
          </span>
          <span className="load-step">Going back to the main menu</span>
        </div>
      </Backdrop>
    </div>
  );
}
