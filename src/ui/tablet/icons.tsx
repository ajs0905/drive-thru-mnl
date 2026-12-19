/**
 * The tablet's icons: the apps' and the delivery types'. Each is a colored tile with a
 * white mark on a 24 unit grid; `cut` parts are drawn in the tile's color, and parts with
 * a width are strokes. Colors are spelled out (see ui/icons.tsx).
 */
import type { CargoType } from '../../game/events';

export type AppId = 'laladrop' | 'kamotecam' | 'showroom' | 'settings' | 'guide' | 'about';
type Part = [role: 'main' | 'cut' | 'mainstroke', d: string, width?: number];

const APPS: Record<AppId, Part[]> = {
  laladrop: [
    ['main', 'M3.5 8 L12 3.8 L20.5 8 V16.5 L12 20.7 L3.5 16.5 Z'],
    ['cut', 'M3.5 8 L12 12.2 L20.5 8 M12 12.2 V20.7 M7.8 5.9 L16.2 10.1', 1.5],
  ],
  kamotecam: [
    ['main', 'M6.5 15 a5.5 5.5 0 0 1 11 0 Z'],
    ['main', 'M4.5 15.8 h15 v3 h-15 Z'],
    ['cut', 'M9.4 13.6 a2.8 2.8 0 0 1 2.3 -2.6', 1.4],
    ['mainstroke', 'M12 3.2 V5.8 M4.8 6.6 L6.6 8.4 M19.2 6.6 L17.4 8.4', 1.8],
  ],
  showroom: [
    ['main', 'M1.5 15.5 V12.8 L4 11.2 L8 10.5 L10.8 7.5 H16 L19.2 10.6 L22 11.6 V15.5 Z'],
    ['cut', 'M11.6 8.8 H15.4 L17.4 10.6 H10 Z'],
    ['cut', 'M3.5 15.5a3 3 0 1 0 6 0a3 3 0 1 0 -6 0ZM14.5 15.5a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z'],
    ['main', 'M4.6 15.5a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0 -3.8 0ZM15.6 15.5a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0 -3.8 0Z'],
  ],
  settings: [
    ['main', 'M19.06 10.57 L21.52 10.76 L21.52 13.24 L19.06 13.43 L18.00 15.98 L19.61 17.85 L17.85 19.61 L15.98 18.00 L13.43 19.06 L13.24 21.52 L10.76 21.52 L10.57 19.06 L8.02 18.00 L6.15 19.61 L4.39 17.85 L6.00 15.98 L4.94 13.43 L2.48 13.24 L2.48 10.76 L4.94 10.57 L6.00 8.02 L4.39 6.15 L6.15 4.39 L8.02 6.00 L10.57 4.94 L10.76 2.48 L13.24 2.48 L13.43 4.94 L15.98 6.00 L17.85 4.39 L19.61 6.15 L18.00 8.02 Z'],
    ['cut', 'M9.2 12a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0 -5.6 0Z'],
  ],
  guide: [
    ['main', 'M2.8 12a9.2 9.2 0 1 0 18.4 0a9.2 9.2 0 1 0 -18.4 0ZM5.4 12a6.6 6.6 0 1 0 13.2 0a6.6 6.6 0 1 0 -13.2 0Z'],
    ['main', 'M9.4 12a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0ZM3.5 11h6v2.2h-6z M14.5 11h6v2.2h-6z M10.9 13.5h2.2v6.5h-2.2z'],
  ],
  about: [
    ['main', 'M2.5 6.2 L8.8 4 L15.2 6.2 L21.5 4 V17.8 L15.2 20 L8.8 17.8 L2.5 20 Z'],
    ['cut', 'M8.8 4 V17.8 M15.2 6.2 V20', 1.4],
  ],
};
const APP_COLORS: Record<AppId, string> = { laladrop: '#1f9d55', kamotecam: '#e5484d', showroom: '#ef7d1a', settings: '#5b6673', guide: '#c98a00', about: '#2563eb' };

const TYPES: Record<CargoType, Part[]> = {
  document: [
    ['main', 'M3 6h18v12.5H3z'],
    ['cut', 'M3.6 6.6l8.4 6.6 8.4-6.6', 1.6],
  ],
  parcel: [
    ['main', 'M4.5 8.5 L12 5 L19.5 8.5 V16 L12 19.5 L4.5 16 Z'],
    ['cut', 'M4.5 8.5 L12 12 L19.5 8.5 M12 12 V19.5 M8.3 6.8 L15.7 10.3', 1.4],
  ],
  large: [
    ['main', 'M4 4h16v11.5H4z'],
    ['cut', 'M12 4v4.5', 1.8],
    ['main', 'M2.5 17h19v2.2h-19z M4 19.2h2.2v2.3H4z M11 19.2h2v2.3h-2z M17.8 19.2H20v2.3h-2.2z'],
  ],
  fragile: [
    ['main', 'M6.5 2.5h11l-0.9 6.8a4.6 4.6 0 0 1-9.2 0z'],
    ['cut', 'M12 3.5 L10.6 6 L12.8 7.6 L11.4 10', 1.2],
    ['main', 'M11 13.6h2v5.4h-2z M7.5 19h9v2.4h-9z'],
  ],
  electronics: [
    ['main', 'M7 2h10a1.5 1.5 0 0 1 1.5 1.5v17a1.5 1.5 0 0 1-1.5 1.5H7a1.5 1.5 0 0 1-1.5-1.5v-17A1.5 1.5 0 0 1 7 2z'],
    ['cut', 'M7.5 4.5h9v12.5h-9z'],
    ['cut', 'M11 19.4a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z'],
  ],
  valuables: [
    ['main', 'M3 4.5h18v14H3z M4.5 18.5h3v2h-3z M16.5 18.5h3v2h-3z'],
    ['cut', 'M8 11.5a4 4 0 1 0 8 0a4 4 0 1 0 -8 0Z'],
    ['main', 'M10.4 11.5a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0ZM11.3 7.4h1.4v2.2h-1.4z'],
  ],
  burger: [
    ['main', 'M4 10.5a8 5.8 0 0 1 16 0z'],
    ['main', 'M3 12h18v2.6H3z'],
    ['main', 'M4 16.2h16v1.2a2.4 2.4 0 0 1-2.4 2.4H6.4A2.4 2.4 0 0 1 4 17.4z'],
  ],
  pizza: [
    ['main', 'M3.5 4.5 L20.5 6.5 L9.5 21 Z'],
    ['cut', 'M4.2 6.9 L18.6 8.6', 1.3],
    ['cut', 'M8.9 11a1.6 1.6 0 1 0 3.2 0a1.6 1.6 0 1 0 -3.2 0ZM11.2 15.2a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0 -2.6 0ZM13.7 10.9a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0Z'],
  ],
  drinks: [
    ['main', 'M6.5 8.6h11l-1.6 12.4H8.1z'],
    ['main', 'M5.5 6.2h13v2.2h-13z'],
    ['mainstroke', 'M12.8 6.2 L15.6 1.8', 1.8],
    ['cut', 'M9 17.6a1 1 0 1 0 2 0a1 1 0 1 0 -2 0ZM11.4 18.2a1 1 0 1 0 2 0a1 1 0 1 0 -2 0ZM13.2 16.6a1 1 0 1 0 2 0a1 1 0 1 0 -2 0ZM10.2 15.4a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z'],
  ],
  rice: [
    ['main', 'M2.5 11.5h19a9.5 7.5 0 0 1-19 0z'],
    ['main', 'M6 11a6 4.2 0 0 1 12 0z'],
    ['mainstroke', 'M14.5 2.5 L20.5 8.5 M17 2 L21.8 6.8', 1.6],
  ],
  dessert: [
    ['main', 'M3 11.5 L20.5 6.5 L21 9.5 V19 H3 Z'],
    ['cut', 'M3 14.3 L21 10.6', 1.4],
    ['main', 'M14.8 4.6a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0 -3.4 0Z'],
  ],
  groceries: [
    ['main', 'M5 8.5h14l-1.2 12.5H6.2z'],
    ['mainstroke', 'M9 8.5V7a3 3 0 0 1 6 0v1.5', 1.8],
    ['cut', 'M8.5 12.5h7', 1.4],
  ],
};
const TYPE_COLORS: Record<CargoType, string> = { document: '#5b6673', parcel: '#1f9d55', large: '#8a5a2b', fragile: '#2563eb', electronics: '#6d28d9', valuables: '#a16207', burger: '#d9480f', pizza: '#e5484d', drinks: '#0e8f8a', rice: '#b45309', dessert: '#db2777', groceries: '#15803d' };

function Tile({ parts, tile, mark, size }: { parts: Part[]; tile: string; mark: string; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true">
      <rect width="48" height="48" rx="10.5" fill={tile} />
      <g transform="translate(10 10) scale(1.1667)" strokeLinecap="round" strokeLinejoin="round" fillRule="evenodd">
        {parts.map(([role, d, width]) => {
          const color = role === 'cut' ? tile : mark;
          return <path key={d} d={d} fill={width ? 'none' : color} stroke={width ? color : 'none'} strokeWidth={width} />;
        })}
      </g>
    </svg>
  );
}

export function AppIcon({ app, size = 28 }: { app: AppId; size?: number }) {
  const color = APP_COLORS[app];
  if (app === 'about') return <Tile parts={APPS[app]} tile="#ffffff" mark={color} size={size} />;
  if (app === 'showroom') return <Tile parts={APPS[app]} tile="#2b323d" mark={color} size={size} />;
  return <Tile parts={APPS[app]} tile={color} mark="#ffffff" size={size} />;
}

/** The home screen's Reset Car button, as an icon like the apps'. */
export function ResetIcon() {
  return (
    <Tile
      parts={[
        ['mainstroke', 'M5 12a7.2 7.2 0 1 0 2.1-5.1', 2.6],
        ['main', 'M3.6 3.6v5.8h5.8z'],
      ]}
      tile="#0e8f8a"
      mark="#ffffff"
      size={28}
    />
  );
}

export function TypeIcon({ type, size = 30 }: { type: CargoType; size?: number }) {
  return <Tile parts={TYPES[type]} tile={TYPE_COLORS[type]} mark="#ffffff" size={size} />;
}

/** The mark of an app alone, for its opening. */
export function AppMark({ app, color, size }: { app: AppId; color: string; size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" strokeLinecap="round" strokeLinejoin="round" fillRule="evenodd" aria-hidden="true">
      {APPS[app].map(([role, d, width]) => {
        const c = role === 'cut' ? 'var(--intro)' : color;
        return <path key={d} d={d} fill={width ? 'none' : c} stroke={width ? c : 'none'} strokeWidth={width} />;
      })}
    </svg>
  );
}

/** A stroke arrow for the key hints. */
export function Arrow({ dir, size = 10 }: { dir: 'left' | 'right' | 'up' | 'down'; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M21 12H4M11 4l-8 8 8 8" transform={`rotate(${{ left: 0, up: 90, right: 180, down: 270 }[dir]} 12 12)`} fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Padlock({ size = 10 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 -0.25 24 24" aria-hidden="true">
      <path d="M7 11V8a5 5 0 0 1 10 0v3" fill="none" stroke="currentColor" strokeWidth="3" />
      <rect x="4" y="11" width="16" height="11" rx="2" fill="currentColor" />
    </svg>
  );
}

/** Corner arrows: out to open the full map, in to close it. */
export function Corners({ out }: { out: boolean }) {
  return (
    <svg width={out ? 13 : 16} height={out ? 13 : 16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={out ? 'M3.5 9V3.5H9M20.5 9V3.5H15M3.5 15v5.5H9M20.5 15v5.5H15' : 'M9 3.5V9H3.5M15 3.5V9h5.5M9 20.5V15H3.5M15 20.5V15h5.5'} />
    </svg>
  );
}
