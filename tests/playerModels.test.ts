/**
 * The player's cars (public/models/cars, made by tools/cars/build.py) have what the game
 * needs: a body with its lamps split out, four named wheels, vertex colors and shine, a real
 * size, and wheels and colliders where their specs (src/car/playerCars.ts) put them. Read straight from the files' glTF JSON (node translations and the accessors'
 * bounds), so no 3D loader is needed.
 */
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLAYER_CAR_IDS, PLAYER_CARS, STARTER } from '../src/car/playerCars';
import { restLift } from '../src/car/spec';
import { CARS, STARTER_CAR } from '../src/game/cars';

interface Node {
  name: string;
  mesh?: number;
  translation?: [number, number, number];
  children?: number[];
}

interface Part {
  parent: string | null;
  /** World position of the node (translations only: the format has no rotations or scales). */
  at: [number, number, number];
  min: [number, number, number];
  max: [number, number, number];
  attributes: string[];
  triangles: number;
}

function read(path: string): Map<string, Part> {
  const buf = readFileSync(path);
  const gltf = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8'));
  const parts = new Map<string, Part>();
  const walk = (i: number, parent: string | null, at: [number, number, number]) => {
    const node: Node = gltf.nodes[i];
    const t = node.translation ?? [0, 0, 0];
    const here: [number, number, number] = [at[0] + t[0], at[1] + t[1], at[2] + t[2]];
    if (node.mesh !== undefined) {
      const prim = gltf.meshes[node.mesh].primitives[0];
      const pos = gltf.accessors[prim.attributes.POSITION];
      const count = prim.indices !== undefined ? gltf.accessors[prim.indices].count : pos.count;
      parts.set(node.name, { parent, at: here, min: pos.min, max: pos.max, attributes: Object.keys(prim.attributes), triangles: count / 3 });
    }
    for (const c of node.children ?? []) walk(c, node.name, here);
  };
  for (const root of gltf.scenes[gltf.scene ?? 0].nodes) walk(root, null, [0, 0, 0]);
  return parts;
}

const world = (p: Part) => ({ min: p.min.map((v, k) => v + p.at[k]), max: p.max.map((v, k) => v + p.at[k]) });

it('has a model and a spec for every car in the Showroom, and the same starter', () => {
  expect(CARS.map((c) => c.id).sort()).toEqual([...PLAYER_CAR_IDS].sort());
  expect(STARTER_CAR).toBe(STARTER);
  expect(CARS.find((c) => c.id === STARTER_CAR)?.price).toBe(0);
});

describe.each(PLAYER_CAR_IDS)('%s', (id) => {
  const spec = PLAYER_CARS[id];
  const file = join(import.meta.dirname, '..', 'public', spec.model);
  const parts = read(file);
  const part = (name: string) => {
    const p = parts.get(name);
    if (!p) throw new Error(`${id}: no ${name}`);
    return p;
  };
  const body = world(part('body'));
  const wheels = ['wheelFL', 'wheelFR', 'wheelRL', 'wheelRR'];

  it('has a body with its lamps split out, and four named wheels, with colors and shine', () => {
    for (const name of ['body', 'headlights', 'taillights', 'reverselights', ...wheels]) {
      expect(part(name).attributes, name).toContain('COLOR_0');
      expect(part(name).attributes, name).toContain('_SHINE');
    }
    expect(part('headlights').parent).toBe('body');
    expect(part('taillights').parent).toBe('body');
    for (const w of wheels) expect(part(w).parent).toBe('car');
  });

  // Drawn as it sits at rest: the ground is where the springs have let the car down to.
  const ground = -restLift(spec);

  it('is a real-sized car facing +z, on its wheels as it sits at rest', () => {
    expect(body.max[2] - body.min[2]).toBeGreaterThan(4.1);
    expect(body.max[2] - body.min[2]).toBeLessThan(4.6);
    expect(body.max[1] - ground).toBeLessThan(1.7);
    for (const w of wheels) expect(world(part(w)).min[1]).toBeCloseTo(ground, 2); // tires on the ground
    expect(world(part('headlights')).min[2]).toBeGreaterThan(1.5);
    expect(world(part('taillights')).max[2]).toBeLessThan(-1.5);
  });

  it('has its wheels where the physics puts them, inside the body', () => {
    for (const w of spec.wheels) {
      const p = part(w.name);
      expect(p.at[0], w.name).toBeCloseTo(w.x, 3);
      expect(p.at[1], w.name).toBeCloseTo(spec.wheelY + ground, 3); // where the settled springs hold it
      expect(p.at[2], w.name).toBeCloseTo(w.z, 3);
      expect(p.max[1], w.name).toBeCloseTo(spec.wheelRadius, 3);
      expect(Math.sign(p.at[0])).toBe(w.name.endsWith('L') ? 1 : -1); // +x is the car's left
      expect(Math.sign(p.at[2])).toBe(w.front ? 1 : -1);
      expect(Math.abs(world(p).max[0]), w.name).toBeLessThan(body.max[0]);
    }
  });

  it('has its chassis and cabin boxes inside the body, and the cabin up to the roof', () => {
    const [hx, hy, hz] = spec.halfExtents;
    expect(hx).toBeLessThan(body.max[0]);
    expect(hz).toBeLessThan(body.max[2]);
    expect(spec.colliderY - hy - ground).toBeGreaterThan(spec.wheelRadius); // above the wheels' middle, clear of the road
    const cabin = spec.cabin!;
    expect(cabin.y + cabin.halfExtents[1]).toBeGreaterThan(body.max[1] - 0.05);
    expect(cabin.y + cabin.halfExtents[1]).toBeLessThan(body.max[1] + 0.05);
    expect(cabin.y - cabin.halfExtents[1]).toBeLessThan(spec.colliderY + hy + 0.05); // no gap between the boxes
  });

  it('has its reverse lights inside the tail lights, not beside them', () => {
    const tail = world(part('taillights'));
    const reverse = world(part('reverselights'));
    expect(part('reverselights').parent).toBe('body');
    for (const k of [0, 1]) {
      expect(reverse.min[k]).toBeGreaterThan(tail.min[k] - 0.02);
      expect(reverse.max[k]).toBeLessThan(tail.max[k] + 0.02);
    }
    expect(reverse.max[2]).toBeLessThan(-1.8);
    expect(reverse.min[2]).toBeGreaterThan(body.min[2] - 0.02);
  });

  it('stays light enough for phones', () => {
    const tris = [...parts.values()].reduce((n, p) => n + p.triangles, 0);
    expect(tris).toBeLessThan(12_000);
    expect(statSync(file).size).toBeLessThan(600 * 1024);
  });
});
