/** The end of a chase's pictures (public/) and ticket font, asked for while the chase is on. */
export const STAMPS = { busted: '/stamp-busted.webp', totaled: '/stamp-totaled.webp', away: '/stamp-away.webp', digits: '/stamp-digits.webp' };

let asked = false;

export function preloadResults(): void {
  if (asked) return;
  asked = true;
  for (const src of Object.values(STAMPS)) new Image().src = src;
  void document.fonts.load('700 10px "Overpass Mono"');
}
