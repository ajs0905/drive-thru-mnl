/**
 * Keeps the look on the time of day: the one that's set, or Auto's clock, which only runs
 * while you're driving. The clock outlives the canvas (changed graphics settings make a new one).
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { LOOK, setLook } from './look';
import { mixLooks } from './looks';
import { cycleAt, startOf, type TimeBlend, type TimeSetting } from './timeOfDay';

const auto = { seconds: 0 };
const shown: { setting: TimeSetting | null; key: string; blend: TimeBlend } = { setting: null, key: '', blend: { from: 'day', to: 'day', t: 0 } };

/** Shows what the clock (or the setting) says, if that has changed. */
function show(setting: TimeSetting) {
  const blend = setting === 'auto' ? cycleAt(auto.seconds) : { from: setting, to: setting, t: 0 };
  const key = `${blend.from} ${blend.to} ${blend.t}`;
  if (key === shown.key) return;
  Object.assign(shown, { key, blend });
  setLook(mixLooks(blend));
}

/** A new setting. Switched to Auto, the clock goes on from what's showing. */
function choose(setting: TimeSetting) {
  if (setting === shown.setting) return;
  if (setting === 'auto' && shown.setting !== null) auto.seconds = startOf(shown.blend.from);
  shown.setting = setting;
  show(setting);
}

/** `running`: the car is being driven (not paused, loading or on a screen over the game). */
export function DayCycle({ setting, running }: { setting: TimeSetting; running: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    choose(setting);
    invalidate();
  }, [setting, invalidate]);
  // Before everything else that reads the look this frame.
  useFrame(({ gl }, dt) => {
    if (running && setting === 'auto') {
      auto.seconds += Math.min(dt, 0.1);
      show(setting);
    }
    gl.toneMappingExposure = LOOK.now.exposure;
  }, -2);
  return null;
}
