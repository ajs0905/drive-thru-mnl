import { describe, expect, it } from 'vitest';
import { addDisabled, addViolation, caught, CHASE, COOLDOWN, EVADE, RADIO, fineFor, heatFill, HEAT, levelFor, MANHUNT, newChase, PAYOUT, payoutFor, sidesShut, stepChase, TOP_LEVEL, total, type ChaseEvent, type ChaseInput, type ChaseState } from './chase';
import { HIDE } from './hideouts';

const DT = 1 / 60;

/** Steps a chase for `seconds` with the same input; returns the state and every event. */
function run(s: ChaseState, input: ChaseInput, seconds: number): { state: ChaseState; events: ChaseEvent[] } {
  const events: ChaseEvent[] = [];
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    const r = stepChase(s, input, DT);
    s = r.state;
    events.push(...r.events);
  }
  return { state: s, events };
}

const pinned: ChaseInput = { seen: true, copDistance: 6, speed: 0 };
const driving: ChaseInput = { seen: true, copDistance: 20, speed: 15 };

describe('busted', () => {
  it('fills the bar while slow with a cop close, busted when it is full', () => {
    const half = run(newChase(), pinned, CHASE.bustTime / 2);
    expect(half.state.phase).toBe('chasing');
    expect(half.state.bust).toBeCloseTo(0.5, 1);
    const full = run(half.state, pinned, CHASE.bustTime / 2 + 0.1);
    expect(full.state.phase).toBe('busted');
    expect(full.events).toContain('busted');
    // Rolling slowly away, it fills slower: time to get going.
    const rolling = run(newChase(), { ...pinned, speed: CHASE.bustKmh / 2 / 3.6 }, 1).state.bust;
    expect(rolling).toBeGreaterThan(0);
    expect(rolling).toBeCloseTo(1 / CHASE.bustTime / 2, 2);
  });

  it('fills sooner with more cops round the player', () => {
    const one = run(newChase(), pinned, 1).state.bust;
    const three = run(newChase(), { ...pinned, copsNear: 3 }, 1).state.bust;
    expect(three).toBeCloseTo(one * (1 + 2 * CHASE.perCop), 2);
  });

  it('fills faster boxed in on three sides, most in the manhunt, and still leaves time to react', () => {
    const at = (level: number, shut: number) => run({ ...newChase(), level }, { ...pinned, copsNear: 3, shut }, 1).state.bust;
    expect(at(5, 2)).toBeCloseTo(at(1, 3), 5);
    expect(at(4, 3)).toBeGreaterThan(at(3, 3));
    expect(at(5, 3)).toBeGreaterThan(at(4, 3));
    expect(1 / at(4, 3)).toBeGreaterThan(4.2);
    expect(1 / at(5, 3)).toBeGreaterThan(3.2);
    expect(1 / at(5, 3)).toBeLessThan(3.8);
  });

  it('empties soon once the player has got out, also with the cops still close', () => {
    for (const level of [1, 4, 5]) {
      const nearly = run({ ...newChase(), level }, { ...pinned, copsNear: 3, shut: 3 }, 3).state;
      expect(nearly.bust).toBeGreaterThan(0.6);
      expect(run(nearly, { ...pinned, copsNear: 3, speed: 30 / 3.6 }, 1.7).state.bust).toBe(0);
    }
  });

  it('counts the sides that are shut: a cop there, or a wall', () => {
    const me = { p: [0, 0] as [number, number], heading: Math.PI / 2 };
    expect(sidesShut(me, [])).toBe(0);
    // North is ahead: one ahead, one behind, one on the left (west), and one too far off.
    expect(sidesShut(me, [[0, 6], [0.5, -6], [-3, 0], [9, 0]])).toBe(3);
    expect(sidesShut(me, [[0, 6], [0.5, -6]], [false, true])).toBe(3);
  });

  it("doesn't fill while the player drives on, or with the cops further away", () => {
    expect(run(newChase(), driving, 10).state.bust).toBe(0);
    expect(run(newChase(), { ...pinned, copDistance: CHASE.bustNear + 1 }, 10).state.bust).toBe(0);
    expect(run(newChase(), { ...pinned, speed: (CHASE.bustKmh + 3) / 3.6 }, 10).state.bust).toBe(0);
  });

  it('drains slowly while still slow, faster once the player gets going', () => {
    const half = run(newChase(), pinned, CHASE.bustTime / 2).state;
    const crawling = run(half, { ...pinned, copDistance: 20, speed: 5 / 3.6 }, 1).state.bust;
    const going = run(half, { ...driving, speed: (CHASE.freeKmh + 10) / 3.6 }, 1).state.bust;
    expect(crawling).toBeLessThan(half.bust);
    expect(crawling).toBeGreaterThan(half.bust - 0.15);
    expect(going).toBeLessThan(crawling);
  });
});

describe('the radio', () => {
  const at = (x: number): ChaseInput => ({ ...driving, player: { p: [x, 0], heading: 0, speed: 15, z: 0 } });

  it('calls in where the player is every so often while seen, not every moment', () => {
    let s = newChase({ p: [0, 0], heading: 0, speed: 15, z: 0 });
    for (let i = 1; i <= 60; i++) s = stepChase(s, at(i), 1 / 60).state;
    expect(s.radio!.p[0]).toBe(0); // a second in: still the first call
    expect(s.lastSeen!.p[0]).toBe(60);
    for (let i = 61; i <= 60 * (RADIO.every + 0.5); i++) s = stepChase(s, at(i), 1 / 60).state;
    expect(s.radio!.p[0]).toBeGreaterThan(60 * RADIO.every - 2);
  });

  it('calls straight away when a cop sees the player again', () => {
    let s = stepChase(newChase({ p: [0, 0], heading: 0, speed: 15, z: 0 }), { ...at(5), seen: false }, 0.1).state;
    s = stepChase(s, at(40), 0.1).state;
    expect(s.radio!.p[0]).toBe(40);
  });
});

describe('getting away', () => {
  const away = (x: number): ChaseInput => ({ seen: false, copDistance: 200, speed: 20, player: { p: [x, 0], heading: 0, speed: 20, z: 0 } });
  const start = () => newChase({ p: [0, 0], heading: 0, speed: 20, z: 0 });

  it('fills EVADE out of sight, then the COOLDOWN while they search; seen again, both empty', () => {
    const lost = run(start(), away(50), EVADE.time[0] + 0.1);
    expect(lost.events).toEqual(['lost', 'cooling']);
    expect(lost.state.cooling).toBe(true);
    const searching = run(lost.state, away(50), 5);
    expect(searching.state.cooldown).toBeCloseTo(5 / COOLDOWN.time[0], 1);
    const seen = run(searching.state, { ...driving, player: { p: [50, 0], heading: 0, speed: 20, z: 0 } }, 0.5);
    expect(seen.events).toEqual(['seen']);
    expect([seen.state.evade, seen.state.cooldown, seen.state.cooling, seen.state.breaks]).toEqual([0, 0, false, 1]);
  });

  it('gets away once the COOLDOWN is full, sooner out of the search ring, and a finished chase stays finished', () => {
    const inside = run(start(), away(50), EVADE.time[0] + COOLDOWN.time[0] - 1);
    expect(inside.state.phase).toBe('chasing');
    const outside = run(start(), away(COOLDOWN.ring + 50), EVADE.time[0] + COOLDOWN.time[0] / COOLDOWN.outside + 0.5);
    expect(outside.state.phase).toBe('escaped');
    expect(outside.events).toEqual(['lost', 'cooling', 'escaped']);
    expect(stepChase(outside.state, pinned, 10).state).toBe(outside.state);
  });

  it('fills the COOLDOWN faster parked in a hiding bay, and EVADE no faster', () => {
    const lost = run(start(), away(50), EVADE.time[0] + 0.1).state;
    const hiding = { ...away(50), speed: 0, hiding: true };
    const plain = run(lost, { ...away(50), speed: 0 }, 3).state.cooldown - lost.cooldown;
    expect(run(lost, hiding, 3).state.cooldown - lost.cooldown).toBeCloseTo(plain * HIDE.cooldown, 2);
    expect(run(start(), hiding, 2).state.evade).toBeCloseTo(run(start(), away(50), 2).state.evade, 5);
  });

  it('fills EVADE slower with a cop near, and takes longer at higher alert levels', () => {
    const near = run(newChase(), { seen: false, copDistance: 30, speed: 20 }, 2).state.evade;
    const far = run(newChase(), { seen: false, copDistance: 200, speed: 20 }, 2).state.evade;
    expect(near).toBeLessThan(far * 0.5);
    expect(EVADE.time[3]).toBeGreaterThan(EVADE.time[0]);
    expect(COOLDOWN.time[3]).toBeGreaterThan(COOLDOWN.time[0]);
  });
});

describe('alert levels', () => {
  it('climb with the violations cops see, one kind once in a while, never down, to 4', () => {
    let s = newChase(null, ['red-light']);
    expect(s.level).toBe(1);
    // The same kind right away again: counted, no more heat.
    const again = addViolation(s, 'red-light').state;
    expect(again.seenViolations['red-light']).toBe(2);
    expect(again.heat).toBe(s.heat);
    for (let i = 0; i < 60 && s.level < 4; i++) {
      s = { ...s, time: s.time + HEAT.repeat };
      s = addViolation(s, 'ramming').state;
    }
    expect(s.level).toBe(4);
    expect(levelFor(1000)).toBe(4);
  });

  it('take minutes of chasing in sight, not seconds', () => {
    const one = run(newChase(), driving, 60).state;
    expect(one.level).toBe(1);
    const r = run(newChase(), driving, HEAT.toLevel[0] * HEAT.seenEvery + 1);
    expect(r.state.level).toBe(2);
    expect(r.events).toContain('level');
    expect(heatFill(r.state)).toBeLessThan(0.1);
  });
});

describe('fines and payouts', () => {
  it('fines by the level, and pays for time, level and violations', () => {
    expect([1, 2, 3, 4].map(fineFor)).toEqual([500, 1200, 2500, 4500]);
    const pay = payoutFor({ time: 180, level: 3, seenViolations: { 'red-light': 2, speeding: 5 } });
    expect(pay).toEqual({ time: 180, level: 400, violations: 105, disabled: 0, total: 685 });
    expect(payoutFor({ time: 180, level: 3, seenViolations: {}, disabled: 2 })).toMatchObject({ disabled: 2 * PAYOUT.perDisabled, total: 180 + 400 + 2 * PAYOUT.perDisabled });
  });
});

describe('disabled cop cars', () => {
  it('counts them while the chase is on, not after', () => {
    let s = newChase();
    s = addDisabled(addDisabled(s));
    expect(s.disabled).toBe(2);
    expect(addDisabled({ ...s, phase: 'escaped' }).disabled).toBe(2);
  });
});

describe('the manhunt (level 5)', () => {
  const top: ChaseState = { ...newChase(), level: 4, heat: 130 };
  const one = (s: ChaseState) => stepChase(s, driving, DT);

  it('never comes from heat alone', () => {
    expect(levelFor(10_000)).toBe(4);
    expect(one({ ...top, heat: 10_000 }).state.level).toBe(4);
  });

  it('takes 20 minutes of chase and 8 cops disabled, both', () => {
    expect(MANHUNT).toEqual({ after: 1200, disabled: 8 });
    expect(one({ ...top, time: 1200, disabled: 7 }).state.level).toBe(4);
    expect(one({ ...top, time: 1100, disabled: 20 }).state.level).toBe(4);
    const r = one({ ...top, time: 1200, disabled: 8 });
    expect(r.state.level).toBe(TOP_LEVEL);
    expect(r.events).toContain('level');
    // Not from a lower level.
    expect(one({ ...newChase(), time: 1300, disabled: 9 }).state.level).toBe(1);
  });

  it('shows how far along both are in the last bar', () => {
    expect(heatFill({ ...top, time: 0, disabled: 0 })).toBe(0);
    expect(heatFill({ ...top, time: 600, disabled: 4 })).toBeCloseTo(0.5, 6);
    expect(heatFill({ ...top, time: 5000, disabled: 0 })).toBe(0.5);
  });

  it('costs and pays the most by far', () => {
    expect(fineFor(5)).toBe(25_000);
    expect(payoutFor({ time: 0, level: 5, seenViolations: {} }).level).toBe(15_000);
  });

  it('is over when the rammer wrecks the car: caught, like a bust', () => {
    const r = total({ ...top, level: 5 });
    expect(r.state.phase).toBe('totaled');
    expect(r.events).toEqual(['totaled']);
    expect(caught(r.state)).toBe(true);
    expect(caught({ phase: 'escaped' })).toBe(false);
    // Once only, and nothing goes on after it.
    expect(total(r.state).events).toEqual([]);
    expect(one(r.state).state).toBe(r.state);
  });
});
