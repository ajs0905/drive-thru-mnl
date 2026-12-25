/**
 * Sending instanced meshes to the graphics card. Their buffers have room for the most there
 * could be (every parked car on the map, say), and by default three.js sends the whole buffer
 * for any change: hundreds of KB a frame while driving, for the few dozen in view. This sends
 * only the ones drawn.
 */
import { Color, type InstancedMesh } from 'three';

/** What it needs of an attribute (three's `BufferAttribute`). */
interface Sent {
  itemSize: number;
  needsUpdate: boolean;
  clearUpdateRanges(): void;
  addUpdateRange(start: number, count: number): void;
}

/** Sends the first `count` entries of an attribute (none: nothing to send). */
export function sendFirst(attribute: Sent, count: number) {
  if (count <= 0) return;
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

const WHITE = new Color(1, 1, 1);

/** Gives every instance a color (white), so meshes sharing a material all have one: with and without, three.js looks the material's program up again for each, every frame. */
export function colorAll(mesh: InstancedMesh, count: number) {
  for (let i = 0; i < count; i++) mesh.setColorAt(i, WHITE);
}

/** Draws the first `count` instances of a mesh, sending their places, colors (if it has them) and any other per-instance attributes of its geometry named in `more`. */
export function showInstances(mesh: InstancedMesh, count: number, more: string[] = []) {
  mesh.count = count;
  sendFirst(mesh.instanceMatrix, count);
  if (mesh.instanceColor) sendFirst(mesh.instanceColor, count);
  for (const name of more) sendFirst(mesh.geometry.getAttribute(name) as unknown as Sent, count);
}
