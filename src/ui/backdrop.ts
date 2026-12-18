/**
 * The menu's photo (public/menu.jpg, and public/menu-portrait.jpg on screens narrower than
 * 2:3, a phone held upright, where the wide shot would crop the car), the logo, and the
 * loading screen's map. index.html preloads the photo the screen needs. The city build
 * keeps the page too busy to paint, so it waits until the loading screen's map is decoded
 * (or a short timeout, so a failed image never holds the game up).
 */
export const BACKDROP = `${import.meta.env.BASE_URL}menu.jpg`;
export const BACKDROP_PORTRAIT = `${import.meta.env.BASE_URL}menu-portrait.jpg`;
/** The game's name (transparent, the subtitle cut out of the arrow). */
export const LOGO = `${import.meta.env.BASE_URL}logo.webp`;
/** A dark drawing of the BGC map, behind the loading screen. */
export const LOADING_MAP = `${import.meta.env.BASE_URL}loading-map.webp`;
/** Screens this narrow get the portrait menu backdrop (keep in step with index.html). */
export const PORTRAIT_QUERY = '(max-aspect-ratio: 2/3)';

const ready = new Map<string, Promise<void>>();
const images: HTMLImageElement[] = [];

/** Resolves once `url` is decoded and ready to paint, or after `timeout` ms. */
export function backdropReady(url: string, timeout = 2500): Promise<void> {
  let done = ready.get(url);
  if (!done) {
    const image = new Image();
    image.src = url;
    images.push(image);
    const decoded = image.decode().catch(() => undefined);
    done = Promise.race([decoded, new Promise((r) => setTimeout(r, timeout))]).then(() => undefined);
    ready.set(url, done);
  }
  return done;
}
