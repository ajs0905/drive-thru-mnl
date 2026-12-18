/**
 * The main menu: the photo with the logo over the car, three leaning words at the bottom
 * right, and the map credit, quality and version at the bottom. Nothing loads behind it:
 * PLAY opens the loading screen (LoadScreen.tsx), which downloads the map.
 *
 * A picked word grows and turns yellow. With a mouse or keys, hovering or focusing picks
 * and a click opens; on a touch screen the first tap picks and the second one opens.
 */
import { useState } from 'react';
import { BACKDROP, BACKDROP_PORTRAIT, LOGO, PORTRAIT_QUERY } from './backdrop';
import { APP_VERSION } from './version';

type Item = 'play' | 'settings' | 'about';

/** The words, and how wide each one's drawing is at 64 px (the font's own width plus the outline). */
const ITEMS: { id: Item; label: string; width: number }[] = [
  { id: 'play', label: 'PLAY', width: 197 },
  { id: 'settings', label: 'SETTINGS', width: 351 },
  { id: 'about', label: "HOW IT'S BUILT", width: 557 },
];

export function Menu({ touch, quality, onPlay, onSettings, onAbout }: { touch: boolean; quality: string; onPlay: () => void; onSettings: () => void; onAbout: () => void }) {
  const [picked, setPicked] = useState<Item | null>(null);
  const open = { play: onPlay, settings: onSettings, about: onAbout };
  return (
    <div className="menu">
      <div className="menu-photo">
        <picture>
          <source media={PORTRAIT_QUERY} srcSet={BACKDROP_PORTRAIT} />
          <img src={BACKDROP} alt="" draggable={false} fetchPriority="high" />
        </picture>
        <img className="menu-logo" src={LOGO} alt="Drive Thru MNL: No Traffic Edition?" draggable={false} />
      </div>
      <nav className="menu-items" aria-label="Main menu">
        {ITEMS.map(({ id, label, width }) => (
          <div key={id} className={id === picked ? 'menu-item on' : 'menu-item'}>
            <button
              type="button"
              aria-label={label}
              onClick={() => (touch && picked !== id ? setPicked(id) : open[id]())}
              onMouseEnter={touch ? undefined : () => setPicked(id)}
              onMouseLeave={touch ? undefined : () => setPicked(null)}
              onFocus={touch ? undefined : () => setPicked(id)}
              onBlur={touch ? undefined : () => setPicked(null)}
            >
              <svg viewBox={`0 0 ${width} 64`} style={{ aspectRatio: `${width} / 64` }} aria-hidden="true">
                <text className="edge" x="11" y="56.48" textLength={width - 16}>
                  {label}
                </text>
                <text x="8" y="52.48" textLength={width - 16}>
                  {label}
                </text>
              </svg>
            </button>
          </div>
        ))}
      </nav>
      <div className="menu-foot">
        <span>
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
            © OpenStreetMap contributors
          </a>
          <span>{quality} quality</span>
        </span>
        <span>v{APP_VERSION}</span>
      </div>
    </div>
  );
}
