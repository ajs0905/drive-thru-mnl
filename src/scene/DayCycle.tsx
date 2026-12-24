/**
 * Keeps the look on the weather (weather.ts) and the time of day: the one that's set, or Auto's clock, which only runs
 * while you're driving. The clock outlives the canvas (changed graphics settings make a new one).
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import { Vector3, type Camera } from 'three';
import { LOOK, setLook, setStrike, setWeather } from './look';
import { mixLooks, rained } from './looks';
import { holdRain, rainHere, stepWeather, WEATHER } from './weather';
import { cycleAt, startOf, type TimeBlend, type TimeSetting } from './timeOfDay';

const auto = { seconds: 0 };
const shown: { setting: TimeSetting | null; key: string; blend: TimeBlend } = { setting: null, key: '', blend: { from: 'day', to: 'day', t: 0 } };

/** Shows what the clock (or the setting) says, if that has changed. */
function show(setting: TimeSetting) {
  const blend = setting === 'auto' ? cycleAt(auto.seconds) : { from: setting, to: setting, t: 0 };
  const key = `${blend.from} ${blend.to} ${blend.t} ${WEATHER.cloud} ${WEATHER.heavy}`;
  if (key === shown.key) return;
  Object.assign(shown, { key, blend });
  setLook(rained(mixLooks(blend), WEATHER.cloud, WEATHER.heavy));
}

/** A new setting. Switched to Auto, the clock goes on from what's showing. */
function choose(setting: TimeSetting) {
  if (setting === shown.setting) return;
  if (setting === 'auto' && shown.setting !== null) auto.seconds = startOf(shown.blend.from);
  shown.setting = setting;
  show(setting);
}

/** The weather a moment on, handed to the shaders. Paused in the middle of a flash, the flash is over. */
function blow(running: boolean, camera: Camera, flashes: boolean, dt: number) {
  const w = WEATHER;
  if (running) {
    camera.getWorldDirection(ahead);
    stepWeather(w, dt, Math.atan2(ahead.x, -ahead.z), flashes);
  } else w.flash = 0;
  setWeather(w.wet, rainHere(w), w.roof);
  setStrike(w.flash, w.strike.bearing, w.strike.bolt);
}
const ahead = new Vector3();

/** `running`: the car is being driven (not paused, loading or on a screen over the game). `rain`: held for testing (`?rain`). `flashes`: lightning too. */
export function DayCycle({ setting, running, rain = null, flashes = true }: { setting: TimeSetting; running: boolean; rain?: string | null; flashes?: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    choose(setting);
    invalidate();
  }, [setting, invalidate]);
  useEffect(() => {
    if (rain !== null && !WEATHER.held) holdRain(WEATHER, rain);
  }, [rain]);
  // Before everything else that reads the look this frame.
  useFrame(({ gl, camera }, dt) => {
    if (running && setting === 'auto') auto.seconds += Math.min(dt, 0.1);
    blow(running, camera, flashes, Math.min(dt, 0.1));
    show(setting);
    gl.toneMappingExposure = LOOK.now.exposure;
  }, -2);
  return null;
}
