/** Stroke icons for the signs and buttons (decorative: the buttons carry the labels). */
import type { CSSProperties } from 'react';

/**
 * Icon colors are spelled out, never `currentColor`: browsers that darken pages on their own
 * (forced dark mode on phones) recolor inherited colors, and the white strokes on the
 * game's signs turned dark grey.
 */
const WHITE = '#ffffff';

export function Handbrake({ size = 24, color = WHITE }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 19L16 5" />
      <rect x="13.5" y="2.5" width="5" height="4" rx="1.5" transform="rotate(32 16 4.5)" />
      <path d="M4 20h7" />
    </svg>
  );
}

/** Look back: a rear-view mirror with an arrow pointing back. */
export function LookBack({ size = 26, color = WHITE }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={(size * 20) / 26} viewBox="0 0 26 20" fill="none" stroke={color} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2" width="22" height="10" rx="4" />
      <path d="M13 12v6" />
      <path d="M9.5 7h7M12 4.5L9.5 7 12 9.5" />
    </svg>
  );
}

/** Put the car back on the road: an arrow going round. */
export function Reset({ size = 22, color = WHITE }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 13a7.7 7.7 0 1 0 2.4-6.2L4 9.5" />
      <path d="M4 4v5.5h5.5" />
    </svg>
  );
}

export function Close({ size = 20, color = WHITE }: { size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" aria-hidden="true">
      <path d="M6 6l12 12" />
      <path d="M18 6L6 18" />
    </svg>
  );
}

export function Chevron({ dir, size = 32, color = WHITE }: { dir: 'left' | 'right'; size?: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={dir === 'left' ? 'M15 5l-7 7 7 7' : 'M9 5l7 7-7 7'} />
    </svg>
  );
}

/**
 * The HUD's buttons at the top right, drawn as one set: each fills the same 32 x 24 box and
 * stands on its bottom edge, so they line up and look the same size. White, with the second
 * list cut out of the first (a part with a width is a stroke).
 */
const CIRCLE = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;
const GLYPHS: Record<'laladrop' | 'kamotecam' | 'showroom' | 'tablet', { fill: [d: string, width?: number][]; cut: [d: string, width?: number][]; over?: string; scale?: number }> = {
  laladrop: {
    fill: [['M16 .5 27.5 6V18L16 23.5 4.5 18V6Z']],
    cut: [['M4.5 6 16 11.6 27.5 6M16 11.6V24M10.2 3.2 21.8 8.8', 1.8]],
  },
  kamotecam: {
    fill: [['M4 18.4H28V23.5H4Z'], ['M7.6 17V15.8a8.4 8.4 0 0 1 16.8 0V17Z'], ['M16 1.7V4.3M5.4 5 7.4 7M26.6 5 24.6 7', 2.4]],
    cut: [['M11.4 14.8a5 5 0 0 1 3.4-4.2', 1.8]],
  },
  showroom: {
    fill: [['M.5 19.6V14.4C.5 13.2 1.3 12.3 2.5 12L7.4 10.9 11.1 4.9C11.7 3.9 12.5 3.4 13.6 3.4H20.4C21.5 3.4 22.3 3.8 22.9 4.7L27 10.4 29.5 11.1C30.8 11.4 31.5 12.3 31.5 13.5V19.6Z']],
    cut: [['M10.6 10.4 13.2 6.1H16.2V10.4ZM18 6.1H20.5L23.5 10.4H18Z'], [CIRCLE(8, 19.4, 5.4)], [CIRCLE(24, 19.4, 5.4)]],
    over: CIRCLE(8, 19.4, 4.1) + CIRCLE(24, 19.4, 4.1),
    // The widest by its shape: a little smaller, so it doesn't look bigger than the rest.
    scale: 0.92,
  },
  tablet: {
    fill: [['M5 1.5H27A3 3 0 0 1 30 4.5V20.5A3 3 0 0 1 27 23.5H5A3 3 0 0 1 2 20.5V4.5A3 3 0 0 1 5 1.5Z']],
    cut: [['M5 4.5H24V20.5H5Z'], [CIRCLE(27, 12.5, 1.4)]],
  },
};

export function HudGlyph({ name }: { name: keyof typeof GLYPHS }) {
  const { fill, cut, over, scale = 1 } = GLYPHS[name];
  const parts = (list: [d: string, width?: number][], color: string) => list.map(([d, width]) => <path key={d} d={d} fill={width ? 'none' : color} stroke={width ? color : 'none'} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />);
  return (
    <svg viewBox="0 0 32 24" aria-hidden="true">
      <mask id={`hud-${name}`} maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="24">
        <g transform={`translate(${16 * (1 - scale)} ${23.5 * (1 - scale)}) scale(${scale})`}>
          {parts(fill, '#fff')}
          {parts(cut, '#000')}
          {over && <path d={over} fill="#fff" />}
        </g>
      </mask>
      <path d="M0 0h32v24H0z" fill={WHITE} mask={`url(#hud-${name})`} />
    </svg>
  );
}

/** A nitro bottle with a bolt cut out of it. */
export function Bottle() {
  return (
    <svg className="bottle" viewBox="0 0 17 27" aria-hidden="true">
      <path fillRule="evenodd" d="M6 0h5v3H6zM3.5 4.5h10V6.6A5 5 0 0 1 16 11v13a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3V11a5 5 0 0 1 2.5-4.4ZM10.2 11 5 18.3h3.2L6.8 23.4 12 16H8.8Z" />
    </svg>
  );
}

/** A cop car from the front, its light bar red and blue. */
export function CopCar() {
  return (
    <svg viewBox="1.5 0.5 21 19" aria-hidden="true">
      <path d="M6 .5H12V4H5.2Z" fill="#ff4d52" />
      <path d="M12 .5H18L18.8 4H12Z" fill="#4d9bff" />
      <path fill={WHITE} fillRule="evenodd" d="M6.6 5H17.4Q18.6 5 19 6.1L20.6 10.4Q22.5 11.1 22.5 13V18.4Q22.5 19.5 21.4 19.5H19.6Q18.5 19.5 18.5 18.4V17.5H5.5V18.4Q5.5 19.5 4.4 19.5H2.6Q1.5 19.5 1.5 18.4V13Q1.5 11.1 3.4 10.4L5 6.1Q5.4 5 6.6 5ZM7.3 6.9 5.9 10.4H18.1L16.7 6.9ZM4 13.2V14.9H7.2V13.2ZM16.8 13.2V14.9H20V13.2Z" />
    </svg>
  );
}

/** The player's car on the maps: an orange arrow pointing up. */
export function CarArrow({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <svg className={className} style={style} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 2 L20 21 L12 16.5 L4 21 Z" fill="var(--sign-orange)" stroke="#111" strokeWidth={1.5} strokeLinejoin="round" />
    </svg>
  );
}
