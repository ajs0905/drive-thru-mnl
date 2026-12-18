/**
 * The loading screen after PLAY: the dark BGC map, the logo, and at the bottom right the
 * percent, a short bar and the step in progress (drive.ts). A phone or tablet held upright
 * is then asked to turn sideways before the drive starts.
 */
import { LOADING_MAP, LOGO } from './backdrop';

export function LoadScreen({ done, text, turn, onGo }: { done: number; text: string; /** Everything is ready and the device is still upright. */ turn: 'phone' | 'tablet' | null; onGo: () => void }) {
  return (
    <div className="load" onPointerDown={turn ? onGo : undefined}>
      <img className="load-map" src={LOADING_MAP} alt="" draggable={false} />
      <img className="load-logo" src={LOGO} alt="Drive Thru MNL: No Traffic Edition?" draggable={false} />
      {turn ? (
        <div className="load-turn" role="status">
          <svg viewBox="0 0 52 52" aria-hidden="true">
            <rect x="13" y="4" width="26" height="44" rx="4" fill="#15171a" stroke="#fff" strokeWidth="3.5" />
            <rect x="21" y="41" width="10" height="3" rx="1.5" fill="#fff" />
          </svg>
          <span>TURN YOUR {turn.toUpperCase()} SIDEWAYS</span>
        </div>
      ) : (
        <div className="load-status" role="progressbar" aria-label={text} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(done * 100)}>
          <b>{Math.round(done * 100)}%</b>
          <span className="load-bar">
            <i style={{ width: `${(done * 100).toFixed(1)}%` }} />
          </span>
          <span className="load-step">{text}</span>
        </div>
      )}
      <span className="load-credit">Map data © OpenStreetMap contributors</span>
    </div>
  );
}
