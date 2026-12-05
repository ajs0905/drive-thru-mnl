import { describe, expect, it } from 'vitest';
import { CHASE, newChase, stepChase, type ChaseEvent, type ChaseInput, type ChaseState } from './chase';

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
  it('counts the time out of sight, back to zero when seen again', () => {
    const lost = run(newChase(), { ...driving, seen: false }, 5);
    expect(lost.events).toEqual(['lost']);
    expect(lost.state.unseen).toBeCloseTo(5, 1);
    const seen = run(lost.state, driving, 0.5);
    expect(seen.events).toEqual(['seen']);
    expect(seen.state.unseen).toBe(0);
    expect(seen.state.breaks).toBe(1);
  });

  it('escapes after long enough out of sight, and a finished chase stays finished', () => {
    const r = run(newChase(), { ...driving, seen: false }, CHASE.lostTime + 0.1);
    expect(r.state.phase).toBe('escaped');
    expect(r.events).toEqual(['lost', 'escaped']);
    expect(stepChase(r.state, pinned, 10).state).toBe(r.state);
  });
});
