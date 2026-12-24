/**
 * The rain's clock: every 12 to 15 minutes of driving it rains for 2 or 3, sometimes hard.
 * Clouds gather first, then it rains, then the road gets wet; afterwards the sky clears and
 * the road takes its time to dry. Lightning goes with it. Plain numbers, no drawing: what it
 * looks like is in looks.ts (`rained`), Rain.tsx and groundMaterial.ts. Only looks: a wet
 * road grips like a dry one.
 */

/** How often it starts and how long it lasts (s of driving), and the share of rains that are downpours. */
export const RAIN = { every: [720, 900], lasts: [120, 180], heavy: 0.4 };
/** How long each part takes to come all the way, and to go (s). */
export const PACE = { cloud: [16, 30], rain: [9, 12], wet: [22, 70] };
/** How hard it rains (0 to 1) in a shower and in a downpour. */
export const FALLS = [0.55, 1];
/**
 * Lightning: the wait between strikes (s) in a shower and in a downpour, how often a bolt
 * shows and not just its light, how far to the side of the view it can be (radians), and how
 * long one lasts (s). Two flickers each, so never more than three flashes in any second.
 */
export const LIGHTNING = { shower: [30, 70], downpour: [10, 26], bolt: 0.55, side: 0.75, lasts: 0.9 };

export interface Weather {
  /** 0 to 1: how overcast it is, how hard it rains right now, how wet the road is, and whether this rain is a downpour. */
  cloud: number;
  rain: number;
  wet: number;
  heavy: number;
  /** 0 out in the open, 1 with the car under a flyover or a parking deck (Car.tsx). */
  roof: number;
  /** 1 with the car inside a parking building: no rain at all in there, on the screen neither. */
  inside: number;
  /** Lightning's light right now (0 to 1), its bearing (radians, north 0, east positive), and the shape of its bolt (0: none to see). */
  flash: number;
  strike: { bearing: number; bolt: number; strength: number; age: number };
  /** Raining, or meant to; how long still, and until the next one starts (s). */
  on: boolean;
  left: number;
  next: number;
  /** Until the next strike (s). */
  calm: number;
  /** Kept raining for testing (`?rain`). */
  held: boolean;
}

type Random = () => number;
const between = ([lo, hi]: number[], random: Random) => lo + (hi - lo) * random();
const toward = (now: number, to: number, [up, down]: number[], dt: number) => (to > now ? Math.min(to, now + dt / up) : Math.max(to, now - dt / down));

/** A dry start, with the first rain a full wait away. */
export function newWeather(random: Random = Math.random): Weather {
  return { cloud: 0, rain: 0, wet: 0, heavy: 0, roof: 0, inside: 0, flash: 0, strike: { bearing: 0, bolt: 0, strength: 0, age: Infinity }, on: false, left: 0, next: between(RAIN.every, random), calm: 0, held: false };
}

/** The weather that's showing. It outlives the canvas (changed graphics settings make a new one). */
export const WEATHER = newWeather();

/** How hard it rains where the car is (0 inside a parking building). */
export const rainHere = (w: Weather) => w.rain * (1 - w.inside);

/** For testing (`?rain=`): raining from the start ('' a shower, 'heavy' a downpour), or 'coming' with the clouds first. It never stops. */
export function holdRain(w: Weather, kind: string) {
  Object.assign(w, { on: true, held: true, heavy: kind === 'heavy' ? 1 : 0 });
  if (kind !== 'coming') Object.assign(w, { cloud: 1, wet: 1, rain: FALLS[w.heavy] });
}

/** How bright a strike is this long after it (s): a flicker, a stronger one, and the fade. */
export function flicker(age: number): number {
  if (age < 0 || age > LIGHTNING.lasts) return 0;
  const pulse = (from: number, fade: number) => (age < from ? 0 : Math.min(1, (age - from) / 0.03) * Math.exp(-(age - from) / fade));
  return Math.max(0.7 * pulse(0, 0.07), pulse(0.19, 0.17)) * (1 - age / LIGHTNING.lasts);
}

/** `dt` more seconds of driving. `facing`: the camera's bearing (radians); `flashes`: lightning is allowed (not with reduced motion). */
export function stepWeather(w: Weather, dt: number, facing = 0, flashes = true, random: Random = Math.random) {
  if (!w.held) {
    w.next -= dt;
    w.left -= dt;
    if (w.on && w.left <= 0) w.on = false;
    // Only out of a clear sky: a rain never turns into a downpour halfway.
    if (!w.on && w.next <= 0 && w.cloud === 0) Object.assign(w, { on: true, left: between(RAIN.lasts, random), next: between(RAIN.every, random), heavy: random() < RAIN.heavy ? 1 : 0 });
  }
  w.cloud = toward(w.cloud, w.on || w.rain > 0.3 ? 1 : 0, PACE.cloud, dt);
  w.rain = toward(w.rain, w.on && w.cloud > 0.6 ? FALLS[w.heavy] : 0, PACE.rain, dt);
  w.wet = toward(w.wet, w.rain > 0.15 ? 1 : 0, PACE.wet, dt);

  const s = w.strike;
  s.age += dt;
  if (w.rain < 0.4) w.calm = between(w.heavy ? LIGHTNING.downpour : LIGHTNING.shower, random) * 0.5;
  else if ((w.calm -= dt) <= 0) {
    w.calm = between(w.heavy ? LIGHTNING.downpour : LIGHTNING.shower, random);
    // Far ones only light up the clouds; a near one shows its bolt.
    const near = random() < LIGHTNING.bolt;
    if (flashes) Object.assign(s, { bearing: facing + (random() * 2 - 1) * LIGHTNING.side, bolt: near ? 1 + random() * 50 : 0, strength: near ? 0.8 + 0.2 * random() : 0.35 + 0.25 * random(), age: 0 });
  }
  w.flash = flashes ? s.strength * flicker(s.age) : 0;
}
