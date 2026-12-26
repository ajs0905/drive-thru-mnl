import { useEffect, useMemo } from 'react';
import { BufferAttribute, BufferGeometry, MeshLambertMaterial, type Material } from 'three';
import type { MapData, Terrain } from '../map/types';
import { buildCity, PALETTE, type CityMeshes, type LayerArrays } from './cityGeometry';
import { createBuildingMaterial } from './buildingMaterial';
import { createFenceMaterial, createOutlineMaterial } from './edgeMaterial';
import { groundMaterial, openGround } from './groundMaterial';
import { createRoadMaterial } from './roadMaterial';
import { Props } from './Props';
import { laid, LAID_DEPTH } from './hillShader';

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

/** One material per layer, shared by all of its chunks. */
function useMaterials(terrain?: Terrain) {
  const materials = useMemo(
    () => ({
      buildings: laid(createBuildingMaterial()),
      roads: laid(createRoadMaterial()),
      // Small polygon offsets so land use never flickers against roads drawn over it.
      ground: openGround(laid(groundMaterial(new MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }))), terrain),
      base: openGround(laid(groundMaterial(new MeshLambertMaterial({ color: PALETTE.baseGround }))), terrain),
      structures: laid(groundMaterial(new MeshLambertMaterial({ vertexColors: true }))),
    }),
    [terrain],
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
  detail,
  showEdgeOutline = true,
}: {
  map: MapData;
  onBuilt?: (m: CityMeshes) => void;
  propsDistance: number;
  treeDistance: number;
  treeModels: boolean;
  /** Fewer triangles on the hills (Low). */
  detail: Parameters<typeof buildCity>[1];
  /** The see-through edge outline (map view; hidden while driving). */
  showEdgeOutline?: boolean;
}) {
  const meshes = useMemo(() => buildCity(map, detail), [map, detail]);
  const materials = useMaterials(map.terrain);
  useEffect(() => onBuilt?.(meshes), [meshes, onBuilt]);

  return (
    <group>
      {meshes.base.map((c) => (
        <ChunkMesh key={`f${c.key}`} arrays={c.arrays} material={materials.base} />
      ))}
      {meshes.ground.map((c) => (
        <ChunkMesh key={`g${c.key}`} arrays={c.arrays} material={materials.ground} />
      ))}
      {meshes.roads.map((c) => (
        <ChunkMesh key={`r${c.key}`} arrays={c.arrays} material={materials.roads} auxName="roadAux" />
      ))}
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
      <Props cells={meshes.props} maxDistance={propsDistance} />
      <Props cells={treeModels ? meshes.trees : meshes.simpleTrees} maxDistance={treeDistance} />
      <Edge outline={meshes.edge} fence={meshes.fence} showOutline={showEdgeOutline} />
    </group>
  );
}
