import { BoxGeometry, BufferAttribute, Group, Mesh, MeshBasicMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { PLAYER_CARS } from '../car/playerCars';
import { restLift } from '../car/spec';
import { poseCaliper, prepareCarModel, sitOnRoad } from './carModel';

/** A stand-in for a car's file: its parts, where the real ones have them. */
function parts(wheelAt: number) {
  const mesh = (name: string) => {
    const g = new BoxGeometry(1, 1, 1);
    g.setAttribute('color', new BufferAttribute(new Float32Array(g.getAttribute('position').count * 3), 3));
    const m = new Mesh(g, new MeshBasicMaterial());
    m.name = name;
    return m;
  };
  const car = new Group();
  car.add(mesh('body'), ...['FL', 'FR', 'RL', 'RR'].flatMap((w) => [mesh(`wheel${w}`), mesh(`caliper${w}`)]));
  for (const c of car.children) if (c.name !== 'body') c.position.y = wheelAt;
  return car;
}

describe('a car on the new physics', () => {
  const spec = PLAYER_CARS['hot-hatch'];
  // Its file is drawn `restLift` over the road.
  const drawn = spec.wheelRadius - restLift(spec);

  it('has its body as far over its wheels as it was drawn', () => {
    const model = sitOnRoad(prepareCarModel(parts(drawn)), spec);
    // The physics puts the wheels on the road.
    model.wheels.wheelFL.position.y = spec.wheelRadius;
    expect(model.wheels.wheelFL.position.y - model.body.position.y).toBeCloseTo(drawn, 9);
    // The old physics hangs its cars that much lower instead.
    expect(sitOnRoad(prepareCarModel(parts(drawn)), null).body.position.y).toBe(0);
  });

  it('has its calipers go with the wheels, without spinning', () => {
    const model = prepareCarModel(parts(drawn));
    model.wheels.wheelFR.position.y = 0.4;
    model.wheels.wheelFR.rotation.set(2, 0.5, 0);
    poseCaliper(model, 'wheelFR');
    const caliper = model.calipers.wheelFR!;
    expect(caliper.position.y).toBe(0.4);
    expect(caliper.rotation.x).toBeCloseTo(0, 9);
    expect(caliper.rotation.y).toBe(0.5);
  });
});
