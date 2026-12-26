/** The soft shadows under cars: a flat square facing up, darkest under the car and gone a little past it. */
import { describe, expect, it } from 'vitest';
import { PLAYER_CAR_IDS, PLAYER_CARS } from '../car/playerCars';
import { contactShadow, placeShadow, placeSunShadow, sunShadowMesh } from './carModel';
import { CROSSING_Y, ROAD_LIFT, ROAD_Y } from './cityGeometry';
import { CONTACT, contactMaterial, OVER_LIGHTS, SHADOW_LIFT, shadowQuad, sunShadowMaterial } from './contactShadow';
import { LOOKS } from './looks';
import { RoadLights } from './roadLights';

describe('shadowQuad', () => {
  it('is a small grid on the ground, facing up, one meter across', () => {
    const g = shadowQuad();
    const pos = g.getAttribute('position');
    const idx = g.getIndex()!;
    expect(idx.count).toBe(54);
    for (let i = 0; i < idx.count; i += 3) {
      const [a, b, c] = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
      // y of the cross product (b - a) x (c - a) is positive for a face seen from above
      const cross = (pos.getZ(b) - pos.getZ(a)) * (pos.getX(c) - pos.getX(a)) - (pos.getX(b) - pos.getX(a)) * (pos.getZ(c) - pos.getZ(a));
      expect(cross).toBeCloseTo(1 / 9);
    }
    for (let i = 0; i < pos.count; i++) {
      expect(pos.getY(i)).toBe(0);
      expect(Math.abs(pos.getX(i))).toBeLessThanOrEqual(0.5);
    }
  });
});

describe('the soft shadows', () => {
  it('are darker under the car than the one the sun throws, and reach past the body', () => {
    for (const look of Object.values(LOOKS)) expect(0.88).toBeGreaterThan(look.sunPatch + 0.1);
    expect(LOOKS.night.sunPatch).toBe(0);
    expect(CONTACT.reach).toBeGreaterThan(0.2);
    expect(CONTACT.reach).toBeLessThan(0.8);
  });

  it('stay under a car over the lights on the road: the contact shadow is drawn after them', () => {
    const shadow = contactShadow(PLAYER_CARS[PLAYER_CAR_IDS[0]]);
    expect(shadow.renderOrder).toBe(OVER_LIGHTS);
    const lights = new RoadLights();
    for (const mesh of lights.group.children) expect(mesh.renderOrder).toBeLessThan(OVER_LIGHTS);
    lights.dispose();
  });

  it('lie over the road without fighting it, and hide nothing', () => {
    for (const m of [contactMaterial(), sunShadowMaterial()]) {
      expect(m.transparent).toBe(true);
      expect(m.depthWrite).toBe(false);
      expect(m.polygonOffset).toBe(true);
      expect(m.polygonOffsetFactor).toBeLessThan(0);
    }
  });

  it('clear the highest asphalt drawn over the physics ground, or they vanish on the avenues', () => {
    const ground = 0.2; // the top of the physics ground (Drive.tsx GROUND_Y)
    const highest = Math.max(CROSSING_Y, ROAD_Y.major + 3 * ROAD_LIFT);
    expect(ground + SHADOW_LIFT.sun).toBeGreaterThan(highest);
    expect(SHADOW_LIFT.contact).toBeGreaterThan(SHADOW_LIFT.sun);
  });

  it('fit each car, turn with it, and go while it is in the air', () => {
    for (const id of PLAYER_CAR_IDS) {
      const spec = PLAYER_CARS[id];
      const shadow = contactShadow(spec);
      expect(shadow.scale.x).toBeCloseTo(spec.halfExtents[0] * 2);
      expect(shadow.scale.z).toBeCloseTo(spec.halfExtents[2] * 2);
      placeShadow(shadow, 3, 0.2, 4, 1);
      expect(shadow.visible).toBe(true);
      expect(shadow.rotation.y).toBe(1);
      expect(shadow.position.y - 0.2).toBeLessThan(0.06);
      placeShadow(shadow, 3, null, 4, 1);
      expect(shadow.visible).toBe(false);
    }
  });

  it('leave the road under the wheels: no road drawn more than a tire\'s tread off the ground they stand on', () => {
    const ground = 0.2;
    for (const cls of ['service', 'minor', 'major'] as const) expect(Math.abs(ROAD_Y[cls] - ground)).toBeLessThanOrEqual(0.021);
    expect(CROSSING_Y - ground).toBeLessThan(0.04);
  });

  it('thrown by the sun goes when a building shades the car, and off the ground', () => {
    const shadow = sunShadowMesh();
    const spec = PLAYER_CARS[PLAYER_CAR_IDS[0]];
    placeSunShadow(shadow, 3, 0.2, 4, 1, spec, 1);
    expect([shadow.visible, shadow.scale.y]).toEqual([true, 1]);
    placeSunShadow(shadow, 3, 0.2, 4, 1, spec, 0);
    expect(shadow.visible).toBe(false);
    placeSunShadow(shadow, 3, null, 4, 1, spec, 1);
    expect(shadow.visible).toBe(false);
  });
});
