/**
 * Loose things flying past the camera: a street light knocked over came down right in front
 * of it and the whole view went black for a moment. One that gets that close isn't drawn
 * until it's by. Only things that have been hit, never what still stands.
 */
import { Quaternion, Vector3, type Vector3Like } from 'three';

/** How near (m) the camera a loose piece may come. */
export const IN_FACE = 2.4;

const q = new Quaternion();
const a = new Vector3();
const b = new Vector3();
const p = new Vector3();

/** How far the camera is from the line between two points of a piece at a pose (its own frame, m). */
function distance(pose: { x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number }, from: Vector3Like, to: Vector3Like, camera: Vector3Like): number {
  q.set(pose.qx, pose.qy, pose.qz, pose.qw);
  a.copy(from).applyQuaternion(q);
  b.copy(to).applyQuaternion(q).sub(a);
  p.set(camera.x - pose.x, camera.y - pose.y, camera.z - pose.z).sub(a);
  const l2 = b.lengthSq();
  const t = l2 > 0 ? Math.min(1, Math.max(0, p.dot(b) / l2)) : 0;
  return p.addScaledVector(b, -t).length();
}

/** A knocked piece standing on its pose, `size` along, across and up (m), with an arm of `arm` m out along it at the top: is it in the camera's face? `lift`: how much higher than its pose it's drawn (the hill under it). */
export function pieceInFace(pose: Parameters<typeof distance>[0], size: readonly [number, number, number], arm: number, camera: Vector3Like, lift = 0): boolean {
  const at = { x: camera.x, y: camera.y - lift, z: camera.z };
  const near = IN_FACE + Math.min(1, Math.max(size[0], size[1]) / 2);
  const top = { x: 0, y: size[2], z: 0 };
  return distance(pose, { x: 0, y: 0, z: 0 }, top, at) < near || (arm > 0 && distance(pose, top, { x: arm, y: size[2], z: 0 }, at) < near);
}

/** A box by its middle, `size` along x, y and z (m): the same. */
export function boxInFace(pose: Parameters<typeof distance>[0], size: readonly [number, number, number], camera: Vector3Like, lift = 0): boolean {
  const at = { x: camera.x, y: camera.y - lift, z: camera.z };
  const long = size.indexOf(Math.max(...size));
  const half = { x: 0, y: 0, z: 0 };
  half[(['x', 'y', 'z'] as const)[long]] = size[long] / 2;
  const wide = Math.max(...size.filter((_, i) => i !== long)) / 2;
  return distance(pose, { x: -half.x, y: -half.y, z: -half.z }, half, at) < IN_FACE + Math.min(1, wide);
}
