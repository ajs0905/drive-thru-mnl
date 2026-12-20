import { useEffect, useRef, type RefObject } from 'react';
import type { RoadLights } from './roadLights';

/** A car's place in the shared lights on the road, kept for as long as the car is there (-1: none). */
export function useRoadLightSlot(lights: RoadLights | undefined): RefObject<number> {
  const slot = useRef(-1);
  useEffect(() => {
    if (!lights) return;
    const mine = lights.claim();
    slot.current = mine;
    return () => {
      slot.current = -1;
      lights.release(mine);
    };
  }, [lights]);
  return slot;
}
