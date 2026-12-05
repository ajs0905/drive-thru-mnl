import { describe, expect, it } from 'vitest';
import { addViolation, CHASE, EVADE, fineFor, heatFill, HEAT, newChase, payoutFor, stepChase, type ChaseEvent, type ChaseInput, type ChaseState } from './chase';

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
  it('fills the bar while stopped with a cop close, busted when it is full', () => {
    const half = run(newChase(), pinned, CHASE.bustTime / 2);
    expect(half.state.phase).toBe('chasing');
    expect(half.state.bust).toBeCloseTo(0.5, 1);
    const full = run(half.state, pinned, CHASE.bustTime / 2 + 0.1);
    expect(full.state.phase).toBe('busted');
    expect(full.events).toContain('busted');
  });

  it("doesn't fill while the player moves, or with the cop further away", () => {
    expect(run(newChase(), driving, 10).state.bust).toBe(0);
    expect(run(newChase(), { ...pinned, copDistance: CHASE.bustNear + 1 }, 10).state.bust).toBe(0);
    expect(run(newChase(), { ...pinned, speed: 3 }, 10).state.bust).toBe(0);
  });

  it('drains slowly instead of emptying when the player gets moving', () => {
    const half = run(newChase(), pinned, CHASE.bustTime / 2).state;
    const after = run(half, driving, 1).state;
    expect(after.bust).toBeLessThan(half.bust);
    expect(after.bust).toBeGreaterThan(half.bust - 0.15);
  });
});

describe('getting away', () => {
  const away = (x: number): ChaseInput => ({ seen: false, copDistance: 200, speed: 20, player: { p: [x, 0], heading: 0, speed: 20, z: 0 } });

  it('counts the time out of sight, back to zero when seen again', () => {
    const lost = run(newChase(), { ...driving, seen: false }, 5);
    expect(lost.events).toEqual(['lost']);
    expect(lost.state.unseen).toBeCloseTo(5, 1);
    expect(lost.state.evade).toBeGreaterThan(0.1); // the cop is near: slower
    const seen = run(lost.state, driving, 0.5);
    expect(seen.events).toEqual(['seen']);
    expect(seen.state.unseen).toBe(0);
    expect(seen.state.evade).toBe(0);
    expect(seen.state.breaks).toBe(1);
  });

  it('escapes once the EVADE bar is full, faster out of the search ring, and a finished chase stays finished', () => {
    const start = newChase({ p: [0, 0], heading: 0, speed: 20, z: 0 });
    const inside = run(start, away(50), EVADE.time[0] - 0.5);
    expect(inside.state.phase).toBe('chasing');
    const outside = run(start, away(EVADE.ring + 50), EVADE.time[0] / EVADE.outside + 0.1);
    expect(outside.state.phase).toBe('escaped');
    expect(outside.events).toEqual(['lost', 'escaped']);
    expect(stepChase(outside.state, pinned, 10).state).toBe(outside.state);
  });

  it('fills slower with a cop near, and slower at higher alert levels', () => {
    const near = run(newChase(), { seen: false, copDistance: 30, speed: 20 }, 3).state.evade;
    const far = run(newChase(), { seen: false, copDistance: 200, speed: 20 }, 3).state.evade;
    expect(near).toBeLessThan(far * 0.5);
    let hot = newChase();
    for (let i = 0; i < 4; i++) hot = addViolation(hot, 'ramming').state;
    expect(hot.level).toBe(2);
    expect(run(hot, { seen: false, copDistance: 200, speed: 20 }, 3).state.evade).toBeLessThan(far);
  });
});

describe('alert levels', () => {
  it('climbs with the violations cops see, one level per HEAT.perLevel points, never down, to 4', () => {
    let s = newChase(null, ['red-light']);
    expect(s.level).toBe(1);
    expect(s.seenViolations['red-light']).toBe(1);
    const up = addViolation(addViolation(addViolation(s, 'red-light').state, 'red-light').state, 'red-light');
    expect(up.state.level).toBe(2);
    expect(up.events).toEqual(['level']);
    s = up.state;
    for (let i = 0; i < 20; i++) s = addViolation(s, 'ramming').state;
    expect(s.level).toBe(4);
    expect(heatFill(s)).toBe(1);
  });

  it('climbs slowly with time in sight too', () => {
    const r = run(newChase(), driving, HEAT.perLevel * HEAT.seenEvery + 1);
    expect(r.state.level).toBe(2);
    expect(r.events).toContain('level');
    expect(heatFill(r.state)).toBeLessThan(0.1);
  });
});

describe('fines and payouts', () => {
  it('fines by the level, and pays for time, level and violations', () => {
    expect([1, 2, 3, 4].map(fineFor)).toEqual([1500, 3500, 6500, 10000]);
    const pay = payoutFor({ time: 182, level: 3, seenViolations: { 'red-light': 2, speeding: 5 } });
    expect(pay).toEqual({ time: 910, level: 1200, violations: 350, total: 2460 });
  });
});
