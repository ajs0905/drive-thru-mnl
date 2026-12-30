import { readFileSync } from 'node:fs';
import { Mesh, Sprite, Vector3, type BufferGeometry } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { COP_IDS, COPS } from '../src/car/cops';
import { prepareCarModel, updateHalos } from '../src/scene/carModel';
import { MOST_HALOS, prepareCopModel, rest } from '../src/scene/copModel';

const load = async (path: string) => {
  const b = readFileSync(`public/${path}`);
  return (await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer, '')).scene;
};
const triangles = (g: BufferGeometry) => (g.getIndex()?.count ?? g.getAttribute('position').count) / 3;
const all = await Promise.all(COP_IDS.flatMap((id) => [COPS[id].model, COPS[id].farModel!].map(async (path) => ({ path, scene: await load(path), blue: COPS[id].blueSirens }))));

describe('a cop car drawn in three goes', () => {
  it('has every triangle and every halo of the model it came from', () => {
    for (const { path, scene, blue } of all) {
      const plain = prepareCarModel(scene, false, blue);
      const cop = prepareCopModel(scene, blue);
      const [had, has] = [plain, cop].map((m) => {
        const seen = { triangles: 0, meshes: 0, halos: 0 };
        m.root.traverse((o) => {
          if (o instanceof Sprite) seen.halos++;
          if (!(o instanceof Mesh)) return;
          if (o.name === 'halos') seen.halos += triangles(o.geometry) / 2;
          else seen.triangles += triangles(o.geometry);
          seen.meshes++;
        });
        return seen;
      });
      expect(has.triangles, path).toBe(had.triangles);
      expect(has.halos, path).toBe(had.halos);
      expect(has.halos, path).toBeLessThanOrEqual(MOST_HALOS);
      // The shell, the lamps, the halos, and the reversing lamps (only drawn while they're on).
      expect(has.meshes, path).toBeLessThanOrEqual(4);
    }
  });

  it('keeps the wheels, the body and the halos where they were', () => {
    for (const { path, scene, blue } of all) {
      const plain = prepareCarModel(scene, false, blue);
      const cop = prepareCopModel(scene, blue);
      for (const m of [plain, cop]) {
        m.wheels.wheelFL.rotation.set(1, 0.3, 0);
        m.root.position.set(5, 1, -3);
        m.root.updateMatrixWorld();
      }
      const at = (o: { getWorldPosition: (v: Vector3) => Vector3 }) => o.getWorldPosition(new Vector3());
      for (const k of ['wheelFL', 'wheelFR', 'wheelRL', 'wheelRR'] as const) expect(at(cop.wheels[k]).distanceTo(at(plain.wheels[k])), `${path} ${k}`).toBeLessThan(1e-4);
      expect(at(cop.body).distanceTo(at(plain.body)), path).toBeLessThan(1e-4);
      const glows = cop.root.getObjectByName('halos') as Mesh;
      const spot = glows.geometry.getAttribute('haloAt');
      const first = glows.localToWorld(new Vector3(spot.getX(0), spot.getY(0), spot.getZ(0)));
      expect(first.distanceTo(at(plain.halos.head[0])), path).toBeLessThan(1e-4);
    }
  });

  it('leaves the model that is not showing alone, and catches up when it shows', () => {
    const cop = prepareCopModel(all[0].scene, all[0].blue);
    const x = () => new Vector3().setFromMatrixPosition(cop.wheels.wheelFL.matrixWorld).x;
    cop.root.updateMatrixWorld();
    const was = x();
    rest(cop, true);
    cop.root.position.x = 10;
    cop.root.updateMatrixWorld();
    expect(x()).toBe(was);
    rest(cop, false);
    cop.root.updateMatrixWorld();
    expect(x()).toBeCloseTo(was + 10, 4);
  });

  it('still takes the halos from the lamps', () => {
    const cop = prepareCopModel(all[0].scene, all[0].blue);
    updateHalos(cop, true, 1, 0);
    const [idle, braking] = [cop.halos.head[0].material.opacity, cop.halos.tail[0].material.opacity];
    expect(idle).toBe(0);
    expect(braking).toBeGreaterThan(0.5);
  });
});
