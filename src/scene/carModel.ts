/**
 * Helpers for drawing the car: its model ready for the scene (with glowing lamps and
 * shiny paint, glass and rims, see carShine.ts), and the soft shadow under it.
 *
 * Lamps glow by their material's emissive color, not by real lights: headlights a soft
 * warm white, tail lights a dim red that flares while braking. Real light sources would
 * add shading work to every lit pixel of the city; what they throw on the road at night
 * is drawn flat (roadLights.ts). Lamps skip tone mapping: the filmic curve squeezes saturated red
 * toward one ceiling, so a dim and a bright tail light would look the same.
 *
 * Each lamp also gets a halo: a glow on a camera-facing sprite, added on top of the scene
 * (additive), so light seems to spill past the lamp. Headlights get a flare (a round core
 * with a thin horizontal streak, like a camera lens catches a lamp); tail halos are round
 * and grow and brighten while braking; the white reverse lights show only while backing up
 * (a lit lens lying over the unlit one in the body). A lamp's glow is tinted by its vertex
 * colors, so one material lights a tail lamp's red lens and the brighter line in it. Halos fade out as their lamp turns away from the
 * camera, so headlights don't glow through the car seen from behind. A cop's roof light
 * bar (car/sirens.ts) has a lamp material for each half (red and blue, or both blue) whose
 * glow `updateSirens` sets each frame, with a halo over each lamp of the bar, seen from all
 * around; with it on, the head and tail lamps and the white reverse section flash a side at a
 * time inside their housings (`setLampFlash`: one material for both sides still, its shader
 * brightens the side it's told to). Each halo is drawn
 * pulled toward the camera (`HALO.toward`): it used to sit just in front of its lamp and
 * the car's own bumper cut it off at most angles; buildings, always farther away than
 * that, still hide it.
 *
 * The car doesn't cast into the sun's shadow map: that map is re-rendered at most every
 * few frames while things move (Sun.tsx), so a fast car's shadow would trail behind it.
 * A soft dark patch under the car (contactShadow.ts) follows it every frame, works on Low
 * where shadow maps are off, and costs one draw call. Buildings still shade the car.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  DoubleSide,
  Group,
  LinearFilter,
  type Material,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  RGBAFormat,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  Vector2,
  Vector3,
  type Object3D,
} from 'three';
import { restLift, type CarSpec, type WheelName } from '../car/spec';
import { sirenSpots, type LampFlash, type SirenGlow } from '../car/sirens';
import { contactMaterial, OVER_LIGHTS, SHADOW_LIFT, shadowQuad, sunShadowMaterial } from './contactShadow';
import { LOOK } from './look';
import { withCarShine } from './carShine';

export interface CarModel {
  root: Group;
  /** The body (with its lamps), posed separately from the wheels for pitch and roll. */
  body: Object3D;
  wheels: Record<WheelName, Object3D>;
  /** The brake calipers, on the cars that have them: they go up and down and steer with their wheel, without spinning (`poseCaliper`). */
  calipers: Partial<Record<WheelName, Object3D>>;
  lamps: { head: MeshLambertMaterial; tail: MeshLambertMaterial; reverse: MeshBasicMaterial; running: MeshLambertMaterial | null };
  halos: { head: Sprite[]; tail: Sprite[]; reverse: Sprite[] };
  /** How far into a flash the lamps are (0..1), x on the car's left and y on its right (car/sirens.ts `lampFlash`); for the reverse lights, how lit each is. */
  flash: { head: Vector2; tail: Vector2; reverse: Vector2 };
  /** The lit reverse lenses, shown while backing up (the unlit ones are part of the body). */
  reverseLens: Mesh | null;
  /** The roof light bar's two halves, on the cars that have one (`red` may be a blue one too: `blueSirens`). */
  sirens: { red: SirenLamp | null; blue: SirenLamp | null };
  /** The painted shell's material (everything but the lamps): its indoor setting (carShine.ts `setCarIndoor`). */
  shell: MeshLambertMaterial;
  dispose: () => void;
}

export interface SirenLamp {
  material: MeshLambertMaterial;
  halos: Sprite[];
  /** Over its blinkers in the grille and bumper, and in the rear window, if it has any: smaller, seen from that end (`updateHalos`). */
  front: Sprite[];
  rear: Sprite[];
  /** Its glow when off and at full flash. */
  glow: { off: number; on: number };
  /** This frame's glow (0..1). */
  level: number;
}

/** Halo size (m) and strength: tail halos dim and small, bigger and full while braking; headlights in between. */
export const HALO = {
  tail: { color: '#ff3a22', idle: { size: 0.4, opacity: 0.3 }, braking: { size: 0.8, opacity: 0.65 } },
  /** Headlight flares: `size` is the core's height; the streak runs FLARE.aspect times as wide. */
  head: { color: '#fff1d0', size: 0.7, opacity: 0.75 },
  reverse: { color: '#ffffff', size: 0.45, opacity: 0.55 },
  /** Light bar halos at full flash (they shrink and fade with the lamp). */
  siren: { red: '#ff2a1a', blue: '#2f62ff', size: 1.1, opacity: 0.85 },
  /** The same over the blinkers in the grille, bumper and rear window. */
  blinker: { size: 0.6, opacity: 0.8 },
  /** At the height of a cop's flash: the headlights' and tail lamps' halos, and the white section's. */
  flash: { head: { size: 1.35, opacity: 1 }, tail: { size: 0.85, opacity: 0.75 }, white: { size: 0.75, opacity: 0.95 } },
  /** How far in front of the lamp face the glow sits (m). */
  offset: 0.15,
  /** How far toward the camera the glow is drawn (m), so the car's own body never cuts it off. */
  toward: 0.6,
};

/** Lamp glow (its color and strength, times the lamp's vertex colors): headlights always on, tail lights dim, brighter when braking, reverse lights off unless backing up. */
export const LAMPS = {
  head: { color: '#fff1d0', intensity: 0.85 },
  tail: { color: '#ffffff', idle: 0.7, braking: 2.6 },
  reverse: { color: '#ffffff' },
  /** How much brighter a cop's lamps get at the height of a flash (added, in shares of their usual glow). */
  flash: { head: 3.2, tail: 2.8 },
  /** Light bar lamps: a faint glow when off, `on` at full flash. */
  siren: { red: '#ff1a10', blue: '#2a5cff', off: 0.06, on: 3 },
  /** An all blue bar's lamps (`blueSirens`), smoked: black until they flash (`color` times the lens's blue). */
  smoked: { color: '#141414', off: 0, on: 4.5 },
};

/** The headlight flare texture: a round core and a horizontal streak, `aspect` times as wide as tall. */
export const FLARE = { aspect: 4, streak: { thickness: 0.06, strength: 0.55 } };

const WHEEL_NAMES: WheelName[] = ['wheelFL', 'wheelFR', 'wheelRL', 'wheelRR'];

/** GLTF keeps custom attributes with a leading underscore: `_shine` back to `shine` (0 where missing). */
export function restoreShine(geometry: BufferGeometry) {
  if (geometry.getAttribute('shine')) return;
  const loaded = geometry.getAttribute('_shine');
  geometry.setAttribute('shine', loaded ?? new BufferAttribute(new Float32Array(geometry.getAttribute('position').count), 1));
  if (loaded) geometry.deleteAttribute('_shine');
}

/**
 * A copy of the loaded model with the city's flat Lambert look (colors are per vertex), plus
 * the shine. `studio`: for the Showroom, always in bright light (carShine.ts). `blueSirens`:
 * both halves of its light bar are blue.
 */
export function prepareCarModel(scene: Object3D, studio = false, blueSirens = false): CarModel {
  const root = new Group();
  root.add(scene.clone(true));
  // Both sides: the model is a thin shell, and from a camera pressed close to it (backing
  // into a wall) the inside of the far panels would otherwise show through as holes.
  const material = withCarShine(new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }), 'player', undefined, studio);
  const lamp = (color: string, intensity: number, sides?: Flashing) =>
    tintedGlow(new MeshLambertMaterial({ vertexColors: true, emissive: color, emissiveIntensity: intensity, toneMapped: false }), sides);
  const flash = { head: new Vector2(), tail: new Vector2(), reverse: new Vector2() };
  const head = lamp(LAMPS.head.color, LAMPS.head.intensity, { level: flash.head, gain: LAMPS.flash.head });
  const tail = lamp(LAMPS.tail.color, LAMPS.tail.idle, { level: flash.tail, gain: LAMPS.flash.tail });
  // The light blades and bumper lamps some cops have: on like the headlights, but never flashing.
  const running = root.getObjectByName('runninglights') ? lamp(LAMPS.head.color, LAMPS.head.intensity) : null;
  const reverse = oneSideLit(new MeshBasicMaterial({ color: LAMPS.reverse.color, toneMapped: false }), flash.reverse);
  const sirenRed = root.getObjectByName('sirenRed') ? lamp(blueSirens ? LAMPS.siren.blue : LAMPS.siren.red, blueSirens ? LAMPS.smoked.off : LAMPS.siren.off) : null;
  const sirenBlue = root.getObjectByName('sirenBlue') ? lamp(LAMPS.siren.blue, blueSirens ? LAMPS.smoked.off : LAMPS.siren.off) : null;
  if (blueSirens) for (const m of [sirenRed, sirenBlue]) m?.color.set(LAMPS.smoked.color);
  const lampMaterials: Record<string, Material | null> = { headlights: head, taillights: tail, reverselights: reverse, runninglights: running, sirenRed, sirenBlue };
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    restoreShine(mesh.geometry);
    mesh.material = lampMaterials[mesh.name] ?? material;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
  });
  const body = root.getObjectByName('body');
  if (!body) throw new Error('car model has no body');
  const { glow, flare } = glowTextures();
  const haloMaterial = (color: string, map: DataTexture) => towardCamera(new SpriteMaterial({ map, color, blending: AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false, fog: false }));
  // A material each side, so each can flash on its own.
  const pair = (color: string, map: DataTexture) => [haloMaterial(color, map), haloMaterial(color, map)];
  const tailHalo = pair(HALO.tail.color, glow);
  const headHalo = pair(HALO.head.color, flare);
  const reverseHalo = pair(HALO.reverse.color, glow);
  const part = (name: string) => root.getObjectByName(name) as Mesh | undefined;
  const halos = {
    tail: addHalos(part('taillights'), tailHalo, -HALO.offset),
    head: addHalos(part('headlights'), headHalo, HALO.offset),
    reverse: addHalos(part('reverselights'), reverseHalo, -HALO.offset),
  };
  const reverseLens = part('reverselights') ?? null;
  if (reverseLens) reverseLens.visible = false;
  // A material for the roof bar's, and one each for the front and the rear blinkers', which also fade with the angle.
  const sirenHalo = (color: string) => [0, 1, 2].map(() => haloMaterial(color, glow));
  const redHalo = sirenRed && sirenHalo(blueSirens ? HALO.siren.blue : HALO.siren.red);
  const blueHalo = sirenBlue && sirenHalo(HALO.siren.blue);
  const sirenLamp = (name: string, m: MeshLambertMaterial | null, haloMats: SpriteMaterial[] | null): SirenLamp | null => {
    const mesh = root.getObjectByName(name) as Mesh | undefined;
    if (!m || !haloMats || !mesh?.isMesh) return null;
    const g = mesh.geometry;
    const spots = (low: boolean) => sirenSpots(g.getAttribute('position').array, g.getIndex()?.array ?? null, low);
    const low = spots(true);
    const [halos, front, rear] = [spots(false), low.filter((p) => p[2] > 0), low.filter((p) => p[2] <= 0)].map((at, i) => at.map(([x, y, z]) => {
      const sprite = new Sprite(haloMats[i]);
      sprite.position.set(x, y, z);
      sprite.renderOrder = 2;
      sprite.visible = false;
      mesh.add(sprite);
      return sprite;
    }));
    return { material: m, halos, front, rear, glow: blueSirens ? LAMPS.smoked : LAMPS.siren, level: 0 };
  };
  const sirens = { red: sirenLamp('sirenRed', sirenRed, redHalo), blue: sirenLamp('sirenBlue', sirenBlue, blueHalo) };
  const wheels = {} as Record<WheelName, Object3D>;
  const calipers: CarModel['calipers'] = {};
  for (const name of WHEEL_NAMES) {
    const wheel = root.getObjectByName(name);
    if (!wheel) throw new Error(`car model has no ${name}`);
    wheel.rotation.order = 'YXZ'; // steer around the vertical, then spin around the axle
    wheels[name] = wheel;
    const caliper = root.getObjectByName(name.replace('wheel', 'caliper'));
    if (caliper) calipers[name] = caliper;
  }
  return {
    root,
    body,
    wheels,
    calipers,
    lamps: { head, tail, reverse, running },
    halos,
    flash,
    reverseLens,
    sirens,
    shell: material,
    dispose: () => {
      [material, head, tail, reverse, running, ...tailHalo, ...headHalo, ...reverseHalo, sirenRed, sirenBlue, ...(redHalo ?? []), ...(blueHalo ?? [])].forEach((m) => m?.dispose());
    },
  };
}

/** A lamp that flashes a side at a time: `level` x on the car's left and y on its right (0..1), `gain` the glow added at 1, in shares of the usual. */
interface Flashing {
  level: Vector2;
  gain: number;
}

const SIDE_VERTEX = '#include <begin_vertex>\nvLampSide = position.x;';

/** Draws a flat lamp only on the sides that are on (x the car's left, y its right): off, the unlit lens under it shows. */
function oneSideLit(material: MeshBasicMaterial, sides: Vector2): MeshBasicMaterial {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSides = { value: sides };
    shader.vertexShader = `varying float vLampSide;\n${shader.vertexShader.replace('#include <begin_vertex>', SIDE_VERTEX)}`;
    shader.fragmentShader = `uniform vec2 uSides;\nvarying float vLampSide;\n${shader.fragmentShader.replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\nif ((vLampSide > 0.0 ? uSides.x : uSides.y) < 0.5) discard;')}`;
  };
  material.customProgramCacheKey = () => 'lamp-one-side';
  return material;
}

/** Tints a lamp's glow with its vertex colors, and flashes it (`sides`). */
function tintedGlow<M extends MeshLambertMaterial>(material: M, sides?: Flashing): M {
  material.onBeforeCompile = (shader) => {
    const glow = '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vColor.rgb;';
    if (sides) {
      shader.uniforms.uSides = { value: sides.level };
      shader.uniforms.uGain = { value: sides.gain };
      shader.vertexShader = `varying float vLampSide;\n${shader.vertexShader.replace('#include <begin_vertex>', SIDE_VERTEX)}`;
      shader.fragmentShader = `uniform vec2 uSides;\nuniform float uGain;\nvarying float vLampSide;\n${shader.fragmentShader.replace('#include <emissivemap_fragment>', `${glow}\ntotalEmissiveRadiance *= 1.0 + uGain * (vLampSide > 0.0 ? uSides.x : uSides.y);`)}`;
    } else shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', glow);
  };
  material.customProgramCacheKey = () => (sides ? 'lamp-tinted-glow-sides' : 'lamp-tinted-glow');
  return material;
}

/** The lamps' flash for this frame (car/sirens.ts `lampFlash`), after `setReverseLights`; the halos follow in `updateHalos`. Backing up, the white section just stays on. */
export function setLampFlash(model: CarModel, flash: LampFlash, reversing: boolean) {
  model.flash.head.set(flash.head[0], flash.head[1]);
  model.flash.tail.set(flash.tail[0], flash.tail[1]);
  if (reversing) return;
  model.flash.reverse.set(flash.white[0], flash.white[1]);
  if (model.reverseLens) model.reverseLens.visible = Math.max(flash.white[0], flash.white[1]) >= 0.5;
}

/**
 * The body down on its wheels, for a car on the new physics (`spec`; null leaves it): the
 * models are drawn `restLift` over the road (the old physics hung its cars that much lower),
 * but there a car's origin is on the road and its wheels are placed from it.
 */
export function sitOnRoad(model: CarModel, spec: CarSpec | null): CarModel {
  if (spec) model.body.position.y += restLift(spec);
  return model;
}

/** Puts a wheel's brake caliper, if it has one, where its wheel is: the same height and steering, no spin. */
export function poseCaliper(model: CarModel, name: WheelName) {
  const caliper = model.calipers[name];
  if (!caliper) return;
  caliper.position.y = model.wheels[name].position.y;
  caliper.rotation.y = model.wheels[name].rotation.y;
}

/** Brake lights on or off. */
export function setBrakeLights(model: CarModel, on: boolean) {
  model.lamps.tail.emissiveIntensity = on ? LAMPS.tail.braking : LAMPS.tail.idle;
}

/** Reverse lights on (backing up) or off. */
export function setReverseLights(model: CarModel, on: boolean) {
  model.flash.reverse.setScalar(on ? 1 : 0);
  if (model.reverseLens) model.reverseLens.visible = on;
}

/** The light bar's glow for this frame (car/sirens.ts `sirenGlow`): lamps and halos. */
export function updateSirens(model: CarModel, glow: SirenGlow) {
  setSiren(model.sirens.red, glow.red);
  setSiren(model.sirens.blue, glow.blue);
}

function setSiren(lamp: SirenLamp | null, level: number) {
  if (!lamp) return;
  lamp.level = level;
  lamp.material.emissiveIntensity = lamp.glow.off + (lamp.glow.on - lamp.glow.off) * level;
  setHalos(lamp.halos, HALO.siren.size * (0.6 + 0.4 * level), HALO.siren.opacity * level);
}

/**
 * Halo size and strength for this frame. `facingTail` and `facingHead` are how directly
 * the back and the front of the car face the camera (0..1).
 */
export function updateHalos(model: CarModel, braking: boolean, facingTail: number, facingHead: number, reversing = false) {
  const t = braking ? HALO.tail.braking : HALO.tail.idle;
  const fromBack = Math.sqrt(Math.max(0, facingTail));
  const fromFront = Math.sqrt(Math.max(0, facingHead));
  flashHalos(model.halos.tail, t, HALO.flash.tail, model.flash.tail, fromBack);
  flashHalos(model.halos.head, HALO.head, HALO.flash.head, model.flash.head, fromFront, FLARE.aspect);
  for (const s of [model.sirens.red, model.sirens.blue]) {
    if (!s) continue;
    const size = HALO.blinker.size * (0.6 + 0.4 * s.level);
    setHalos(s.front, size, HALO.blinker.opacity * s.level * fromFront);
    setHalos(s.rear, size, HALO.blinker.opacity * s.level * fromBack);
  }
  if (reversing) setHalos(model.halos.reverse, HALO.reverse.size, HALO.reverse.opacity * fromBack);
  else flashHalos(model.halos.reverse, { size: HALO.reverse.size, opacity: 0 }, HALO.flash.white, model.flash.reverse, fromBack);
}

interface Glow {
  size: number;
  opacity: number;
}

/** Halos between their usual look and a flash's, by how far into it their side is (`level`, 0..1); `facing` fades them with the angle. */
function flashHalos(sprites: Sprite[], usual: Glow, flash: Glow, level: Vector2, facing: number, aspect = 1) {
  for (const sprite of sprites) {
    const u = sprite.position.x >= 0 ? level.x : level.y;
    setHalo(sprite, usual.size + (flash.size - usual.size) * u, (usual.opacity + (flash.opacity - usual.opacity) * u) * facing, aspect);
  }
}

function setHalos(sprites: Sprite[], size: number, opacity: number) {
  for (const sprite of sprites) setHalo(sprite, size, opacity);
}

function setHalo(sprite: Sprite, size: number, opacity: number, aspect = 1) {
  sprite.scale.set(size * aspect, size, 1);
  sprite.material.opacity = opacity;
  sprite.visible = opacity > 0.01;
}

/** Pitch and roll of the body (radians; see car/bodyMotion.ts), and how far it's lifted off its wheels (m; car/archRoom.ts). */
export function poseBody(model: CarModel, pitch: number, roll: number, up = 0) {
  model.body.rotation.set(pitch, 0, roll);
  const rest: number = (model.body.userData.restY ??= model.body.position.y);
  model.body.position.y = rest + up;
}

/** The lamps' glow textures, made once for every car (a cop coming in mid-chase made its own, and sent them to the graphics card, four times over). */
let textures: { glow: DataTexture; flare: DataTexture } | null = null;
function glowTextures() {
  return (textures ??= { glow: haloTexture(), flare: flareTexture() });
}

/** A soft round glow: white, fully opaque in the middle, fading to nothing at the edge. */
export function haloTexture(size = 64): DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) / (size / 2);
      const a = r >= 1 ? 0 : (1 - r) ** 2;
      data.set([255, 255, 255, Math.round(a * 255)], (y * size + x) * 4);
    }
  }
  const tex = new DataTexture(data, size, size, RGBAFormat);
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/**
 * The headlight flare: a round core (height of the texture) and a thin horizontal streak
 * across the whole width, fading toward its ends. White; the sprite tints it.
 */
export function flareTexture(height = 32): DataTexture {
  const width = height * FLARE.aspect;
  const data = new Uint8Array(width * height * 4);
  const { thickness, strength } = FLARE.streak;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // In units of the texture's height, from the middle: u across, v up.
      const u = (x + 0.5 - width / 2) / height;
      const v = (y + 0.5 - height / 2) / height;
      const r = Math.hypot(u, v) / 0.5;
      const core = r >= 1 ? 0 : (1 - r) ** 2;
      const streak = strength * Math.exp(-((v / thickness) ** 2)) * Math.max(0, 1 - Math.abs(u) / (FLARE.aspect / 2)) ** 1.5;
      data.set([255, 255, 255, Math.round(Math.min(1, core + streak) * 255)], (y * width + x) * 4);
    }
  }
  const tex = new DataTexture(data, width, height, RGBAFormat);
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** A sprite's last line, drawn `HALO.toward` meters closer to the camera. */
export const TOWARD_CAMERA = `mvPosition.xyz += normalize( - mvPosition.xyz ) * min( ${HALO.toward.toFixed(2)}, 0.5 * length( mvPosition.xyz ) );
gl_Position = projectionMatrix * mvPosition;`;

/** A halo material drawn HALO.toward meters closer to the camera than it is (same spot on screen). */
function towardCamera(material: SpriteMaterial): SpriteMaterial {
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace(
      'gl_Position = projectionMatrix * mvPosition;',
      TOWARD_CAMERA,
    );
  };
  material.customProgramCacheKey = () => 'halo-toward-camera';
  return material;
}

/** Triangles nearer the car's middle than this share of its outermost lamp don't count for its side's center: a brake light over the rear window. */
const MIDDLE_LAMP = 0.35;

/** Centers of the lamps on the car's left (+x) and right side, in the lamp mesh's frame: the middle of what shows, so a big lens counts for more than a small one with many corners. */
export function lampCenters(geometry: BufferGeometry): Vector3[] {
  const pos = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  let widest = 0;
  for (let i = 0; i < pos.count; i++) widest = Math.max(widest, Math.abs(pos.getX(i)));
  const sums = [new Vector3(), new Vector3()];
  const sizes = [0, 0];
  for (let i = 0; i < (index?.count ?? pos.count); i += 3) {
    [a, b, c].forEach((v, k) => v.fromBufferAttribute(pos, index ? index.getX(i + k) : i + k));
    const middle = new Vector3().add(a).add(b).add(c).divideScalar(3);
    if (Math.abs(middle.x) < widest * MIDDLE_LAMP) continue;
    const size = b.sub(a).cross(c.sub(a)).length();
    const side = middle.x >= 0 ? 0 : 1;
    sums[side].addScaledVector(middle, size);
    sizes[side] += size;
  }
  return sums.flatMap((v, i) => (sizes[i] > 0 ? [v.divideScalar(sizes[i])] : []));
}

/** One halo sprite per lamp (the left one's material first, if the sides have their own), `dz` meters in front of (or behind) it, attached to the lamp mesh. */
function addHalos(lamp: Mesh | undefined, materials: SpriteMaterial[], dz: number): Sprite[] {
  if (!lamp) return [];
  return lampCenters(lamp.geometry).map((c) => {
    const sprite = new Sprite(materials[c.x >= 0 ? 0 : materials.length - 1]);
    sprite.position.set(c.x, c.y, c.z + dz);
    sprite.renderOrder = 2;
    lamp.add(sprite);
    return sprite;
  });
}

/** The contact shadow under a car, the size of its footprint. */
export function contactShadow(spec: CarSpec): Mesh<BufferGeometry, ShaderMaterial> {
  const mesh = shadowPatch(contactMaterial());
  mesh.renderOrder = OVER_LIGHTS;
  mesh.scale.set(spec.halfExtents[0] * 2, 1, spec.halfExtents[2] * 2);
  return mesh;
}

function shadowPatch(material: ShaderMaterial): Mesh<BufferGeometry, ShaderMaterial> {
  const mesh = new Mesh(shadowQuad(), material);
  // Its edge is wider than the square three.js would test against the view.
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}

/** Puts the contact shadow at a ground height under the car, turned with it; hidden when no wheel touches the ground. */
export function placeShadow(shadow: Mesh, x: number, groundY: number | null, z: number, yaw: number) {
  shadow.visible = groundY !== null;
  if (groundY === null) return;
  shadow.position.set(x, groundY + SHADOW_LIFT.contact, z);
  shadow.rotation.set(0, yaw, 0);
}

/** The car's shadow from the sun, drawn every frame (placed by `placeSunShadow`). */
export function sunShadowMesh(): Mesh<BufferGeometry, ShaderMaterial> {
  return shadowPatch(sunShadowMaterial());
}

/** Puts the sun-cast shadow under the car (its shader throws it away from the sun); hidden off the ground, and in the shade (`sun` 0). */
export function placeSunShadow(shadow: Mesh, x: number, groundY: number | null, z: number, yaw: number, spec: CarSpec, sun = 1) {
  shadow.visible = groundY !== null && sun * LOOK.now.sunPatch > 0.01;
  if (groundY === null) return;
  shadow.position.set(x, groundY + SHADOW_LIFT.sun, z);
  shadow.rotation.set(0, yaw, 0);
  shadow.scale.set(spec.halfExtents[0] * 2, Math.max(sun, 1e-3), spec.halfExtents[2] * 2);
}

/** After a reset the car blinks for `duration` seconds, `rate` times a second, so it's clear it moved (it no longer drops into place). */
export const BLINK = { duration: 1, rate: 8 };

/** Shows or hides the car for the blink, `since` seconds after the last reset. */
export function blinkAfterReset(model: { root: { visible: boolean } }, since: number) {
  model.root.visible = !(since >= 0 && since < BLINK.duration && Math.floor(since * BLINK.rate * 2) % 2 === 1);
}
