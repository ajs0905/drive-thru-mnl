import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { BufferAttribute, BufferGeometry, Mesh, MeshLambertMaterial, type Material } from 'three';
import type { MapData } from '../map/types';
import { buildCity, PALETTE, type CityMeshes, type LayerArrays, type LayerChunk } from './cityGeometry';
import { createBuildingMaterial } from './buildingMaterial';
import { createFenceMaterial, createOutlineMaterial } from './edgeMaterial';
import { groundMaterial, openGround } from './groundMaterial';
import { createRoadMaterial } from './roadMaterial';
import { worksNear } from './worksNear';
import { Props } from './Props';
import { flatten, laid, LAID_DEPTH } from './hillShader';
import { groundTurn } from './lightMaterials';

function toGeometry(arrays: LayerArrays, auxName = 'roadAux'): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(arrays.position, 3));
  g.setAttribute('normal', new BufferAttribute(arrays.normal, 3));
  g.setAttribute('color', new BufferAttribute(arrays.color, 3));
  if (arrays.aux) g.setAttribute(auxName, new BufferAttribute(arrays.aux, 4));
  g.computeBoundingSphere();
  return g;
}

/** One chunk of a layer, with the layer's shared material. */
function ChunkMesh({
  arrays,
  material,
  auxName,
  cast = false,
}: {
  arrays: LayerArrays;
  material: Material;
  auxName?: string;
  cast?: boolean;
}) {
  const geometry = useMemo(() => toGeometry(arrays, auxName), [arrays, auxName]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  if (arrays.position.length === 0) return null;
  return <mesh geometry={geometry} material={material} castShadow={cast} receiveShadow customDepthMaterial={LAID_DEPTH} />;
}

/** Streets and ground in squares: the full version near the camera, the simple one far from it. */
function Streets({ meshes, materials, distance }: { meshes: CityMeshes; materials: { roads: Material; ground: Material }; distance: number }) {
  const cells = useMemo(() => {
    const make = (near: LayerChunk[], far: LayerChunk[], material: Material) => {
      const simple = new Map(far.map((c) => [c.key, c.arrays]));
      const mesh = (arrays: LayerArrays) => { const m = new Mesh(toGeometry(arrays), material); m.receiveShadow = true; m.customDepthMaterial = LAID_DEPTH; return m; };
      return near.map((c) => { const low = simple.get(c.key); return { near: mesh(c.arrays), far: low ? mesh(low) : null }; });
    };
    return [...make(meshes.ground, meshes.farGround, materials.ground), ...make(meshes.roads, meshes.farRoads, materials.roads)];
  }, [meshes, materials]);
  useEffect(() => () => cells.forEach((c) => { c.near.geometry.dispose(); c.far?.geometry.dispose(); }), [cells]);
  useFrame(({ camera }) => {
    const eye = flatten(camera.position);
    const turn = groundTurn();
    for (const { near, far } of cells) {
      near.renderOrder = turn;
      if (!far) continue;
      far.renderOrder = turn;
      const { center, radius } = near.geometry.boundingSphere!;
      // A square goes back to the simple version a bit later, so none flickers at the border.
      const close = center.distanceTo(eye) - radius < distance * (near.visible ? 1.08 : 1);
      near.visible = close;
      far.visible = !close;
    }
  });
  return <>{cells.flatMap(({ near, far }, i) => [<primitive key={`n${i}`} object={near} />, ...(far ? [<primitive key={`f${i}`} object={far} />] : [])])}</>;
}

/** Bars, posts and pillars along the blocks' edges, only drawn within `distance` m of the camera: further off they're thinner than a pixel. */
function EdgeParts({ chunks, material, distance }: { chunks: LayerChunk[]; material: Material; distance: number }) {
  const meshes = useMemo(() => chunks.map((c) => { const m = new Mesh(toGeometry(c.arrays), material); m.castShadow = m.receiveShadow = true; m.customDepthMaterial = LAID_DEPTH; return m; }), [chunks, material]);
  useEffect(() => () => meshes.forEach((m) => m.geometry.dispose()), [meshes]);
  useFrame(({ camera }) => {
    const eye = flatten(camera.position);
    for (const m of meshes) { const { center, radius } = m.geometry.boundingSphere!; m.visible = center.distanceTo(eye) - radius < distance; }
  });
  return <>{meshes.map((m, i) => <primitive key={i} object={m} />)}</>;
}

/** The playable edge: the fence on the ground, and the see-through outline for the map view (fades out up close). */
function Edge({ outline, fence, showOutline }: { outline: LayerArrays; fence: LayerArrays; showOutline: boolean }) {
  const geometries = useMemo(() => ({ outline: toGeometry(outline), fence: toGeometry(fence, 'edgeAux') }), [outline, fence]);
  const materials = useMemo(() => ({ outline: laid(createOutlineMaterial()), fence: laid(createFenceMaterial()) }), []);
  useEffect(() => () => Object.values(geometries).forEach((g) => g.dispose()), [geometries]);
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials]);
  return (
    <>
      {fence.position.length > 0 && <mesh geometry={geometries.fence} material={materials.fence} castShadow receiveShadow customDepthMaterial={LAID_DEPTH} />}
      {outline.position.length > 0 && <mesh geometry={geometries.outline} material={materials.outline} renderOrder={10} visible={showOutline} />}
    </>
  );
}

const WORN_SIZE = { full: 0.75, half: 0.5, plain: 0.375 };
/** One material per layer, shared by all of its chunks. */
function useMaterials(map: MapData, detail: keyof typeof WORN_SIZE) {
  const { terrain } = map;
  const materials = useMemo(
    () => ({
      buildings: laid(createBuildingMaterial()),
      roads: laid(createRoadMaterial(WORN_SIZE[detail], worksNear(map))),
      // Small polygon offsets so land use never flickers against roads drawn over it.
      ground: openGround(laid(groundMaterial(new MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }))), terrain),
      base: openGround(laid(groundMaterial(new MeshLambertMaterial({ color: PALETTE.baseGround }))), terrain),
      structures: laid(groundMaterial(new MeshLambertMaterial({ vertexColors: true }))),
    }),
    [map, terrain, detail],
  );
  useEffect(() => () => Object.values(materials).forEach((m) => m.dispose()), [materials]);
  return materials;
}

export function City({
  map,
  onBuilt,
  propsDistance,
  treeDistance,
  treeModels,
  streetsNear,
  detail,
  showEdgeOutline = true,
}: {
  map: MapData;
  onBuilt?: (m: CityMeshes) => void;
  propsDistance: number;
  treeDistance: number;
  treeModels: boolean;
  /** Within this far (m) of the camera streets have their curbs, edge lines and arrows. */
  streetsNear: number;
  /** Fewer triangles on the hills (Low). */
  detail: Parameters<typeof buildCity>[1];
  /** The see-through edge outline (map view; hidden while driving). */
  showEdgeOutline?: boolean;
}) {
  const meshes = useMemo(() => buildCity(map, detail), [map, detail]);
  const materials = useMaterials(map, detail ?? 'full');
  useEffect(() => onBuilt?.(meshes), [meshes, onBuilt]);

  return (
    <group>
      {meshes.base.map((c) => (
        <ChunkMesh key={`f${c.key}`} arrays={c.arrays} material={materials.base} />
      ))}
      <Streets meshes={meshes} materials={materials} distance={streetsNear} />
      {meshes.buildings.map((c) => (
        <ChunkMesh key={`b${c.key}`} arrays={c.arrays} material={materials.buildings} auxName="wallAux" cast />
      ))}
      {/* The scenery ring is far outside the shadowed area around the camera's focus. */}
      {meshes.scenery.map((c) => (
        <ChunkMesh key={`s${c.key}`} arrays={c.arrays} material={materials.buildings} auxName="wallAux" />
      ))}
      {meshes.structures.map((c) => (
        <ChunkMesh key={`t${c.key}`} arrays={c.arrays} material={materials.structures} cast />
      ))}
      <EdgeParts chunks={meshes.edgeParts} material={materials.structures} distance={streetsNear * 0.4} />
      <Props cells={meshes.props} maxDistance={propsDistance} />
      <Props cells={meshes.posts} maxDistance={streetsNear} />
      <Props cells={treeModels ? meshes.trees : meshes.simpleTrees} maxDistance={treeDistance} />
      <Edge outline={meshes.edge} fence={meshes.fence} showOutline={showEdgeOutline} />
    </group>
  );
}
