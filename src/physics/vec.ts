/**
 * Small vector and quaternion helpers for the car model (plain objects, no engine or
 * three.js types), so the same code runs on any physics engine and in tests. Pure.
 */
import { hypot3 } from '../map/hypot';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale = (a: Vec3, k: number): Vec3 => ({ x: a.x * k, y: a.y * k, z: a.z * k });
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a: Vec3, b: Vec3): Vec3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
export const length = (a: Vec3): number => hypot3(a.x, a.y, a.z);
export function normalize(a: Vec3): Vec3 {
  const l = length(a);
  return l > 1e-9 ? scale(a, 1 / l) : v3();
}
/** `a` with its part along unit `n` removed. */
export const flatten = (a: Vec3, n: Vec3): Vec3 => sub(a, scale(n, dot(a, n)));

/** `v` turned by `q`. */
export function rotate(q: Quat, v: Vec3): Vec3 {
  // v + 2w(q×v) + 2 q×(q×v)
  const t = scale(cross(q, v), 2);
  return add(add(v, scale(t, q.w)), cross(q, t));
}
/** `v` turned by the inverse of `q`. */
export const unrotate = (q: Quat, v: Vec3): Vec3 => rotate({ x: -q.x, y: -q.y, z: -q.z, w: q.w }, v);

/**
 * The same, written into `o` instead of a new vector: a chase has some twenty cars stepping sixty times a second,
 * and a new vector for every sum in them kept the garbage collector busy. `o` may be one of the others.
 */
export const spare = (): Vec3 => ({ x: Number.NaN, y: Number.NaN, z: Number.NaN });
export function put(o: Vec3, x: number, y: number, z: number): Vec3 {
  o.x = x;
  o.y = y;
  o.z = z;
  return o;
}
/** `a` and `k` times `b`. */
export const putAdd = (o: Vec3, a: Vec3, b: Vec3, k = 1): Vec3 => put(o, a.x + b.x * k, a.y + b.y * k, a.z + b.z * k);
export const putSub = (o: Vec3, a: Vec3, b: Vec3): Vec3 => put(o, a.x - b.x, a.y - b.y, a.z - b.z);
export const putScaled = (o: Vec3, a: Vec3, k: number): Vec3 => put(o, a.x * k, a.y * k, a.z * k);
export const putCross = (o: Vec3, a: Vec3, b: Vec3): Vec3 => put(o, a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export function putUnit(o: Vec3, a: Vec3): Vec3 {
  const l = length(a);
  return l > 1e-9 ? putScaled(o, a, 1 / l) : put(o, 0, 0, 0);
}
/** `a` with its part along unit `n` removed. */
export function putFlat(o: Vec3, a: Vec3, n: Vec3): Vec3 {
  const d = dot(a, n);
  return put(o, a.x - n.x * d, a.y - n.y * d, a.z - n.z * d);
}
/** (x, y, z) turned by the quaternion (qx, qy, qz, w). */
function putTurned(o: Vec3, qx: number, qy: number, qz: number, w: number, x: number, y: number, z: number): Vec3 {
  const tx = (qy * z - qz * y) * 2;
  const ty = (qz * x - qx * z) * 2;
  const tz = (qx * y - qy * x) * 2;
  return put(o, x + tx * w + (qy * tz - qz * ty), y + ty * w + (qz * tx - qx * tz), z + tz * w + (qx * ty - qy * tx));
}
export const putRotated = (o: Vec3, q: Quat, x: number, y: number, z: number): Vec3 => putTurned(o, q.x, q.y, q.z, q.w, x, y, z);
export const putUnrotated = (o: Vec3, q: Quat, v: Vec3): Vec3 => putTurned(o, -q.x, -q.y, -q.z, q.w, v.x, v.y, v.z);

/** A turn of `angle` about the vertical (+y). */
export const yawQuat = (angle: number): Quat => ({ x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) });

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
