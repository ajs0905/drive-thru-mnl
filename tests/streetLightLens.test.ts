/** The street lights' light (src/scene/streetLights.ts) comes from the lens under their heads, as public/models/props.glb has it. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { LENS } from '../src/scene/streetLights';

/** A model's corners in public/models/props.glb. */
function corners(name: string): [number, number, number][] {
  const buf = readFileSync(join(import.meta.dirname, '../public/models/props.glb'));
  const gltf = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString('utf8'));
  const bin = buf.subarray(20 + buf.readUInt32LE(12) + 8);
  const node = gltf.nodes.find((n: { name: string }) => n.name === name);
  const acc = gltf.accessors[gltf.meshes[node.mesh].primitives[0].attributes.POSITION];
  const view = gltf.bufferViews[acc.bufferView];
  const start = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  return Array.from({ length: acc.count }, (_, i) => [0, 1, 2].map((k) => bin.readFloatLE(start + i * (view.byteStride ?? 12) + k * 4)) as [number, number, number]);
}

it('shines from the lens under the head, where the models have it', () => {
  for (const kind of ['streetlight', 'lamp'] as const) {
    const L = LENS[kind];
    const all = corners(kind);
    const top = Math.max(...all.map((p) => p[1]));
    // The lens: the lowest thing out on the arm.
    const out = all.filter((p) => p[0] > 0.5 && p[1] > top * 0.8);
    const low = Math.min(...out.map((p) => p[1]));
    const lens = out.filter((p) => Math.abs(p[1] - low) < 1e-3).map((p) => p[0]);
    expect((Math.min(...lens) + Math.max(...lens)) / 2).toBeCloseTo(L.out, 2);
    expect(L.under - low).toBeGreaterThan(0);
    expect(L.under - low).toBeLessThan(0.03);
    // Not past the tip of the arm.
    expect(L.out + L.long / 2).toBeLessThan(Math.max(...all.map((p) => p[0])));
  }
});
