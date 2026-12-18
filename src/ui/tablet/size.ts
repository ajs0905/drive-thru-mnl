/** The tablet's size on a screen, where its icons are, and how long it takes to come up and go down (tablet.css `.tb.up`, `.tb.down`). */
import type { AppId } from './icons';

export const TABLET = { w: 600, h: 316 };

/** ms, the tilt and the lift or drop together. */
export const PICK_UP = 520;
export const PUT_DOWN = 420;

/** How far down it starts (design px), at `scale` on a screen `h` tall: all of it below the edge, tilted corners included. */
export const dropFor = (h: number, scale: number): number => Math.ceil(h / 2 / scale + TABLET.h / 2 + 90);

/**
 * How big the tablet is drawn on a `w` by `h` screen: real size on a phone held sideways,
 * 1.6 times on a 1280 x 720 PC and a 1024 x 768 tablet, always with room around it. A
 * short screen keeps space at the side for the button that puts it down.
 */
export function tabletScale(w: number, h: number): number {
  const side = h < 480 ? 96 : 64;
  return Math.max(0.5, Math.min((h - 24) / TABLET.h, (w - side) / TABLET.w, Math.max(1, h / 450)));
}

/** The middle of each app's icon on the tablet's screen (design px): its app opens out of there. */
export const ICON_AT: Record<AppId, [x: number, y: number]> = {
  settings: [104, 112],
  guide: [170, 112],
  about: [237, 112],
  laladrop: [204, 224],
  kamotecam: [270, 224],
  showroom: [336, 224],
};
