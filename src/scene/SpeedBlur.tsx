/**
 * Speed blur in Drive mode (Medium and High): past about 95 km/h the screen's edges
 * streak outward while the middle stays sharp (speedBlurShader.ts).
 *
 * The scene is drawn to the screen as usual. While the blur shows, the finished frame is
 * copied into a texture and the blur is drawn over it, only where the screen is blurred
 * (the sharp middle is left alone). An earlier version drew the whole scene into an
 * off-screen buffer instead (MSAA, half float, then a tone mapping pass): a full extra
 * set of screen-sized passes that cost real frame time the moment it switched on.
 *
 * A nitro burn (car/nitro.ts) blurs nearly the whole screen, whatever the speed, on every quality:
 * for that the copy and the blur are drawn twice.
 */
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, type RefObject } from 'react';
import {
  FramebufferTexture,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  type Camera,
  type WebGLRenderer,
} from 'three';
import { NITRO_BLUR, nitroBlur, SPEED_BLUR, speedBlurAmount } from '../car/speedBlur';
import type { DriveSession } from './driveSession';
import { SpeedBlurShader } from './speedBlurShader';

export function SpeedBlur({ speed, fast = true, session, nitro }: { speed: RefObject<number>; /** The blur at speed (a quality setting); off, only a burn's. */ fast?: boolean; /** With `fast`: a little more as another car goes by close (its `passing`). */ session?: DriveSession; /** The car's nitro, if it has any (the drive session's). */ nitro?: DriveSession['nitro'] }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);

  const built = useMemo(() => {
    const material = new ShaderMaterial({
      name: SpeedBlurShader.name,
      uniforms: {
        tScreen: { value: null },
        strength: { value: 0 },
        aspect: { value: 1 },
        mid: { value: new Vector2(0.5, 0.5) },
        reach: { value: new Vector2(SPEED_BLUR.clearRadius, SPEED_BLUR.edgeRadius) },
        car: { value: 0 },
      },
      vertexShader: SpeedBlurShader.vertexShader,
      fragmentShader: SpeedBlurShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    const quad = new Mesh(new PlaneGeometry(2, 2), material);
    quad.frustumCulled = false;
    const overlay = new Scene();
    overlay.add(quad);
    const out: Built = { overlay, overlayCamera: new OrthographicCamera(-1, 1, 1, -1, 0, 1), material, quad, texture: null, size: new Vector2(), shown: { strength: 0 } };
    return out;
  }, []);
  useEffect(() => {
    // Compiled up front, so the first fast stretch doesn't stutter.
    gl.compile(built.overlay, built.overlayCamera);
    return () => {
      built.texture?.dispose();
      built.material.dispose();
      built.quad.geometry.dispose();
    };
  }, [gl, built]);

  // Priority 1: this draws the frame instead of the renderer's automatic draw.
  useFrame((_, dt) => drawFrame(built, speed.current ?? 0, fast, nitro?.show ?? 0, fast ? (session?.passing ?? 0) : 0, dt, gl, scene, camera), 1);
  return null;
}

interface Built {
  overlay: Scene;
  overlayCamera: OrthographicCamera;
  material: ShaderMaterial;
  quad: Mesh;
  /** The finished frame, copied (made at the drawing buffer's size, remade when it changes). */
  texture: FramebufferTexture | null;
  size: Vector2;
  shown: { strength: number };
}

/** Draws one frame: the scene, then the blur over its edges when it shows, or `burn` of a nitro burn's (0 to 1); `passing`, more of it as a car goes by. */
function drawFrame(built: Built, speed: number, fast: boolean, burn: number, passing: number, dt: number, gl: WebGLRenderer, scene: Scene, camera: Camera) {
  gl.render(scene, camera);
  const shown = built.shown;
  shown.strength += ((fast ? speedBlurAmount(speed) : 0) - shown.strength) * Math.min(1, SPEED_BLUR.rate * dt);
  const strength = Math.max(shown.strength + passing, nitroBlur(speed, burn));
  if (strength < 0.002) return;
  const size = gl.getDrawingBufferSize(built.size);
  if (!built.texture || built.texture.image.width !== size.x || built.texture.image.height !== size.y) {
    built.texture?.dispose();
    built.texture = new FramebufferTexture(size.x, size.y);
    // Blur samples fall between pixels.
    built.texture.minFilter = built.texture.magFilter = LinearFilter;
    built.material.uniforms.tScreen.value = built.texture;
  }
  gl.copyFramebufferToTexture(built.texture);
  const u = built.material.uniforms;
  const t = Math.min(1, burn * 1.2);
  u.strength.value = strength;
  u.aspect.value = size.x / Math.max(1, size.y);
  u.mid.value.y = 0.5 + NITRO_BLUR.mid * t;
  u.reach.value.set(SPEED_BLUR.clearRadius + (NITRO_BLUR.clearRadius - SPEED_BLUR.clearRadius) * t, SPEED_BLUR.edgeRadius + (NITRO_BLUR.edgeRadius - SPEED_BLUR.edgeRadius) * t);
  u.car.value = NITRO_BLUR.car * t;
  const autoClear = gl.autoClear;
  gl.autoClear = false;
  gl.render(built.overlay, built.overlayCamera);
  if (burn > 0.02) {
    gl.copyFramebufferToTexture(built.texture);
    u.strength.value = strength * NITRO_BLUR.again;
    gl.render(built.overlay, built.overlayCamera);
  }
  gl.autoClear = autoClear;
}
