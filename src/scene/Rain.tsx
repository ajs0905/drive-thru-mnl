/**
 * Falling rain and its splashes, two instanced draws that wrap round the camera in the vertex
 * shader (nothing is moved by the CPU). Under a flyover the drops close by are left out, and inside a parking building all of them.
 */
import { addAfterEffect, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, Vector3 } from 'three';
import { HILL_GLSL, HILL_UNIFORMS } from './hillShader';
import { lightQuad } from './lightMaterials';
import { LensDrops } from './lensDrops';
import { LOOK_UNIFORM, LOOK_VERTEX } from './look';
import { dropStreet, keepStreet } from './streetMirror';
import { rainHere, WEATHER } from './weather';

/** At the hardest: drops close round the camera, sheets of several thin streaks each farther off, and splashes. Fewer on Low. */
const FULL = { drops: 5600, sheets: 1500, splashes: 1400 };
const LIGHT = { drops: 3400, sheets: 650, splashes: 500 };

function seeded(count: number) {
  const quad = lightQuad();
  const g = new InstancedBufferGeometry();
  g.index = quad.index;
  g.setAttribute('position', quad.getAttribute('position'));
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
  g.setAttribute('seed', new InstancedBufferAttribute(seed, 4));
  return g;
}

/** The height of the street the player is on (m): splashes land there. */
const FLOOR = { value: 0 };

function material(vertex: string, fragment: string, drift: { value: Vector3 }) {
  return new ShaderMaterial({
    uniforms: { look: LOOK_UNIFORM, ...HILL_UNIFORMS, drift, rainFloor: FLOOR },
    vertexShader: `#include <common>
#include <logdepthbuf_pars_vertex>
${LOOK_VERTEX}
${HILL_GLSL}
attribute vec4 seed;
uniform vec3 drift;
uniform float rainFloor;
varying vec2 vAt;
varying float vFade;
varying float vLife;
void main() {
  vAt = position.xz;
  vLife = 0.0;
${vertex}
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `#include <common>
#include <logdepthbuf_pars_fragment>
${LOOK_VERTEX}
varying vec2 vAt;
varying float vFade;
varying float vLife;
void main() {
  #include <logdepthbuf_fragment>
  // Water takes the sky's light, a little brighter than the haze it falls through.
  vec3 c = mix(lookSky(vec3(0.0, 0.25, 0.97)), lookSky(vec3(0.97, 0.25, 0.0)), 0.5) * 0.7 + vec3(0.28, 0.28, 0.31) * mix(1.0, 0.85, lookNight);
${fragment}
  gl_FragColor = vec4(c, a);
}`,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    side: 2,
  });
}

/** `full`: more of it, and the street shows in the puddles (Medium and High; on Low they show the sky's colors only). */
export function Rain({ full, floor }: { full: boolean; floor?: () => number }) {
  const many = full ? FULL : LIGHT;
  const built = useMemo(() => {
    const drift = { value: new Vector3() };
    const drops = new Mesh(
      seeded(many.drops),
      material(
        `  // Half fill a small box round the camera, half a wide one, so near and far rain are both there.
  vec3 box = vec3(38.0, 20.0, 38.0) * (seed.w < 0.4 ? 0.42 : 1.0);
  vec3 fall = vec3(1.4, -16.0 - 6.0 * seed.w, 0.8);
  vec3 p = mod(seed.xyz * box + fall * lookTime - cameraPosition, box) - box * 0.5 + cameraPosition;
  vec3 way = normalize(fall - drift);
  vec3 side = normalize(cross(way, cameraPosition - p));
  float dist = distance(p, cameraPosition);
  float quick = min(length(fall - drift) / 17.0, 1.9);
  p += way * position.z * (0.2 + 0.22 * seed.w) * quick + side * position.x * max(0.005, dist * 0.0009);
  vFade = smoothstep(0.8, 2.6, dist) * (1.0 - smoothstep(box.x * 0.3, box.x * 0.52, dist)) * step(rainFloor + hillAt(p.xz) + 0.1, p.y);
  vFade *= mix(1.0, smoothstep(9.0, 14.0, dist), lookRoof) / quick;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);`,
        `  float a = (1.0 - vAt.x * vAt.x) * smoothstep(-1.0, 0.2, vAt.y) * smoothstep(1.0, 0.7, vAt.y) * vFade * mix(0.6, 0.42, lookNight);`,
        drift,
      ),
    );
    const splashes = new Mesh(
      seeded(many.splashes),
      material(
        `  float beat = lookTime * (2.6 + seed.w) + seed.z * 9.0;
  vLife = fract(beat);
  // A new spot each time, on the ground round the camera.
  vec2 at = fract(seed.xy + vec2(lookHash(vec2(floor(beat), seed.x * 91.0)), lookHash(vec2(seed.y * 57.0, floor(beat)))));
  vec2 spot = mod(at * 44.0 - cameraPosition.xz, 44.0) - 22.0 + cameraPosition.xz;
  vec3 p = vec3(spot.x, rainFloor + hillAt(spot) + 0.24, spot.y);
  float dist = distance(p, cameraPosition);
  vec2 away = normalize(p.xz - cameraPosition.xz);
  float s = (0.05 + 0.05 * seed.w) * (0.45 + vLife);
  p += vec3(-away.y, 0.0, away.x) * position.x * s * 1.25;
  p.y += (position.z * 0.5 + 0.5) * s * 1.5;
  vFade = (1.0 - smoothstep(10.0, 21.0, dist)) * (1.0 - lookRoof);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);`,
        `  // A thin ring opening on the ground, seen low from the side, and a bead thrown up out of it.
  float up = vAt.y * 0.5 + 0.5;
  float ring = 1.0 - smoothstep(0.0, 0.2, abs(length(vec2(vAt.x, (up - 0.16) * 5.0)) - (0.25 + 0.6 * vLife)));
  float bead = 1.0 - smoothstep(0.05, 0.16, length(vec2(vAt.x * 1.2, up - 0.2 - 2.2 * vLife * (1.0 - vLife))));
  float a = max(ring * 0.75, bead) * (1.0 - vLife) * vFade * mix(0.5, 0.34, lookNight);`,
        drift,
      ),
    );
    const sheets = new Mesh(
      seeded(many.sheets),
      material(
        `  vec3 box = vec3(84.0, 26.0, 84.0);
  vec3 fall = vec3(1.4, -17.0 - 4.0 * seed.w, 0.8);
  vec3 p = mod(seed.xyz * box + fall * lookTime - cameraPosition, box) - box * 0.5 + cameraPosition;
  vec3 way = normalize(fall - drift);
  vec3 side = normalize(cross(way, cameraPosition - p));
  float dist = distance(p, cameraPosition);
  p += way * position.z * 1.5 + side * position.x * 1.7;
  vLife = seed.w;
  vFade = smoothstep(11.0, 20.0, dist) * (1.0 - smoothstep(28.0, 42.0, dist));
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);`,
        `  float n = (vAt.x * 0.5 + 0.5) * 9.0;
  float h = lookHash(vec2(floor(n), vLife * 61.0));
  float line = 1.0 - smoothstep(0.03, 0.1 + fwidth(n) * 0.5, abs(fract(n) - 0.5 + (h - 0.5) * 0.6));
  float y = vAt.y - (h - 0.5) * 1.3;
  float a = line * smoothstep(-0.32, 0.1, y) * smoothstep(0.32, 0.1, y) * vFade * mix(0.34, 0.24, lookNight);`,
        drift,
      ),
    );
    for (const m of [drops, sheets, splashes]) {
      m.frustumCulled = false;
      m.renderOrder = 5;
    }
    return { drops, sheets, splashes, many, drift, last: new Vector3(), drawn: false };
  }, [many]);
  useEffect(
    () => () => {
      for (const m of [built.drops, built.sheets, built.splashes]) {
        m.geometry.dispose();
        (m.material as ShaderMaterial).dispose();
      }
    },
    [built],
  );
  const [gl, camera] = [useThree((s) => s.gl), useThree((s) => s.camera)];
  useEffect(() => {
    const lens = new LensDrops();
    const clock = { last: performance.now() };
    const stop = addAfterEffect(() => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - clock.last) / 1000);
      clock.last = now;
      // Only right after a frame of the drive: at any other moment there's no picture to keep.
      if (!built.drawn) return;
      built.drawn = false;
      if (WEATHER.wet <= 0) return dropStreet();
      keepStreet(gl, camera, full);
      const { width, height } = gl.domElement;
      lens.draw(gl, width, height, built.drift.value.length() / 0.6, dt);
    });
    return () => {
      stop();
      lens.dispose();
      dropStreet();
    };
  }, [gl, camera, built, full]);
  // After the camera is placed.
  useFrame(({ camera }, dt) => {
    FLOOR.value = floor?.() ?? 0;
    update(built, camera.position, dt);
  });
  return (
    <>
      <primitive object={built.drops} />
      <primitive object={built.sheets} />
      <primitive object={built.splashes} />
    </>
  );
}

function update(b: { drops: Mesh; sheets: Mesh; splashes: Mesh; many: typeof FULL; drawn: boolean; drift: { value: Vector3 }; last: Vector3 }, at: Vector3, dt: number) {
  const rain = rainHere(WEATHER);
  const on = rain > 0.01;
  b.drops.visible = b.sheets.visible = b.splashes.visible = on;
  (b.drops.geometry as InstancedBufferGeometry).instanceCount = Math.round(b.many.drops * rain);
  (b.sheets.geometry as InstancedBufferGeometry).instanceCount = Math.round(b.many.sheets * rain);
  (b.splashes.geometry as InstancedBufferGeometry).instanceCount = Math.round(b.many.splashes * rain);
  if (dt > 0) {
    const v = at.clone().sub(b.last).divideScalar(dt).clampLength(0, 45).multiplyScalar(0.6);
    b.drift.value.lerp(v, Math.min(1, dt * 12));
  }
  b.last.copy(at);
  b.drawn = true;
}
