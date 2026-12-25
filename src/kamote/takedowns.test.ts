/**
 * Kamote Mode's big hits: the roll a hard crash adds, cop HP and damage, when a cop car is
 * disabled, and the cops' weights.
 */
import { describe, expect, it } from 'vitest';
import { COP_HP, copRoll, crashDamage, crashDamageStep, crashRoll, crashRollStep, DAMAGE, damageShare, disabledBy, newCrashRoll, newCrashTally, noseMeets, sideRoll, slowMotion, SLOW, smokeStage, TAKEDOWN, tilted, tiltStep, weighted, weightFor, WEIGHT, wrecks, type Solid } from './takedowns';

describe('hard crashes', () => {
  it('add no roll under the threshold, more for harder ones, up to a most', () => {
    expect(crashRoll(TAKEDOWN.crash.from)).toBe(0);
    expect(crashRoll(TAKEDOWN.crash.from + 4)).toBeCloseTo(4 * TAKEDOWN.crash.roll, 6);
    expect(crashRoll(200)).toBe(TAKEDOWN.crash.most);
  });

  it('roll a cop hit by the player more, and one crashing into anything else less', () => {
    expect(crashRoll(14, TAKEDOWN.byPlayer)).toBeGreaterThan(crashRoll(14));
    expect(TAKEDOWN.otherRoll).toBeLessThan(1);
  });

  it('roll a cruising cop over from a fair side hit by the player', () => {
    // Roughly: a car about 1.8 m wide with its weight about 0.55 m up needs about 2.7 rad/s of roll to tip over its wheels;
    // a 12 m/s side hit (about 43 km/h) by the player clears it at the cop's cruising weight (rolled / max(1, weight)).
    expect(copRoll(crashRoll(12, TAKEDOWN.byPlayer), WEIGHT.cruise)).toBeGreaterThan(3);
    expect(crashRoll(TAKEDOWN.byPlayer.from, TAKEDOWN.byPlayer)).toBe(0);
  });

  it('still rolls a cop braced for a move from a hard hit, less the heavier it is', () => {
    // A heavy SUV ramming (the heaviest a chasing cop gets): a 15 m/s hit (54 km/h) still tips it.
    expect(copRoll(crashRoll(15, TAKEDOWN.byPlayer), WEIGHT.attack['heavy-suv'])).toBeGreaterThan(2.7);
    expect(copRoll(4, 2)).toBeLessThan(copRoll(4, 1));
    expect(copRoll(4, 0.75)).toBe(4);
  });

  it('roll a cop by how fast the player drives into its side, less when it is heavy, not for a brush', () => {
    const S = TAKEDOWN.bySide;
    expect(sideRoll(S.from, 1)).toBeCloseTo(0, 9);
    // Pushed left (+): its top tips left (-).
    expect(sideRoll(15, 1)).toBeCloseTo(-(15 - S.from) * S.roll, 9);
    expect(sideRoll(-15, 1)).toBeCloseTo((15 - S.from) * S.roll, 9);
    expect(sideRoll(-15, 2.5)).toBeLessThan(sideRoll(-15, 1));
    expect(sideRoll(-15, WEIGHT.cruise)).toBe(sideRoll(-15, 1));
    expect(sideRoll(-90, 1)).toBe(S.most);
  });

  it('roll the car the way it was pushed, once per crash as it builds up, and not for a straight-on one', () => {
    const t = newCrashRoll();
    // Pushed left (+) by a growing crash: the top tips left (-).
    const first = crashRollStep(t, 1, 16, 16, true);
    expect(first).toBeLessThan(0);
    const more = crashRollStep(t, 1, 20, 20, true);
    expect(more).toBeLessThan(0);
    expect(first + more).toBeCloseTo(-crashRoll(20), 6);
    expect(crashRollStep(t, 1, 20, 20, false)).toBe(0);
    expect(crashRollStep(t, 2, 20, -20, true)).toBeCloseTo(crashRoll(20), 6);
    expect(crashRollStep(newCrashRoll(), 1, 20, 0, true)).toBeCloseTo(0, 6);
  });
});

describe('cop HP', () => {
  it('goes down with crashes over a threshold, most from the player, more into the side, less braced in a move', () => {
    expect(crashDamage(DAMAGE.from, 1)).toBe(0);
    expect(crashDamage(DAMAGE.from + 10, 1)).toBeCloseTo(10 * DAMAGE.per, 6);
    expect(damageShare('player', true, false)).toBeGreaterThan(damageShare('player', false, false));
    expect(damageShare('player', false, false)).toBeGreaterThan(damageShare('cop', false, false));
    expect(damageShare('cop', false, false)).toBeGreaterThan(0);
    expect(damageShare('traffic', false, false)).toBeGreaterThan(0);
    expect(damageShare('wall', false, false)).toBeGreaterThan(0);
    expect(damageShare('wall', false, true)).toBeLessThan(damageShare('wall', false, false));
  });

  it('takes a crash once as it builds up, at the most it was worth', () => {
    const t = newCrashTally();
    const a = crashDamageStep(t, 1, 10, damageShare('wall', false, false), true);
    const b = crashDamageStep(t, 1, 15, damageShare('player', false, false), true);
    expect(a + b).toBeCloseTo(crashDamage(15, damageShare('player', false, false)), 6);
    expect(crashDamageStep(t, 1, 15, 1, false)).toBe(0);
    // A new crash starts over.
    expect(crashDamageStep(t, 2, 8, 1, true)).toBeCloseTo(crashDamage(8, 1), 6);
  });

  it('a sedan survives one hard wall crash but not the player into its side at speed; SUVs have the most', () => {
    expect(crashDamage(30, damageShare('wall', false, false))).toBeLessThan(COP_HP['patrol-sedan']);
    expect(crashDamage(25, damageShare('player', true, false))).toBeGreaterThanOrEqual(COP_HP['patrol-sedan']);
    // Ramming traffic hard doesn't do it on its own.
    expect(crashDamage(30, damageShare('traffic', false, false))).toBeLessThan(COP_HP['patrol-sedan'] / 2);
    expect(COP_HP['heavy-suv']).toBeGreaterThan(COP_HP['light-suv']);
    expect(COP_HP['light-suv']).toBeGreaterThan(COP_HP['highway-sedan']);
    expect(COP_HP['highway-sedan']).toBeGreaterThan(COP_HP['patrol-sedan']);
  });

  it('smokes as it goes, disabled at none or tilted over long enough', () => {
    expect(smokeStage(100, 100)).toBe(0);
    expect(smokeStage(40, 100)).toBe(1);
    expect(smokeStage(10, 100)).toBe(2);
    expect(disabledBy(1, 0)).toBe(false);
    expect(disabledBy(0, 0)).toBe(true);
    // On its side or roof: disabled in well under a second (a car rolling back onto its wheels gets through).
    const lying = (upY: number, speed: number, secs: number) => {
      let share = 0;
      for (let t = 0; t < secs; t += 0.05) share = tiltStep(share, upY, speed, 0.05);
      return disabledBy(50, share);
    };
    expect(lying(-1, 0, TAKEDOWN.disable.tiltFor - 0.15)).toBe(false);
    expect(lying(-1, 0, TAKEDOWN.disable.tiltFor + 0.1)).toBe(true);
    expect(lying(0, 3, TAKEDOWN.disable.tiltFor + 0.1)).toBe(true); // on its side, still sliding
    // Stuck leaning (against a wall) and not moving: a little longer; leaning but driving on, never.
    expect(lying(0.4, 0.2, TAKEDOWN.disable.leanFor - 0.15)).toBe(false);
    expect(lying(0.4, 0.2, TAKEDOWN.disable.leanFor + 0.1)).toBe(true);
    expect(TAKEDOWN.disable.leanFor).toBeGreaterThan(TAKEDOWN.disable.tiltFor);
    expect(lying(0.4, 5, 10)).toBe(false);
    expect(lying(0.9, 0, 10)).toBe(false);
    // Upright again: back to nothing.
    expect(tiltStep(0.9, 1, 0, 0.05)).toBe(0);
    expect(TAKEDOWN.disable.tiltFor).toBeLessThan(1);
    expect(tilted(1)).toBe(false);
    expect(tilted(Math.cos((80 * Math.PI) / 180))).toBe(true);
    expect(tilted(Math.cos((70 * Math.PI) / 180))).toBe(false);
  });
});

describe('cop weights', () => {
  it('light just driving, heavy in a move (the heavy SUV most), by car at a roadblock', () => {
    expect(weightFor('highway-sedan', 'cruise')).toBeLessThan(1);
    expect(weightFor('highway-sedan', 'cruise')).toBeGreaterThanOrEqual(WEIGHT.base);
    expect(weightFor('heavy-suv', 'attack')).toBeGreaterThan(weightFor('light-suv', 'attack'));
    expect(weightFor('light-suv', 'attack')).toBeGreaterThan(weightFor('highway-sedan', 'attack'));
    expect(weightFor('heavy-suv', 'roadblock')).toBeGreaterThan(1);
    expect(weightFor('highway-sedan', 'roadblock')).toBeLessThan(1);
  });

  it('scale the engine and brakes with the mass, so a heavier car drives the same', () => {
    const spec = { mass: 1000, tuning: { engineForce: 8000, brake: 40, handbrake: 60, coastBrake: 2, topSpeed: 40 } };
    expect(weighted(spec, 1)).toBe(spec);
    const heavy = weighted(spec, 2);
    expect(heavy.mass).toBe(2000);
    expect(heavy.tuning).toEqual({ engineForce: 16000, brake: 80, handbrake: 120, coastBrake: 4, topSpeed: 40 });
  });
});

describe('the hit that wrecks the car', () => {
  const ram = (x: number, y: number, speed: number): Solid => ({ p: [x, y], heading: Math.PI, v: [-speed, 0], half: [0.95, 2.6] });
  const car = (speed: number, heading = 0): Solid => ({ p: [0, 0], heading, v: [speed * Math.cos(heading), speed * Math.sin(heading)], half: [0.9, 2.1] });

  it('is the truck meeting it nose on, at 60 km/h between them or more', () => {
    const m = noseMeets(ram(24.7, 0, 20), car(20));
    expect(m.in).toBeCloseTo(0.5, 6);
    expect(m.closing).toBeCloseTo(40, 6);
    expect(wrecks(m)).toBe(true);
    expect(wrecks(noseMeets(ram(10, 0, 8), car(8)))).toBe(false); // slow
    expect(wrecks(noseMeets(ram(10, 0, 17), car(0)))).toBe(true); // into a standing car
  });

  it('is not one that only glances off, or that has gone by', () => {
    expect(wrecks(noseMeets(ram(10, 1.7, 20), car(20)))).toBe(false);
    // Half a meter of their noses: only a graze at 70 km/h, a wreck at 230.
    expect(wrecks(noseMeets(ram(10, 1.35, 10), car(9)))).toBe(false);
    expect(wrecks(noseMeets(ram(10, 1.35, 30), car(34)))).toBe(true);
    expect(wrecks(noseMeets(ram(-10, 0, 20), car(20)))).toBe(false);
  });

  it('needs the two nose to nose: a turn off its line still counts, its nose in the side of the car does not', () => {
    expect(wrecks(noseMeets(ram(10, 0, 20), car(5, 0.4)))).toBe(true);
    expect(wrecks(noseMeets(ram(10, 2, 20), car(0, Math.PI / 2)))).toBe(false);
    // Turned off far enough ahead: gone by the time it's there.
    expect(wrecks(noseMeets(ram(40, 0, 20), car(15, 0.6)))).toBe(false);
  });

  it('shows in slow motion: slowest at the hit, then picking up', () => {
    expect(slowMotion(false, 0.5)).toBe(SLOW.before);
    expect(slowMotion(true, 0)).toBe(SLOW.from);
    expect(slowMotion(true, SLOW.shown)).toBe(SLOW.to);
    expect(slowMotion(true, 1)).toBeLessThan(slowMotion(true, 2));
    expect(SLOW.to).toBeLessThan(1);
  });
});
