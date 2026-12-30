/**
 * A cop car, drawn in three goes instead of a dozen or two. A chase has a good ten of them near the
 * player, and as they come from their files each is a body, four wheels, and its head, tail,
 * side and siren lamps, every one of them drawn on its own: a phone spends longer sending
 * those than drawing them. Here the body and the wheels are one mesh, each corner knowing
 * which part it belongs to and the shader putting it where that part is, and the lamps
 * another, each with its own glow, and the lamps' halos a third. It looks and moves the same; the parts are still there
 * (`CarModel`), as places without anything to draw.
 *
 * The model that isn't showing (near or far) is left alone altogether: `rest`.
 */
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, Matrix3, Matrix4, Mesh, MeshLambertMaterial, Object3D, Sphere, SpriteMaterial, Vector2, Vector3, Vector4, type Sprite, type Texture } from 'three';
import type { WheelName } from '../car/spec';
import { withCarShine } from './carShine';
import { LAMPS, prepareCarModel, TOWARD_CAMERA, type CarModel } from './carModel';

/** The moving parts, in the order the shader has them. */
const PARTS = ['body', 'wheelFL', 'wheelFR', 'wheelRL', 'wheelRR'] as const;
/** The lamps drawn together, in the order the shader has them (the first two flash a side at a time). The white ones for reversing are only drawn while they're on. */
const LAMP_NAMES = ['headlights', 'taillights', 'runninglights', 'sirenRed', 'sirenBlue'] as const;
/** How far (m) the body and wheels move from where they rest, at most: the shell is culled by a ball this much bigger. */
const MOVES = 0.6;

/** Halos a car has at most (the shader's list is this long). */
export const MOST_HALOS = 24;

interface Shared {
  shell: BufferGeometry;
  lamps: BufferGeometry;
  halos?: BufferGeometry;
}

/** The joined geometry of each loaded model: every cop of a kind draws the same. */
const joined = new WeakMap<Object3D, Shared>();

/** Several meshes' geometry as one, each moved by `to` (if given) and its corners marked with their piece's number in `mark`. */
export function join(pieces: { mesh: Mesh; id: number; to?: Matrix4 }[], mark: string): BufferGeometry {
  const total = pieces.reduce((n, p) => n + p.mesh.geometry.getAttribute('position').count, 0);
  const corners = pieces.reduce((n, p) => n + (p.mesh.geometry.getIndex()?.count ?? p.mesh.geometry.getAttribute('position').count), 0);
  const position = new Float32Array(total * 3);
  const normal = new Float32Array(total * 3);
  const color = new Float32Array(total * 3).fill(1);
  const shine = new Uint8Array(total);
  const ids = new Uint8Array(total);
  const index = total > 65535 ? new Uint32Array(corners) : new Uint16Array(corners);
  const v = new Vector3();
  const turn = new Matrix3();
  let [at, next] = [0, 0];
  for (const { mesh, id, to } of pieces) {
    const g = mesh.geometry;
    const [p, n, c, s] = ['position', 'normal', 'color', 'shine'].map((name) => g.getAttribute(name) as BufferAttribute | undefined);
    if (to) turn.getNormalMatrix(to);
    for (let i = 0; i < p!.count; i++) {
      v.fromBufferAttribute(p!, i);
      (to ? v.applyMatrix4(to) : v).toArray(position, (at + i) * 3);
      if (n) {
        v.fromBufferAttribute(n, i);
        (to ? v.applyMatrix3(turn).normalize() : v).toArray(normal, (at + i) * 3);
      }
      if (c) color.set([c.getX(i), c.getY(i), c.getZ(i)], (at + i) * 3);
      if (s) shine[at + i] = Math.round(s.getX(i));
      ids[at + i] = id;
    }
    const own = g.getIndex();
    const count = own?.count ?? p!.count;
    for (let i = 0; i < count; i++) index[next + i] = at + (own ? own.getX(i) : i);
    at += p!.count;
    next += count;
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(position, 3));
  g.setAttribute('normal', new BufferAttribute(normal, 3));
  g.setAttribute('color', new BufferAttribute(color, 3));
  g.setAttribute('shine', new BufferAttribute(shine, 1));
  g.setAttribute(mark, new BufferAttribute(ids, 1));
  g.setIndex(new BufferAttribute(index, 1));
  return g;
}

/** The painted shell's material: each corner goes where its part is (`parts`, in the car's frame). */
function shellMaterial(parts: Matrix4[]): MeshLambertMaterial {
  return withCarShine(new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }), 'cop-parts', (shader) => {
    shader.uniforms.uParts = { value: parts };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float copPart;\nuniform mat4 uParts[${PARTS.length}];`)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nmat4 partAt = uParts[int(copPart + 0.5)];\nobjectNormal = mat3(partAt) * objectNormal;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = (partAt * vec4(transformed, 1.0)).xyz;');
  });
}

interface LampState {
  /** Each lamp's own color and its glow (its color times its strength). */
  tint: Color[];
  glow: Color[];
}

/** The lamps' material: carModel.ts `lamp`, with each lamp's own color, glow and flash. */
function lampMaterial(state: LampState, flash: CarModel['flash']): MeshLambertMaterial {
  const material = new MeshLambertMaterial({ vertexColors: true, emissive: '#ffffff', toneMapped: false });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uTint: { value: state.tint }, uGlow: { value: state.glow }, uHead: { value: flash.head }, uTail: { value: flash.tail } });
    const n = LAMP_NAMES.length;
    shader.vertexShader = `attribute float lampId;\nuniform vec3 uTint[${n}];\nuniform vec3 uGlow[${n}];\nuniform vec2 uHead;\nuniform vec2 uTail;\nvarying vec3 vTint;\nvarying vec3 vGlow;\nvarying vec2 vFlash;\nvarying float vLampSide;\n${shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
int lamp = int(lampId + 0.5);
vTint = uTint[lamp];
vGlow = uGlow[lamp];
vFlash = lamp == 0 ? uHead * ${LAMPS.flash.head.toFixed(3)} : lamp == 1 ? uTail * ${LAMPS.flash.tail.toFixed(3)} : vec2(0.0);
vLampSide = position.x;`,
    )}`;
    shader.fragmentShader = `varying vec3 vTint;\nvarying vec3 vGlow;\nvarying vec2 vFlash;\nvarying float vLampSide;\n${shader.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vTint;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance = vGlow * vColor.rgb * (1.0 + (vLampSide > 0.0 ? vFlash.x : vFlash.y));')}`;
  };
  material.customProgramCacheKey = () => 'cop-lamps';
  return material;
}

/** A headlight's wide flare, not a round glow. */
function isFlare(map: Texture): boolean {
  const { width, height } = map.image as { width: number; height: number };
  return width !== height;
}

/** Every halo of a car as one mesh: a square each, with where it is on the body and which one it is. */
function haloQuads(at: Vector3[], halos: Sprite[]): BufferGeometry {
  const g = new BufferGeometry();
  const n = halos.length;
  const [corner, uv, place, tint] = [new Float32Array(n * 12), new Float32Array(n * 8), new Float32Array(n * 16), new Float32Array(n * 16)];
  const index = new Uint16Array(n * 6);
  halos.forEach((sprite, i) => {
    const { color, map } = sprite.material;
    [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].forEach(([x, y], k) => {
      corner.set([x, y, 0], (i * 4 + k) * 3);
      uv.set([x + 0.5, y + 0.5], (i * 4 + k) * 2);
      place.set([at[i].x, at[i].y, at[i].z, i], (i * 4 + k) * 4);
      // The last: a headlight's flare, or a round glow.
      tint.set([color.r, color.g, color.b, isFlare(map!) ? 1 : 0], (i * 4 + k) * 4);
    });
    index.set([0, 1, 2, 0, 2, 3].map((k) => i * 4 + k), i * 6);
  });
  for (const [name, data, size] of [['position', corner, 3], ['uv', uv, 2], ['haloAt', place, 4], ['haloTint', tint, 4]] as const) g.setAttribute(name, new BufferAttribute(data, size));
  g.setIndex(new BufferAttribute(index, 1));
  g.boundingSphere = new Sphere(new Vector3(), Math.max(0, ...at.map((p) => p.length())) + 1.5);
  return g;
}

/** The halos' material: a sprite's (carModel.ts `towardCamera`), each with its own size and strength (`now`: width, height, opacity). */
function haloMaterial(halos: Sprite[], now: Vector4[]): SpriteMaterial {
  const maps = halos.map((s) => s.material.map!);
  const flare = maps.find(isFlare) ?? maps[0];
  const material = new SpriteMaterial({ map: maps.find((m) => !isFlare(m)) ?? maps[0], blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false, fog: false });
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uHalo: { value: now }, uFlare: { value: flare } });
    const put = (code: string, from: string, to: string) => {
      if (!code.includes(from)) throw new Error(`the sprite shader has no "${from}"`);
      return code.replace(from, to);
    };
    let v = put(shader.vertexShader, 'void main() {', `attribute vec4 haloAt;\nattribute vec4 haloTint;\nuniform vec4 uHalo[${MOST_HALOS}];\nvarying vec4 vHalo;\nvarying float vFlare;\nvoid main() {\nvec4 halo = uHalo[int(haloAt.w + 0.5)];\nvHalo = vec4(haloTint.rgb, halo.z);\nvFlare = haloTint.w;`);
    v = put(v, 'vec4 mvPosition = modelMatrix[ 3 ];', 'vec4 mvPosition = modelMatrix * vec4(haloAt.xyz, 1.0);');
    v = put(v, 'vec2( length( modelMatrix[ 0 ].xyz ), length( modelMatrix[ 1 ].xyz ) )', 'halo.xy');
    shader.vertexShader = put(v, 'gl_Position = projectionMatrix * mvPosition;', `${TOWARD_CAMERA}\nif (halo.z <= 0.01) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);`);
    shader.fragmentShader = put(put(put(shader.fragmentShader, 'void main() {', 'varying vec4 vHalo;\nvarying float vFlare;\nuniform sampler2D uFlare;\nvoid main() {'), 'vec4( diffuse, opacity )', 'vHalo'), '#include <map_fragment>', 'diffuseColor *= vFlare > 0.5 ? texture2D(uFlare, vMapUv) : texture2D(map, vMapUv);');
  };
  material.customProgramCacheKey = () => 'cop-halos';
  return material;
}

/** Puts a plain place where a mesh was, with everything that hung on it. */
function hollow(mesh: Object3D): Object3D {
  const place = new Object3D();
  place.name = mesh.name;
  place.position.copy(mesh.position);
  place.rotation.copy(mesh.rotation);
  place.scale.copy(mesh.scale);
  for (const child of [...mesh.children]) place.add(child);
  const parent = mesh.parent!;
  parent.add(place);
  parent.remove(mesh);
  return place;
}

/** A cop's model from its loaded file, like `prepareCarModel`, drawn in three goes. */
export function prepareCopModel(scene: Object3D, blueSirens = false): CarModel {
  const model = prepareCarModel(scene, false, blueSirens);
  const car = model.body.parent!;
  const meshOf = (name: string) => model.root.getObjectByName(name) as Mesh | undefined;
  const shellMeshes = PARTS.map((name) => meshOf(name)!);
  const lampMeshes = LAMP_NAMES.map(meshOf);
  let shared = joined.get(scene);
  if (!shared) {
    for (const m of lampMeshes) m?.updateMatrix();
    shared = {
      shell: join(shellMeshes.map((mesh, id) => ({ mesh, id })), 'copPart'),
      lamps: join(lampMeshes.flatMap((mesh, id) => (mesh ? [{ mesh, id, to: mesh.matrix }] : [])), 'lampId'),
    };
    // Culled as the whole car: the corners are kept in their own part's frame.
    const spread = join(shellMeshes.map((mesh, id) => (mesh.updateMatrix(), { mesh, id, to: mesh.matrix })), 'copPart');
    spread.computeBoundingSphere();
    shared.shell.boundingSphere = spread.boundingSphere!.clone();
    shared.shell.boundingSphere.radius += MOVES;
    joined.set(scene, shared);
  }

  const body = hollow(model.body);
  const wheels = Object.fromEntries(
    PARTS.slice(1).map((name) => {
      const at = hollow(model.wheels[name as WheelName]);
      at.rotation.order = 'YXZ'; // steer around the vertical, then spin around the axle
      return [name, at];
    }),
  ) as CarModel['wheels'];
  const places = [body, ...PARTS.slice(1).map((name) => wheels[name as WheelName])];
  for (const m of lampMeshes) if (m) hollow(m);

  // The halos: out of the scene, only keeping their sizes and strengths (`updateHalos`).
  const { halos: h, sirens: { red, blue }, reverseLens } = model;
  const halos = [...h.head, ...h.tail, ...h.reverse, ...[red, blue].flatMap((s) => (s ? [...s.halos, ...s.front, ...s.rear] : []))].slice(0, MOST_HALOS);
  const spots = halos.map((s) => {
    s.parent!.updateMatrix();
    return s.position.clone().applyMatrix4(s.parent!.matrix);
  });
  for (const s of halos) s.removeFromParent();
  shared.halos ??= haloQuads(spots, halos);
  const now = Array.from({ length: MOST_HALOS }, () => new Vector4());
  const haloLook = haloMaterial(halos, now);
  // (`center`: what three.js asks anything drawn with a sprite's material for.)
  const glows = Object.assign(new Mesh(shared.halos, haloLook), { center: new Vector2(0.5, 0.5) });
  glows.name = 'halos';
  glows.renderOrder = 2;
  glows.onBeforeRender = () =>
    halos.forEach((s, i) => {
      const on = s.visible && (reverseLens?.visible || !h.reverse.includes(s));
      now[i].set(s.scale.x, s.scale.y, on ? s.material.opacity : 0, 0);
    });
  body.add(glows);

  const parts = places.map(() => new Matrix4());
  const shellLook = shellMaterial(parts);
  const shell = new Mesh(shared.shell, shellLook);
  shell.name = 'shell';
  shell.receiveShadow = true;
  shell.onBeforeRender = () => places.forEach((p, i) => parts[i].copy(p.matrix));
  car.add(shell);

  const looks = [model.lamps.head, model.lamps.tail, model.lamps.running, model.sirens.red?.material, model.sirens.blue?.material];
  const state: LampState = { tint: looks.map(() => new Color()), glow: looks.map(() => new Color()) };
  const lampLook = lampMaterial(state, model.flash);
  const lamp = new Mesh(shared.lamps, lampLook);
  lamp.name = 'lamps';
  lamp.receiveShadow = true;
  lamp.onBeforeRender = () =>
    looks.forEach((m, i) => {
      if (!m) return;
      state.tint[i].copy(m.color);
      state.glow[i].copy(m.emissive).multiplyScalar(m.emissiveIntensity);
    });
  body.add(lamp);

  // Only the body and the wheels move by themselves; the rest never leaves its place on them.
  model.root.traverse((o) => {
    if (o === model.root || places.includes(o)) return;
    o.updateMatrix();
    o.matrixAutoUpdate = false;
  });
  model.shell.dispose();
  const { dispose } = model;
  return {
    ...model,
    body,
    wheels,
    shell: shellLook,
    dispose: () => {
      dispose();
      shellLook.dispose();
      lampLook.dispose();
      haloLook.dispose();
    },
  };
}

/** Lets a model that isn't showing be (`resting`): nothing in it is worked out until it's needed again. */
export function rest(model: CarModel, resting: boolean) {
  const root = model.root as Object3D & { resting?: boolean };
  if (root.resting === undefined) {
    const update = root.updateMatrixWorld.bind(root);
    root.updateMatrixWorld = (force) => {
      if (!root.resting) update(force);
    };
  }
  // Its car may have moved on, and stopped, in the meantime.
  if (root.resting && !resting) root.matrixWorldNeedsUpdate = true;
  root.resting = resting;
}
