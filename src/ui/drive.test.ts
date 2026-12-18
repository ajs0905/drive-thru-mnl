import { describe, expect, it } from 'vitest';
import { loadProgress, STEP } from './drive';

const counts = { buildings: 11685, roads: 3536 };
const base = { downloaded: 1, counts, built: true, step: STEP.engine as number, again: false };

describe('loadProgress', () => {
  it('only ever moves forward through a first load, from 0 to 100%', () => {
    const steps = [
      { ...base, downloaded: 0, counts: undefined, built: false },
      { ...base, downloaded: 0.5, counts: undefined, built: false },
      { ...base, counts: undefined, built: false },
      { ...base, built: false },
      base,
      { ...base, step: STEP.solid },
      { ...base, step: STEP.car },
      { ...base, step: STEP.done },
    ].map(loadProgress);
    const done = steps.map((s) => s.done);
    expect(done).toEqual([...done].sort((a, b) => a - b));
    expect([done[0], done[2], done.at(-1)]).toEqual([0, 0.7, 1]);
  });

  it('says what is really happening', () => {
    expect(loadProgress({ ...base, counts: undefined, built: false }).text).toBe('Downloading the map');
    expect(loadProgress({ ...base, built: false }).text).toBe('Building 11,685 buildings and 3,536 roads');
    expect(loadProgress(base).text).toBe('Loading the physics');
  });

  it('gives the drive the whole bar when the city is already up', () => {
    expect(loadProgress({ ...base, again: true }).done).toBe(0);
    expect(loadProgress({ ...base, again: true, step: STEP.done }).done).toBe(1);
  });

  it('keeps a download that overshoots its expected size at 70%', () => {
    expect(loadProgress({ ...base, downloaded: 1.4, counts: undefined, built: false }).done).toBe(0.7);
  });
});
