/**
 * The sky, following the camera: the look's gradient (look.ts `lookSky`, the one the haze
 * and every reflection use), with the sun's disc, drifting clouds, and the stars and the
 * moon at night. One draw call, nothing to download.
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { BackSide, Mesh, ShaderMaterial, SphereGeometry, Vector2 } from 'three';
import { LOOK_FRAGMENT, LOOK_SKY, LOOK_UNIFORM, tickLook } from './look';
import { direction, LOOKS } from './looks';

const S = LOOK_SKY;
const MOON = `vec3(${direction(LOOKS.night.light.bearing, LOOKS.night.light.up)
  .map((v) => v.toFixed(4))
  .join(', ')})`;

const CLOUDS = /* glsl */ `
  if (d.y > 0.0) {
    vec2 p = d.xz / (d.y + 0.16) * vec2(1.3, 1.7) + vec2(${S.time} * 0.004, 3.0);
    float n = lookNoise(p) * 0.5 + lookNoise(p * 2.1 + 7.0) * 0.27 + lookNoise(p * 4.3 + 3.0) * 0.15 + lookNoise(p * 8.9) * 0.08;
    float cover = smoothstep(0.72 - ${S.cover} * 0.42, 0.98 - ${S.cover} * 0.35, n + 0.06);
    float sunny = lookNoise(p * 2.1 + 7.0 + normalize(${S.sun}.xz) * 0.35);
    float s = lookSunward(d);
    vec3 cloud = mix(${S.dark}, ${S.lit}, clamp(0.25 + 0.5 * s * s + (sunny - 0.5) * 0.9, 0.0, 1.0));
    c = mix(c, cloud, cover * smoothstep(0.015, 0.2, d.y) * 0.85 * (1.0 - disc));
  }`;

const fragment = (clouds: boolean) => /* glsl */ `${LOOK_FRAGMENT}
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  vec3 c = lookSky(d);
  float disc = smoothstep(0.99925, 0.9995, dot(d, ${S.sun})) * ${S.disc} * smoothstep(-0.01, 0.01, d.y);
  c = mix(c, vec3(1.0, 0.98, 0.86), disc * 0.9);
  if (${S.stars} > 0.0 && d.y > 0.0) {
    vec2 g = vec2(atan(d.z, d.x) * 90.0, d.y * 150.0);
    float h = lookHash(floor(g));
    float star = step(0.985, h) * (1.0 - smoothstep(0.05, 0.22, length(fract(g) - 0.5)));
    c += vec3(0.75, 0.8, 1.0) * star * smoothstep(0.08, 0.4, d.y) * ${S.stars} * (0.4 + 0.6 * fract(h * 77.0));
    float m = max(dot(d, ${MOON}), 0.0);
    c = mix(c, vec3(0.93, 0.94, 1.0), smoothstep(0.99972, 0.9998, m) * ${S.stars});
    c += vec3(0.15, 0.17, 0.275) * pow(m, 260.0) * ${S.stars};
  }
  ${clouds ? CLOUDS : ''}
  gl_FragColor = vec4(lookGrade(c), 1.0);
}`;

const size = new Vector2();

export function Sky({ clouds = true }: { clouds?: boolean }) {
  const mesh = useMemo(() => {
    const material = new ShaderMaterial({
      uniforms: { look: LOOK_UNIFORM },
      side: BackSide,
      depthWrite: false,
      toneMapped: false,
      vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: fragment(clouds),
    });
    const m = new Mesh(new SphereGeometry(11900, 24, 16), material);
    m.frustumCulled = false;
    // Last of the solid things: the clouds are only worked out where the city leaves the sky in view.
    m.renderOrder = 1000;
    return m;
  }, [clouds]);
  useEffect(
    () => () => {
      mesh.geometry.dispose();
      (mesh.material as ShaderMaterial).dispose();
    },
    [mesh],
  );
  // The clouds' clock only runs while frames are drawn, so they don't jump after a pause.
  const clock = useMemo(() => ({ time: 0 }), []);
  useFrame(({ camera, gl }, delta) => {
    advance(clock, delta);
    mesh.position.copy(camera.position);
    gl.getDrawingBufferSize(size);
    tickLook(clock.time, size.x, size.y);
  });
  return <primitive object={mesh} />;
}

function advance(clock: { time: number }, delta: number) {
  clock.time += Math.min(delta, 0.1);
}
