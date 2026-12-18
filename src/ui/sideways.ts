/**
 * Phones play sideways. If the phone is held upright while driving, the game is drawn
 * turned 90 degrees clockwise, so turning the phone to the left shows it the right way up,
 * with no warning screen and no orientation lock (which also works with rotation lock on).
 */
import { useEffect, useState, useSyncExternalStore, type CSSProperties } from 'react';

/** The style that turns the whole app a quarter turn clockwise to fill a `width` x `height` screen held upright. */
export function sidewaysStyle(width: number, height: number): CSSProperties {
  return {
    position: 'fixed',
    left: 0,
    top: 0,
    width: `${height}px`,
    height: `${width}px`,
    transformOrigin: '0 0',
    transform: `translateX(${width}px) rotate(90deg)`,
  };
}

/**
 * Whether a phone is being held the way the turned drawing shows (its right side up), from
 * the pull it feels along its width and height (m/s2, as `devicemotion` gives it). `was` is
 * the last answer: it takes a clear turn to change it, so it doesn't flicker in between.
 */
export function isHeldSideways(x: number, y: number, was: boolean): boolean {
  return x > (was ? 4 : 6.5) && x > Math.abs(y);
}

/**
 * The same, followed while `on`: with rotation lock on, the page stays upright and only the
 * motion sensor tells that the phone was turned. Always false where the browser wants to
 * ask for the sensor first (iPhones).
 */
export function useHeldSideways(on: boolean): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!on) return;
    const feel = (e: DeviceMotionEvent) => {
      const g = e.accelerationIncludingGravity;
      if (g?.x != null && g.y != null) setHeld((was) => isHeldSideways(g.x!, g.y!, was));
    };
    window.addEventListener('devicemotion', feel);
    return () => {
      window.removeEventListener('devicemotion', feel);
      setHeld(false);
    };
  }, [on]);
  return on && held;
}

const onTurn = (fn: () => void) => {
  window.addEventListener('resize', fn);
  window.addEventListener('orientationchange', fn);
  return () => {
    window.removeEventListener('resize', fn);
    window.removeEventListener('orientationchange', fn);
  };
};

/** Whether the screen is taller than wide, followed through turns. */
export const useUpright = (): boolean => useSyncExternalStore(onTurn, () => window.innerHeight > window.innerWidth);

/** The sideways style while `on` and the screen is taller than wide, else undefined. Follows resizes and turns. */
export function useSideways(on: boolean): CSSProperties | undefined {
  const [size, setSize] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));
  useEffect(() => {
    if (!on) return;
    const update = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    update();
    return onTurn(update);
  }, [on]);
  return on && size.h > size.w ? sidewaysStyle(size.w, size.h) : undefined;
}
