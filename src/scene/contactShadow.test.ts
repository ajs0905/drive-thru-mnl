/** The soft shadows under cars: a flat square facing up, darkest under the car and gone a little past it. */
import { describe, expect, it } from 'vitest';
import { PLAYER_CAR_IDS, PLAYER_CARS } from '../car/playerCars';
import { contactShadow, placeShadow } from './carModel';
import { CROSSING_Y, ROAD_LIFT, ROAD_Y } from './cityGeometry';
import { CONTACT, SHADOW_LIFT, shadowQuad, softShadowMaterial, SUN_PATCH } from './contactShadow';

describe('shadowQuad', () => {
  it('is two triangles on the ground, facing up, one meter across', () => {
    const g = shadowQuad();
    const pos = g.getAttribute('position');
    const idx = g.getIndex()!;
    expect(idx.count).toBe(6);
    for (let i = 0; i < idx.count; i += 3) {
      const [a, b, c] = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
      // y of the cross product (b - a) x (c - a) is positive for a face seen from above
      const cross = (pos.getZ(b) - pos.getZ(a)) * (pos.getX(c) - pos.getX(a)) - (pos.getX(b) - pos.getX(a)) * (pos.getZ(c) - pos.getZ(a));
      expect(cross).toBeCloseTo(1);
    }
    for (let i = 0; i < pos.count; i++) {
      expect(pos.getY(i)).toBe(0);
      expect(Math.abs(pos.getX(i))).toBe(0.5);
    }
  });
});

describe('the soft shadows', () => {
  it('are much darker under the car than the one the sun throws, and reach past the body', () => {
    expect(CONTACT.darkness).toBeGreaterThan(SUN_PATCH.darkness * 2);
    expect(CONTACT.reach).toBeGreaterThan(0.2);
    expect(CONTACT.reach).toBeLessThan(0.8);
  });

  it('lie over the road without fighting it, and hide nothing', () => {
    const m = softShadowMaterial(CONTACT);
    expect(m.transparent).toBe(true);
    expect(m.depthWrite).toBe(false);
    expect(m.polygonOffset).toBe(true);
    expect(m.polygonOffsetFactor).toBeLessThan(0);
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
      expect(shadow.position.y - 0.2).toBeLessThan(0.1);
      placeShadow(shadow, 3, null, 4, 1);
      expect(shadow.visible).toBe(false);
    }
  });
});
