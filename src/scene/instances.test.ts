import { BoxGeometry, Color, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicMaterial } from 'three';
import { describe, expect, it } from 'vitest';
import { sendFirst, showInstances } from './instances';

describe('sending instances', () => {
  it('sends only the ones drawn, with their colors and extras', () => {
    const geometry = new BoxGeometry();
    geometry.setAttribute('brake', new InstancedBufferAttribute(new Float32Array(1000), 1));
    const mesh = new InstancedMesh(geometry, new MeshBasicMaterial(), 1000);
    mesh.setColorAt(0, new Color());
    for (let i = 0; i < 12; i++) mesh.setMatrixAt(i, new Matrix4());
    const [m, c, b] = [mesh.instanceMatrix, mesh.instanceColor!, geometry.getAttribute('brake')];
    const was = [m.version, c.version, (b as InstancedBufferAttribute).version];
    showInstances(mesh, 12, ['brake']);
    expect(mesh.count).toBe(12);
    expect(m.updateRanges).toEqual([{ start: 0, count: 12 * 16 }]);
    expect(c.updateRanges).toEqual([{ start: 0, count: 12 * 3 }]);
    expect((b as InstancedBufferAttribute).updateRanges).toEqual([{ start: 0, count: 12 }]);
    expect([m.version, c.version, (b as InstancedBufferAttribute).version]).toEqual(was.map((v) => v + 1));
    // Again before a frame is drawn: the new ones, not both.
    showInstances(mesh, 30);
    expect(m.updateRanges).toEqual([{ start: 0, count: 30 * 16 }]);
  });

  it('sends nothing when nothing is drawn', () => {
    const mesh = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), 10);
    const was = mesh.instanceMatrix.version;
    showInstances(mesh, 0);
    expect(mesh.count).toBe(0);
    expect(mesh.instanceMatrix.version).toBe(was);
    sendFirst(mesh.instanceMatrix, 0);
    expect(mesh.instanceMatrix.updateRanges).toEqual([]);
  });
});
