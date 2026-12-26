/**
 * Turns MapData into a handful of merged meshes (one per layer). The whole city
 * renders in about 5 draw calls instead of one per building or road.
 */
import { addFlatPolygon, addWalls, FLOOR_HEIGHT, windowCode, WINDOWS } from '../geometry/extrude';
import { addFormedBuilding, buildingForm, CIVIC, COMMERCIAL, HOUSES, RESIDENTIAL, UTILITY } from '../geometry/buildingForm';
import { addEdgeFence } from '../geometry/edgeFence';
import { hexToRgb, MeshBuilder, shade, srgbToLinear, to3, type RGB, type Vec3 } from '../geometry/meshBuilder';
import type { Area, BarrierKind, Building, MapData, Point, Road, RoadClass } from '../map/types';
import { addDeckStructure, addDisc, addPillar, addRoadRibbon, addSidewalk, addZebra, cutBackPieces, deckJoins, DECKS, MARK, markCode, type DeckStyle } from '../geometry/road';
import { laneCount, RANK, sidewalkBands } from '../map/roads';
import type { Vec4 } from '../geometry/meshBuilder';
import { CHUNK_SIZE, ChunkedBuilder, chunkKey, type Chunk } from '../geometry/chunks';
import { idUnit } from '../map/hash';
import { roofProps } from '../geometry/roofProps';
import type { Prop, PropKind } from '../geometry/props';
import { fixtureProps, treeModelProps, treeProps } from '../geometry/streetProps';
import { treeTint, type TreeModel } from '../geometry/treeShapes';
import { addBarrier, addBarrierBand, BARRIER_POSTS, BARRIER_THICKNESS, postsAlong } from '../geometry/barrier';
import { distanceToRing, pointInRing, polygonArea, ringBounds, vertexCentroid, withWinding } from '../geometry/polygon';
import { decksOf } from '../geometry/parkingDecks';
import { groundAt } from '../geometry/terrain';
import { hillAt, HILLS, levelFloor } from '../geometry/hills';

export const EDGE_HEIGHT = 6;

export const PALETTE = {
  baseGround: '#aaa79d',
  residential: '#e8cfa3',
  commercial: '#a9c1db',
  civic: '#e0b49a',
  utility: '#bdb7ad',
  lowGeneric: '#ddd3c2',
  scenery: '#a7adb6',
  park: '#6fa75a',
  plaza: '#d9cfbd',
  /** Open parking yards (pipeline/lots.ts): asphalt, a touch lighter than the roads. */
  parking: '#55595e',
  concrete: '#c4c0b6',
  concreteUnder: '#8f8c85',
  water: '#4f8fcf',
  playableEdge: '#f5b83d',
  landuse: {
    residential: '#d9d0bd',
    commercial: '#cdc7c1',
    retail: '#cdc7c1',
    construction: '#c4b48f',
    military: '#a9b18f',
    cemetery: '#8fb87a',
    religious: '#d5c8b2',
    industrial: '#c2bdb4',
    default: '#c9c6b9',
  } as Record<string, string>,
  road: {
    major: '#5c6068',
    minor: '#666a71',
    service: '#73767c',
    path: '#c9c1b1',
  } satisfies Record<RoadClass, string>,
  sidewalk: '#cdc6b8',
  marking: '#ecebe4',
  markingYellow: '#f4c02a',
};

/** Prop colors (sRGB hex; three.js converts instance colors). Each prop picks one by its tone. */
export const PROP_COLORS: Record<PropKind, string[]> = {
  housing: ['#bdb8ad'],
  ac: ['#dcdad4'],
  /** Blue plastic, black plastic, steel, beige. */
  tank: ['#3f6fa8', '#2f3234', '#b9bdc1', '#cdbf9e'],
  pillar: ['#d8d2c4', '#c2b8a6', '#e6e1d6'],
  post: ['#5a5e63'],
  boom: ['#f2c230', '#e9e6dc'],
  bollard: ['#3d4145', '#e3b52c', '#b9bdc1'],
  block: ['#c9c4b8'],
  trunk: ['#6b5038', '#5e4632'],
  palmTrunk: ['#8f8270', '#9a8d79'],
  canopy: ['#5f8f3f', '#4f7d36', '#6e9b46', '#577f3b', '#66923f'],
  crown: ['#6d9a3a', '#5f8c34', '#78a144'],
  // Tree models: the leaf color (the bark is part of the model).
  treeRound: ['#5f8f3f', '#4f7d36', '#6e9b46', '#577f3b', '#66923f'],
  treeWide: ['#5f8f3f', '#4f7d36', '#6e9b46', '#577f3b', '#66923f'],
  treeTall: ['#5f8f3f', '#4f7d36', '#6e9b46', '#577f3b', '#66923f'],
  palm: ['#6d9a3a', '#5f8c34', '#78a144'],
};

export const propColor = (p: Prop): string => {
  const list = PROP_COLORS[p.kind];
  return list[Math.min(list.length - 1, Math.floor(p.tone * list.length))];
};

const TREE_MODEL_KINDS = new Set<string>(['treeRound', 'treeWide', 'treeTall', 'palm'] satisfies TreeModel[]);

/**
 * Instance color for a prop, linear RGB. Plain shapes get their color; tree models,
 * whose vertex colors already hold bark and a reference green, get the tint that turns
 * that green into their own.
 */
export function propInstanceColor(p: Prop): RGB {
  const hex = propColor(p);
  return TREE_MODEL_KINDS.has(p.kind) ? treeTint(p.kind as TreeModel, hex) : srgbToLinear(hexToRgb(hex));
}

/** Barrier colors: painted concrete walls, dark metal fences, hedges, steel rails. */
export const BARRIER_COLORS: Record<BarrierKind, { side: string; top: string }> = {
  wall: { side: '#d8d2c4', top: '#c9c2b2' },
  fence: { side: '#4a4f52', top: '#4a4f52' },
  hedge: { side: '#4c7a34', top: '#5d8e3e' },
  rail: { side: '#b9bcbf', top: '#cfd2d4' },
  // Construction hoarding (green painted metal, dark steel posts) and a plastered lot wall.
  hoarding: { side: '#3f7a5f', top: '#2f5d49' },
  lotwall: { side: '#ddd6c6', top: '#c3bba9' },
};

/** Post colors along hoarding and lot walls (BARRIER_POSTS), and the hoarding's dark top band. */
const POST_COLORS: Partial<Record<BarrierKind, string>> = { hoarding: '#3b3f42', lotwall: '#cec6b4' };
const HOARDING_BAND = { height: 0.35, color: '#2c4f40' };

// Small steps up so overlapping layers don't flicker. Major roads sit on top where
// pieces still overlap; sidewalks sit under everything so road corners cover them.
// Wheels stand on one flat ground at 0.2 (Drive.tsx GROUND_Y), so every road a car
// drives on stays within a tire's tread of it: no tires sunk in the asphalt, none floating.
export const ROAD_Y: Record<RoadClass, number> = { path: 0.12, service: 0.18, minor: 0.2, major: 0.215 };
export const SIDEWALK_Y = 0.1;
/** Patches filling small gaps between roads: under every road surface, over sidewalks and paths. */
export const PATCH_Y = 0.14;
export const CROSSING_Y = 0.235;
/** How much higher each drawing layer of overlapping same-class roads is (m); 8 layers stay under crossings. */
export const ROAD_LIFT = 0.006;
const SIDEWALK_WIDTH: Record<RoadClass, number> = { major: 3, minor: 2, service: 1.5, path: 0 };


export function buildingColor(b: Building): string {
  if (RESIDENTIAL.has(b.type)) return PALETTE.residential;
  if (COMMERCIAL.has(b.type)) return PALETTE.commercial;
  if (CIVIC.has(b.type)) return PALETTE.civic;
  if (UTILITY.has(b.type)) return PALETTE.utility;
  return b.h >= 25 ? PALETTE.commercial : PALETTE.lowGeneric; // untyped: towers read as glass, low ones as concrete
}

const PARKING = new Set(['parking', 'garage', 'garages']);

/** Window style for a building's walls (windowCode), from its type and height; `shops` puts shop windows on the ground floor. */
export function windowStyle(b: Building, shops = false): number {
  const base = b.minH ?? 0;
  const tall = b.h - base;
  if (base >= 2.5 || tall < 2.5) return 0; // canopies, skybridges, sheds
  const floors = Math.floor(tall / FLOOR_HEIGHT);
  const variant = Math.floor(idUnit(`${b.id}#windows`) * 16);
  const style = (kind: (typeof WINDOWS)[keyof typeof WINDOWS]) => windowCode(kind, variant, floors, shops);
  if (PARKING.has(b.type)) return tall >= 5 ? style(WINDOWS.parking) : 0;
  if (UTILITY.has(b.type)) return 0; // warehouses, factories, roofs: blank walls
  if (HOUSES.has(b.type)) return style(WINDOWS.house);
  if (RESIDENTIAL.has(b.type)) return style(tall >= 10 ? WINDOWS.apartment : WINDOWS.house);
  if (COMMERCIAL.has(b.type) || CIVIC.has(b.type)) return style(tall >= 25 ? WINDOWS.glass : tall >= 9 ? WINDOWS.office : WINDOWS.house);
  // Untyped: towers read as glass, mid-rises as apartments, low ones as houses and shops.
  return style(tall >= 25 ? WINDOWS.glass : tall >= 10 ? WINDOWS.apartment : WINDOWS.house);
}

function areaColor(a: Area): string {
  if (a.kind === 'parking') return PALETTE.parking;
  if (a.kind === 'park') return PALETTE.park;
  if (a.kind === 'plaza') return PALETTE.plaza;
  if (a.kind === 'water') return PALETTE.water;
  return PALETTE.landuse[a.landuse ?? ''] ?? PALETTE.landuse.default;
}

/**
 * Land-use areas overlap (a cemetery inside a big military zone, say). Smaller areas
 * are more specific, so they go on top: rank by size, biggest lowest.
 */
export function landuseHeights(areas: Area[]): Map<Area, number> {
  const ranked = areas
    .filter((a) => a.kind === 'landuse')
    .map((a) => ({ a, size: polygonArea(a.rings) }))
    .sort((x, y) => y.size - x.size);
  const out = new Map<Area, number>();
  // One step up for what lies in a bigger one, with room for the hills' slack (MeshBuilder's `hills`); a hair more by rank.
  const boxes = ranked.map(({ a }) => ringBounds(a.rings[0] ?? []));
  ranked.forEach(({ a }, i) => {
    const b = boxes[i];
    const on = boxes.slice(0, i).some((q, k) => q.minX < b.maxX && q.maxX > b.minX && q.minY < b.maxY && q.maxY > b.minY && a.rings[0].some((p) => pointInRing(p, ranked[k].a.rings[0])));
    out.set(a, (on ? 0.042 : 0.018) + (0.004 * i) / ranked.length);
  });
  return out;
}

function areaY(a: Area, landuseY: Map<Area, number>): number {
  if (a.kind === 'parking') return 0.095; // over sidewalks, under every road
  if (a.kind === 'water') return 0.09;
  if (a.kind === 'plaza') return 0.08;
  if (a.kind === 'park') return 0.07;
  return landuseY.get(a) ?? 0.02;
}

/** Is a spot in or near the drivable area, where the ground is seen up close? By squares of 40 m. */
function nearPlay(map: MapData): ((x: number, y: number) => boolean) | undefined {
  const ring = map.playable;
  if (!ring || !HILLS.on) return undefined;
  const [s, b] = [40, ringBounds(ring)];
  const [x0, y0] = [b.minX - 2 * s, b.minY - 2 * s];
  const [nx, ny] = [Math.ceil((b.maxX - x0) / s) + 2, Math.ceil((b.maxY - y0) / s) + 2];
  const cells = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p: Point = [x0 + (i + 0.5) * s, y0 + (j + 0.5) * s];
    cells[j * nx + i] = pointInRing(p, ring) || distanceToRing(p, ring) < 1.5 * s ? 1 : 0;
  }
  return (x, y) => {
    const [i, j] = [Math.floor((x - x0) / s), Math.floor((y - y0) / s)];
    return i >= 0 && j >= 0 && i < nx && j < ny && cells[j * nx + i] === 1;
  };
}

/** Palette hex -> linear RGB for vertex colors. */
const col = (hex: string): RGB => srgbToLinear(hexToRgb(hex));

export interface LayerArrays {
  position: Float32Array;
  normal: Float32Array;
  color: Float32Array;
  /** Road and building layers: per-vertex data for their shaders (markings, windows). */
  aux?: Float32Array;
}

export type LayerChunk = Chunk<LayerArrays>;

export interface CityMeshes {
  /** Each layer is split into grid cells (src/geometry/chunks.ts) so cells off screen are skipped. */
  buildings: LayerChunk[];
  scenery: LayerChunk[];
  roads: LayerChunk[];
  ground: LayerChunk[];
  /** The bare ground under all of it, level again far out. */
  base: LayerChunk[];
  /** Concrete for flyovers and footbridges (deck edges, barriers, pillars), plus walls, fences and hedges. */
  structures: LayerChunk[];
  /** See-through outline along the playable edge, for the map view (the car's wall is invisible, in collision.ts). */
  edge: LayerArrays;
  /** Hoarding and road barriers along the playable edge, with edge data per vertex (edgeMaterial.ts). */
  fence: LayerArrays;
  /** Rooftop details and street fixtures, drawn as instances, grouped by the same grid cells. */
  props: Chunk<Prop[]>[];
  /** Trees as tree models (Medium and High), drawn as instances like props but kept visible farther away. */
  trees: Chunk<Prop[]>[];
  /** The same trees as a trunk plus one crown each (Low). */
  simpleTrees: Chunk<Prop[]>[];
  triangles: number;
  ms: number;
}

/** How much farther what lies on the hills may stray from them, by the works' detail (quality.ts): fewer triangles on Medium, a good part fewer on Low. */
const COARSE = { full: 1, half: 1.5, plain: 2.2 };
export function buildCity(map: MapData, detail: keyof typeof COARSE = 'full'): CityMeshes {
  const t0 = performance.now();
  const buildings = new ChunkedBuilder({ aux: true });
  const scenery = new ChunkedBuilder({ aux: true });
  // How far each may stray from the hills (m): under half of what lies between it and the next layer.
  const near = nearPlay(map);
  // On hills they're many more triangles, so in smaller squares: more of what's off screen is skipped.
  const k = COARSE[detail];
  const size = HILLS.on ? CHUNK_SIZE / 2 : CHUNK_SIZE;
  const roads = new ChunkedBuilder({ aux: true, hills: 0.007 * k, near }, size);
  const ground = new ChunkedBuilder({ hills: 0.016 * k, near }, size);
  const base = new ChunkedBuilder({ hills: 0.05 * k, near }, size);
  const edge = new MeshBuilder({ hills: 0.1 });
  const fence = new MeshBuilder({ aux: true, hills: 0.03 });
  const structures = new ChunkedBuilder({ hills: 0.02 * k, near });
  addBase(base);

  // Kamote Mode's parking decks stand in for their buildings (scene/ParkingDecks.tsx draws them).
  const decks = new Set(decksOf(map).map((d) => d.site.id));
  const drawn = map.buildings.filter((b) => !decks.has(b.id));
  for (const b of drawn) {
    const jitter = 0.92 + idUnit(b.id) * 0.14;
    const wall: RGB = b.scenery ? col(PALETTE.scenery) : shade(col(buildingColor(b)), jitter);
    // On lower ground (map.terrain) a building stands on the lowest point under it.
    const base = (b.minH ?? 0) + (map.terrain ? Math.min(...b.rings[0].map((p) => groundAt(map.terrain, p)), 0) : 0);
    const form = buildingForm(b);
    const colors = { wall, roof: shade(wall, 0.8), windows: windowStyle(b, form.shops), hipRoof: form.hip ? shade(col(form.hip.color), jitter) : undefined, towerWindows: 0 };
    if (form.podium) {
      // The podium: office windows over shops; the tower above it: its own style, floors counted from the podium's top.
      const variant = Math.floor(idUnit(`${b.id}#windows`) * 16);
      colors.windows = windowCode(WINDOWS.office, variant, Math.floor(form.podium.height / FLOOR_HEIGHT), true);
      colors.towerWindows = windowCode(WINDOWS.glass, variant, Math.floor((b.h - form.podium.height) / FLOOR_HEIGHT));
    }
    if (!b.rings[0]?.length) continue;
    const mb = (b.scenery ? scenery : buildings).at(b.rings[0][0]);
    const floor = levelFloor(b.rings[0]);
    mb.level = floor.y;
    if (floor.drop > 0.02 && !b.minH) mb.foot = { base, drop: floor.drop + 0.2 };
    addFormedBuilding(mb, b.rings, b.h - (b.minH ?? 0), colors, form, base);
    mb.level = mb.foot = null;
  }

  const concrete = { color: col(PALETTE.concrete), underside: col(PALETTE.concreteUnder) };
  const drive: DeckStyle = { ...DECKS.drive, ...concrete };
  const walk: DeckStyle = { ...DECKS.walk, ...concrete };
  addRoads(roads, structures, map, drive, walk);

  const landuseY = landuseHeights(map.areas);
  for (const a of map.areas) {
    if (a.rings[0]?.length) addFlatPolygon(ground.at(vertexCentroid(a.rings[0])), a.rings, areaY(a, landuseY), col(areaColor(a)));
  }

  if (map.playable && map.playable.length >= 3) {
    addWalls(edge, withWinding(map.playable, true), 0, EDGE_HEIGHT, col(PALETTE.playableEdge));
    addEdgeFence(fence, map.playable, map.roads, map.buildings, map.terrain);
  }

  for (const b of map.barriers ?? []) {
    const c = BARRIER_COLORS[b.kind];
    const mb = structures.at(b.points[Math.floor(b.points.length / 2)]);
    addBarrier(mb, b.points, BARRIER_THICKNESS[b.kind], b.h, col(c.side), col(c.top));
    if (b.kind === 'hoarding') addBarrierBand(mb, b.points, BARRIER_THICKNESS.hoarding + 0.02, b.h - HOARDING_BAND.height, b.h, col(HOARDING_BAND.color));
    const posts = BARRIER_POSTS[b.kind];
    if (posts) {
      const pc = col(POST_COLORS[b.kind] ?? c.side);
      for (const { p, dir } of postsAlong(b.points, posts.every)) {
        const half = posts.size / 2;
        addBarrier(mb, [[p[0] - dir[0] * half, p[1] - dir[1] * half], [p[0] + dir[0] * half, p[1] + dir[1] * half]], posts.size, b.h + posts.rise, pc);
      }
    }
  }

  const out = {
    props: propCells([...drawn.flatMap(onRoof), ...(map.fixtures ?? []).flatMap(fixtureProps)]),
    /** Tree models (Medium and High). */
    trees: propCells((map.trees ?? []).flatMap(treeModelProps)),
    /** Trunk plus one crown per tree (Low). */
    simpleTrees: propCells((map.trees ?? []).flatMap(treeProps)),
    buildings: buildings.build(),
    scenery: scenery.build(),
    roads: roads.build(),
    ground: ground.build(),
    base: base.build(),
    structures: structures.build(),
    edge: edge.build(),
    fence: fence.build(),
  };
  return {
    ...out,
    triangles:
      buildings.triangleCount + scenery.triangleCount + roads.triangleCount + ground.triangleCount + base.triangleCount +
      structures.triangleCount + edge.triangleCount + fence.triangleCount,
    ms: performance.now() - t0,
  };
}

/** A building's roof pieces, up on its level floor (everything drawn is lifted by the ground right under it). */
const onRoof = (b: Building): Prop[] => {
  const floor = levelFloor(b.rings[0] ?? []).y;
  return roofProps(b).map((p) => (HILLS.on ? { ...p, base: p.base + floor - hillAt(p.x, p.y) } : p));
};

/** How far the bare ground reaches, past the haze (m), and how far it lies under the rest, so big areas don't flicker against it from far away. */
const BASE = { far: 16000, y: -0.15, cell: 160 };
/** The bare ground: laid over the hills where there are any, one big square round them. */
function addBase(cells: ChunkedBuilder) {
  const up: Vec3 = [0, 1, 0];
  const white: RGB = [1, 1, 1];
  const square = (x0: number, y0: number, x1: number, y1: number) => {
    const mb = cells.at([(x0 + x1) / 2, (y0 + y1) / 2]);
    const [a, b, c, d] = [to3(x0, y0, BASE.y), to3(x1, y0, BASE.y), to3(x1, y1, BASE.y), to3(x0, y1, BASE.y)];
    mb.triangle(a, b, c, up, white);
    mb.triangle(a, c, d, up, white);
  };
  const [w, h] = HILLS.on ? [(HILLS.nx - 1) * HILLS.s, (HILLS.ny - 1) * HILLS.s] : [0, 0];
  const [x0, y0] = HILLS.on ? [HILLS.x0, HILLS.y0] : [0, 0];
  const [nx, ny] = [Math.ceil(w / BASE.cell), Math.ceil(h / BASE.cell)];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) square(x0 + i * BASE.cell, y0 + j * BASE.cell, x0 + (i + 1) * BASE.cell, y0 + (j + 1) * BASE.cell);
  const [x1, y1, f] = [x0 + nx * BASE.cell, y0 + ny * BASE.cell, BASE.far];
  square(-f, -f, f, y0);
  square(-f, y1, f, f);
  square(-f, y0, x0, y1);
  square(x1, y0, f, y1);
}

/** Groups props by grid cell (the cell of each prop's own position), in a stable order. */
export function propCells(props: Prop[]): Chunk<Prop[]>[] {
  const cells = new Map<string, Prop[]>();
  for (const p of props) {
    const key = chunkKey([p.x, p.y]);
    const list = cells.get(key);
    if (list) list.push(p);
    else cells.set(key, [p]);
  }
  return [...cells].sort(([a], [b]) => a.localeCompare(b)).map(([key, arrays]) => ({ key, arrays }));
}

const length = (pts: Point[]) => pts.slice(1).reduce((d, p, i) => d + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);

/**
 * Marking data for a point near one end of a road, as if the road ran straight on
 * past its end. Lets a gap-filling disc carry the road's lines across.
 */
function endAux(r: Road, atStart: boolean, total: number, mark: number): (q: Point) => Vec4 {
  const pts = r.points;
  const [a, b] = atStart ? [pts[0], pts[1]] : [pts[pts.length - 2], pts[pts.length - 1]];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const d: Point = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const p = atStart ? pts[0] : pts[pts.length - 1];
  const u = atStart ? 0 : total;
  return ([x, y]) => [u + (x - p[0]) * d[0] + (y - p[1]) * d[1], (x - p[0]) * -d[1] + (y - p[1]) * d[0], r.w / 2, mark];
}

/**
 * Roads, junction polygons, sidewalks and crossings into the road layer; flyover
 * structure into its own layer.
 */
function addRoads(roadCells: ChunkedBuilder, structureCells: ChunkedBuilder, map: MapData, drive: DeckStyle, walk: DeckStyle) {
  /** Everything for one road goes into the cell of its middle point. */
  const mid = (r: Road) => r.points[Math.floor(r.points.length / 2)];
  // Road ends that meet other roads but have no junction polygon get a disc to fill
  // the wedge-shaped gap. Counted per network so footways don't trigger road discs.
  const shared = new Map<string, number>();
  for (const r of map.roads) {
    const net = r.cls === 'path' ? 'w' : 'd';
    for (const p of r.points) {
      const k = `${net}${p[0]},${p[1]}`;
      shared.set(k, (shared.get(k) ?? 0) + 1);
    }
  }

  // Sidewalks first: they sit under the roads, so road corners and junctions cover them.
  const sidewalk = col(PALETTE.sidewalk);
  for (const r of map.roads) {
    if (r.cls === 'path' || r.z || r.part) continue;
    const sides = sidewalkBands(r);
    const w = SIDEWALK_WIDTH[r.cls];
    const roads = roadCells.at(mid(r));
    if (sides.left) addSidewalk(roads, r.points, r.w, w, 'left', SIDEWALK_Y, sidewalk);
    if (sides.right) addSidewalk(roads, r.points, r.w, w, 'right', SIDEWALK_Y, sidewalk);
  }

  const joins = deckJoins(map.roads);
  // Paths first so higher classes land on top in the merged buffer too.
  const order: RoadClass[] = ['path', 'service', 'minor', 'major'];
  for (const cls of order) {
    const color = col(PALETTE.road[cls]);
    for (const r of map.roads) {
      if (r.cls !== cls || r.part) continue; // C5's works are drawn by scene/C5Works.tsx
      const roads = roadCells.at(mid(r));
      const mark = cls === 'path' ? 0 : markCode(MARK.lanes, { lanes: laneCount(r), oneway: r.oneway, rank: RANK[cls] });
      const y = ROAD_Y[cls] + (r.lift ?? 0) * ROAD_LIFT;
      addRoadRibbon(roads, r.points, r.w, y, color, { z: r.z, trim: r.trim, mark });
      // The cut-back ends as plain asphalt, so curves and merges never leave a gap.
      for (const piece of cutBackPieces(r.points, r.z, r.trim)) addRoadRibbon(roads, piece.pts, r.w, y, color, { z: piece.zs });
      const net = cls === 'path' ? 'w' : 'd';
      const total = length(r.points);
      for (const atStart of [true, false]) {
        if ((r.trim?.[atStart ? 0 : 1] ?? -1) >= 0) continue; // a junction polygon covers this end
        const i = atStart ? 0 : r.points.length - 1;
        const p = r.points[i];
        if ((shared.get(`${net}${p[0]},${p[1]}`) ?? 0) < 2) continue;
        // A hair below the ribbons, so only the wedge gaps show.
        addDisc(roads, p, r.w / 2, y - 0.015 + (r.z?.[i] ?? 0), color, 8, endAux(r, atStart, total, mark));
      }
      if (r.z) addDeckStructure(structureCells.at(mid(r)), r.points, r.w, r.z, cls === 'path' ? walk : drive, joins.get(r.id));
    }
  }

  // Pillars under decks and posts under raised buildings (placed by pipeline/structures.ts).
  for (const p of map.pillars ?? []) addPillar(structureCells.at(p.p), p, drive.color, drive.underside);

  for (const j of map.junctions ?? []) {
    if (j.part) continue;
    addFlatPolygon(roadCells.at(j.ring[0]), [j.ring], (j.patch ? PATCH_Y : ROAD_Y[j.cls]) + j.z, col(PALETTE.road[j.cls]));
  }

  // Zebras: white bars over the road's own asphalt color, so lane lines don't show through.
  for (const c of map.crossings ?? []) addZebra(roadCells.at(c.c), c.c, c.dir, c.half, c.w, CROSSING_Y + c.z, col(PALETTE.road[c.cls]));
}
