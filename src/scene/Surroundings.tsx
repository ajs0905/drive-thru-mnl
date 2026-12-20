/**
 * What's around the map: filler city out to the haze (instanced, in direction sectors) and hill
 * ridges on the eastern horizon (one mesh). The hills follow the camera like the sky,
 * so they always sit on the horizon, drawn as the sky behind them a little darker, fading
 * into it at the bottom: the look's haze (look.ts) at any time of day.
 */
import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
  type Camera,
} from 'three';
import { outskirts, RIDGES, ridgeHeights, type FillerBox } from '../geometry/outskirts';
import type { MapData } from '../map/types';
import { dropGroup } from './meshUtils';
import { lookHills } from './look';

/** The filler blocks' colors: concrete, beige and tan, like the low-rise city around BGC; and the skylines' towers, glassy blues and pale concrete. */
const BLOCKS = ['#a9acb0', '#bdb6a8', '#c7b99c', '#9fa6ad', '#b7ab95'];
const TOWERS = ['#8fa4b8', '#a7b8c8', '#7f93a8', '#c2c6c9'];
/** How far below the ground the ridges start (m; hides their bottom edge). */
const HILL_BASE = 200;

/** Filler is split into this many direction sectors around the map, so the ones behind the camera are skipped. */
const SECTORS = 8;

function useFiller(map: MapData, density: number) {
  const meshes = useMemo(() => {
    const boxes = outskirts(map, { density });
    const geometry = dropGroup(new BoxGeometry(1, 1, 1), 3).translate(0, 0.5, 0);
    const material = fillerMaterial();
    const b = map.bounds;
    const [cx, cy] = [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
    const sectors: FillerBox[][] = Array.from({ length: SECTORS }, () => []);
    for (const box of boxes) {
      const a = Math.atan2(box.y - cy, box.x - cx) + Math.PI; // 0..2π
      sectors[Math.min(SECTORS - 1, Math.floor((a / (2 * Math.PI)) * SECTORS))].push(box);
    }
    const mat = new Matrix4();
    const q = new Quaternion();
    const up = new Vector3(0, 1, 0);
    const pos = new Vector3();
    const scale = new Vector3();
    const color = new Color();
    return sectors
      .filter((list) => list.length > 0)
      .map((list) => {
        const m = new InstancedMesh(geometry, material, list.length);
        list.forEach((box, i) => {
          q.setFromAxisAngle(up, box.rot);
          mat.compose(pos.set(box.x, 0, -box.y), q, scale.set(box.w, box.h, box.d));
          m.setMatrixAt(i, mat);
          const palette = box.tower ? TOWERS : BLOCKS;
          m.setColorAt(i, color.set(palette[Math.floor(box.tone * palette.length)]));
        });
        m.instanceMatrix.needsUpdate = true;
        if (m.instanceColor) m.instanceColor.needsUpdate = true;
        m.computeBoundingSphere();
        m.receiveShadow = true;
        return m;
      });
  }, [map, density]);
  useEffect(
    () => () => {
      if (meshes.length === 0) return;
      meshes[0].geometry.dispose();
      (meshes[0].material as MeshLambertMaterial).dispose();
      for (const m of meshes) m.dispose();
    },
    [meshes],
  );
  return meshes;
}

/** The filler city's boxes, with windows painted on from their place in the world: darker panes by day, some lit in the evening. */
function fillerMaterial(): MeshLambertMaterial {
  const m = new MeshLambertMaterial();
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      #ifdef USE_FOG
      {
        vec3 n = vNormal * mat3(viewMatrix);
        vec3 at = cameraPosition + vLookDir;
        if (abs(n.y) < 0.5) {
          vec2 w = vec2(dot(at.xz, vec2(-n.z, n.x)) / 4.5, at.y / 3.6);
          float far = smoothstep(0.2, 0.8, max(fwidth(w.x), fwidth(w.y)));
          vec2 f = fract(w);
          float pane = mix(step(0.2, f.x) * step(0.3, f.y) * step(f.y, 0.85), 0.5, far);
          float h = mix(lookHash(floor(w)), lookHash(floor(w / vec2(5.0, 4.0))), far * 0.7);
          diffuseColor.rgb *= 1.0 - 0.35 * pane;
          totalEmissiveRadiance += mix(vec3(1.0, 0.62, 0.28), vec3(0.85, 0.9, 1.0), step(0.75, fract(h * 37.0))) * pane * step(h, lookWindows * 0.8) * lookWindowLight * 0.55;
        }
      }
      #endif`,
    );
  };
  m.customProgramCacheKey = () => 'filler-windows';
  return m;
}

/** Ridge strips around the origin (the camera, at run time). */
function ridgeGeometry(): BufferGeometry {
  const pos: number[] = [];
  for (const r of RIDGES) {
    const line = ridgeHeights(r);
    const at = (deg: number, h: number) => {
      const a = (deg * Math.PI) / 180;
      return [Math.cos(a) * r.distance, h, -Math.sin(a) * r.distance];
    };
    for (let i = 0; i < line.length - 1; i++) {
      const [p, q] = [line[i], line[i + 1]];
      pos.push(...at(p.angle, -HILL_BASE), ...at(q.angle, -HILL_BASE), ...at(q.angle, q.h), ...at(p.angle, -HILL_BASE), ...at(q.angle, q.h), ...at(p.angle, p.h));
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  return g;
}

function useHills() {
  const hills = useMemo(() => {
    // Facing the camera from either side; no tone mapping (the sky's colors are final).
    const material = lookHills(new MeshBasicMaterial({ toneMapped: false, side: 2 }));
    const mesh = new Mesh(ridgeGeometry(), material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 900; // after the city, like the sky behind it
    const update = (camera: Camera) => mesh.position.set(camera.position.x, 0, camera.position.z);
    return { mesh, update };
  }, []);
  useEffect(() => () => (hills.mesh.geometry.dispose(), (hills.mesh.material as MeshBasicMaterial).dispose()), [hills]);
  return hills;
}

export function Surroundings({ map, density }: { map: MapData; density: number }) {
  const filler = useFiller(map, density);
  const hills = useHills();
  useFrame(({ camera }) => hills.update(camera));
  return (
    <>
      {filler.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
      <primitive object={hills.mesh} />
    </>
  );
}
