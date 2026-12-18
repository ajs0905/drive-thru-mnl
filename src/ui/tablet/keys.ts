/** The arrow keys in the tablet's apps. */
import { useEffect, useEffectEvent } from 'react';

const KEYS = {
  horizontal: { ArrowLeft: -1, ArrowRight: 1 },
  vertical: { ArrowUp: -1, ArrowDown: 1 },
} as const;

/** Calls `step` with -1 (left, up) or 1 (right, down) while the app is open. */
export function useArrows(way: keyof typeof KEYS, step: (by: number) => void) {
  const onStep = useEffectEvent(step);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const by = (KEYS[way] as Record<string, number>)[e.code];
      if (!by || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault();
      onStep(by);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [way]);
}
