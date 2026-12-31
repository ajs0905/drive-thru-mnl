/** The street lights' places, and light on the road: over the asphalt, and none by day. */
import { describe, expect, it } from 'vitest';
import { groundNoiseData, tiledNoise } from './groundNoise';
import { OVER_LIGHTS } from './contactShadow';
import { beamMaterial, CAR_LIGHT_LIFT, GROUND_TURN, lampsOn, poolMaterial, ROAD_LIGHT_Y } from './lightMaterials';
import { setLook } from './look';
import { mixLooks } from './looks';
import { PATROL, mostCops, UNITS } from '../kamote/units';
import { LIT_CARS, RoadLights } from './roadLights';
import { LENS, streetLights } from './streetLights';
import { CROSSING_Y, ROAD_LIFT, ROAD_Y } from './cityGeometry';

describe('street lights', () => {
  it('turn with their posts', () => {
    const [east, north] = streetLights([
      { k: 'streetlight', p: [10, 20], rot: 0 },
      { k: 'bench', p: [0, 0], rot: 0 },
      { k: 'streetlight', p: [10, 20], rot: Math.PI / 2 },
    ]);
    expect([east.x, east.z]).toEqual([10 + LENS.streetlight.out, -20]);
    expect(north.x).toBeCloseTo(10);
    expect(north.z).toBeCloseTo(-20 - LENS.streetlight.out);
  });
});

describe('light on the road', () => {
  it('is drawn after the ground and before what stands on it, and a car\'s shadow after it', () => {
    expect(GROUND_TURN.ground).toBeLessThan(GROUND_TURN.light);
    expect(GROUND_TURN.light).toBeLessThan(0);
    for (const m of [poolMaterial(), beamMaterial()]) expect(m.transparent).toBe(false); // its turn is among the solid things
    expect(OVER_LIGHTS).toBeGreaterThan(0);
  });

  it('lies over the highest asphalt', () => {
    const highest = Math.max(CROSSING_Y, ROAD_Y.major + 3 * ROAD_LIFT);
    expect(ROAD_LIGHT_Y).toBeGreaterThan(highest);
    expect(0.2 + CAR_LIGHT_LIFT).toBeGreaterThan(highest);
  });

  it('is drawn only when the street lights are on', () => {
    const lights = new RoadLights();
    for (const [time, on] of [['day', false], ['sunset', true], ['night', true]] as const) {
      setLook(mixLooks({ from: time, to: time, t: 0 }));
      lights.update(1 / 60);
      expect(lampsOn()).toBe(on);
      expect(lights.group.visible).toBe(on);
    }
    setLook(mixLooks({ from: 'day', to: 'day', t: 0 }));
    lights.dispose();
  });

  it('has a place for the player and every cop, gives places back, and does without when full', () => {
    const lights = new RoadLights();
    const slots = Array.from({ length: LIT_CARS }, () => lights.claim());
    expect(new Set(slots).size).toBe(LIT_CARS);
    // The player, the top level's force, a roadblock waiting, the parked and roaming cops and the wrecks.
    expect(LIT_CARS).toBeGreaterThanOrEqual(1 + mostCops(4) + 3 + UNITS.idleCount + PATROL.count + UNITS.wrecks);
    expect(slots).not.toContain(-1);
    expect(lights.claim()).toBe(-1);
    lights.release(slots[3]);
    expect(lights.claim()).toBe(slots[3]);
    lights.dispose();
  });
});

describe('the asphalt noise', () => {
  it('repeats without a seam', () => {
    for (const v of [0.1, 0.37, 0.9]) {
      expect(tiledNoise(0, v, 8, 1)).toBeCloseTo(tiledNoise(1, v, 8, 1), 6);
      expect(tiledNoise(v, 0, 17, 2)).toBeCloseTo(tiledNoise(v, 1, 17, 2), 6);
    }
  });

  it('uses the whole range round the middle, the same every time', () => {
    const data = groundNoiseData(64);
    expect(groundNoiseData(64)).toEqual(data);
    for (const channel of [0, 1]) {
      const values = Array.from({ length: 64 * 64 }, (_, i) => data[i * 4 + channel]);
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      expect(mean).toBeGreaterThan(110);
      expect(mean).toBeLessThan(145);
      expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(90);
    }
  });
});
