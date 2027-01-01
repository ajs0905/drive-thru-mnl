/**
 * Shape of the processed map file the pipeline writes and the game reads.
 * Coordinates are local meters: [x east, y north], rounded to centimeters.
 */

export type Point = [x: number, y: number];
/** A closed ring. The pipeline does not repeat the first point at the end. */
export type Ring = Point[];

export type RoadClass = 'major' | 'minor' | 'service' | 'path';

export interface Road {
  id: string;
  highway: string;
  cls: RoadClass;
  name?: string;
  /** Surface width in meters (from width / lanes / oneway tags, see pipeline/roadWidth.ts). */
  w: number;
  /** Its width at each point, where a flyover or ramp takes more room than its lanes (`w`). */
  ws?: number[];
  /** OSM layer: 1 = one level up (flyovers, footbridges), -1 = below (underpasses). */
  layer?: number;
  /** Bridge, viaduct, or other raised structure. */
  bridge?: true;
  /** Underpass or covered section. Drawn at ground level for now. */
  tunnel?: true;
  /** Lane count (tagged, or derived from the width). Drivable roads only. */
  lanes?: number;
  /** One-way carriageway (half of a divided road, a ramp, a roundabout). */
  oneway?: true;
  /** Tagged speed limit (km/h). Drivable roads only. */
  maxspeed?: number;
  /** Part of a roundabout or traffic circle (OSM junction=roundabout or circular). */
  roundabout?: true;
  /** Which sides have a sidewalk. Drivable roads only. */
  sidewalk?: SidewalkSides;
  /** Sides where the street parking tags rule out parking. */
  noParking?: 'both' | 'left' | 'right';
  /** Mapped pedestrian crossing. The pipeline turns these into `crossings` and drops the way. */
  crossing?: true;
  /** Outside the playable area: rendered, but not drivable. */
  scenery?: true;
  points: Point[];
  /** Height of each point above the ground, in meters. Missing = all at ground level. */
  z?: number[];
  /**
   * Meters to leave undrawn at the start and end, where a junction polygon covers the
   * road instead. -1 means that end isn't at a junction polygon. Missing = [-1, -1].
   */
  trim?: [start: number, end: number];
  /**
   * Drawing layer among same-class roads that overlap it (pipeline/roadLayers.ts): drawn
   * a few millimeters higher per layer so overlapping surfaces don't flicker.
   */
  lift?: number;
  /** Where a car's nose waits at the start and end (m from that end): behind the line painted there. 0: none. */
  hold?: [start: number, end: number];
  /** Part of the C5 works by SM Aura (pipeline/levels.ts): drawn and built by geometry/c5Works.ts instead of as a plain road. */
  part?: C5Part;
}

/** `nb` and `sb` are C5's two sides, `inner`, `pocket` and `merge` the lanes joining them down in the cut. */
export type C5Part = 'nb' | 'sb' | 'inner' | 'pocket' | 'merge' | 'lane' | 'service' | 'bridge' | 'upper' | 'ramp' | 'flyover' | 'lower';

export type SidewalkSides = 'both' | 'left' | 'right' | 'none';

/** The paved area where roads meet, drawn as one polygon instead of overlapping road ends. */
export interface Junction {
  id: string;
  ring: Ring;
  /** Height above the ground (junctions on raised roads). */
  z: number;
  /** Highest class among the roads that meet here (decides its draw order). */
  cls: RoadClass;
  /** A patch filling a small gap between roads: drawn just under the road surfaces. */
  patch?: true;
  /** Between roads of the C5 works: drawn with them. */
  part?: true;
  /** Its asphalt is in `streets`. */
  covered?: true;
}

/**
 * A zebra crossing: a straight band across one road, edge to edge, where a mapped
 * crossing footway cuts across it.
 */
export interface Crossing {
  /** Where the crossing meets the road's centerline. */
  c: Point;
  /** Unit direction of the road there (the zebra's bars run this way). */
  dir: Point;
  /** Half the road's width: the zebra spans from -half to +half across it. */
  half: number;
  /** Width of the band along the road. */
  w: number;
  /** Height of the road surface there. */
  z: number;
  /** Class of the road it crosses (its asphalt shows between the bars). */
  cls: RoadClass;
}

/** A flat shape: the outer ring and its holes, each a list of points as in map/streets.ts (`pack`), like every list of points in `Streets`. */
export type Shape = number[][];

/**
 * The streets as they're drawn (pipeline/roads): one outline of asphalt and what lies around it. Everything painted is measured
 * along the streets' own lines: the line's index, meters along it, meters to its left.
 */
export interface Streets {
  /** Each street's line, and its height over the street level where it leaves the ground (station, height, ...). */
  lines: { p: number[]; z?: number[] }[];
  /** Lane and edge lines: line, meters to its left, from, to, how many dashes (0: no gaps), 1 for yellow. */
  runs: number[][];
  /** Lines to wait at: line, station, from and to across it. */
  bars: number[][];
  /** Turn arrows: line, station of the tail, meters to its left, the ways to go (1 left, 2 ahead, 4 right, added up). */
  arrows: number[][];
  /** The edge lines along the curbs. */
  edge: number[][];
  /** Short ones round the end of an island that C5's own line reaches: C5 draws them on in its own color (geometry/c5Works.ts), so no line changes color halfway round. */
  around?: number[][];
  /** The lines round the medians and islands C5 runs along (pipeline/roads/rings.ts), drawn with C5's own. */
  rings?: { p: number[]; yellow?: boolean }[];
  /** Yellow boxes, painted as their outline and one big X: the four corners, in turn. */
  boxes: number[][];
  /** Lines of their own where ramps leave and join: their points, height over the street level, width, and how many dashes (0: no gaps). */
  paint?: { p: number[]; z?: number[]; w: number; n: number }[];
  /** The stripes in the painted triangles there: the four corners, the long sides first to second and fourth to third, then their heights over the street level if they have any. */
  hatch?: number[][];
  /** The curb islands round the ends of the ramps' walls: rows of eight points across (`islands` in geometry/streets.ts), from behind to the front, and each point's height over the asphalt. */
  noses?: { p: number[]; z: number[] }[];
  /** Asphalt sloping up to a ramp's low edge there: along the street, along the edge, and how high the edge is over the street level. */
  aprons?: { a: number[]; b: number[]; z: number[]; /** So many pieces from the start lie under a curb island: not drawn, seen edge-on they'd show through it. */ under?: number }[];
  /** Streets, driveways, sidewalks and the ground of the blocks, cut to pieces. */
  main: Shape[];
  side: Shape[];
  walk: Shape[];
  ground: Shape[];
  /** Asphalt filled in between C5's own roads: drawn like theirs. */
  mend?: Shape[];
  /** The grass on medians and islands (pipeline/roads/greens.ts), and its edges where paving goes across. */
  green?: Shape[];
  greenEdge?: number[][];
  /** The curb: the asphalt's outline, asphalt on the left. */
  curb: number[][];
  /** The low curb round the parks, open where a path comes in. */
  lawnCurb?: number[][];
  /** The ground of the ways through the parks. */
  ways?: Shape[];
  /** Where the curb is lowered (geometry/ramps.ts): x, y at the curb, the way into the sidewalk (radians), half the width. */
  ramps?: number[][];
  /** The sidewalk on those ramps, cut where its height changes. */
  slopes?: Shape[];
}

/** Where a building's render height came from. */
export type HeightSource = 'tag' | 'levels' | 'estimate';

export interface Building {
  id: string;
  name?: string;
  /** Value of the OSM `building` tag ("yes", "house", "office", ...). */
  type: string;
  /** Meters, from the `height` tag if present. */
  height?: number;
  /** From `building:levels` if present. */
  levels?: number;
  /** Top of the building above the ground, in meters. */
  h: number;
  /** Bottom of the building above the ground (canopies, skybridges). Missing = 0. */
  minH?: number;
  hSrc: HeightSource;
  /** Outside the playable area: rendered as backdrop only. */
  scenery?: true;
  /** rings[0] is the outer outline, the rest are holes. */
  rings: Ring[];
}

export type AreaKind = 'park' | 'water' | 'landuse' | 'plaza' | 'parking';

export interface Area {
  id: string;
  kind: AreaKind;
  landuse?: string;
  /** Level with the sidewalks, and cut so nothing lies over anything else (pipeline/roads/level.ts). */
  level?: true;
  rings: Ring[];
}

/**
 * Wall, fence, hedge or guard rail (OSM `barrier=*` ways), standing on the ground. Plus the
 * two kinds pipeline/lots.ts puts around empty lots: construction hoarding (ribbed metal)
 * and a plastered lot wall with pillars.
 */
export type BarrierKind = 'wall' | 'fence' | 'hedge' | 'rail' | 'hoarding' | 'lotwall' | 'island' | 'sitegate' | 'railing' | 'steelgate';

export interface Barrier {
  id: string;
  kind: BarrierKind;
  /** Height in meters (tagged, or a default per kind). */
  h: number;
  /** What it stands on (m, three.js y), where that isn't the street: it's `h` high from there. */
  y?: number;
  /** Outside the playable area: rendered, but never collidable. */
  scenery?: true;
  /** Cut open where roads and paths pass through, so it never blocks a street. */
  points: Point[];
}

/** Broadleaf crown or palm. Tagged species decide; untagged trees get a seeded pick. */
export type TreeShape = 'broad' | 'palm';

export interface Tree {
  p: Point;
  shape: TreeShape;
  /** Size factor around 1 (seeded per tree, or from a height tag). */
  s: number;
}

/** Small things on the street: gate posts, parking booms, bollards, concrete blocks, the stone piers of a railing. */
export type FixtureKind = 'gate' | 'boom' | 'bollard' | 'block' | 'pier';

export interface Fixture {
  kind: FixtureKind;
  p: Point;
  /**
   * Direction the fixture spans, radians counter-clockwise from east: across the road
   * for gates and booms (or along the wall for a gate in a wall), along the road for blocks.
   */
  rot: number;
  /** What it stands on (m, three.js y), where that isn't the street. */
  y?: number;
  /** Gates and booms: the opening they span, in meters. */
  span?: number;
}

/**
 * A pillar or post standing on the ground: under flyovers and footbridges, or holding
 * up a raised building or canopy. Square, `size` wide, turned by `rot` (radians).
 */
export interface Pillar {
  p: Point;
  /** Height of its top (m). */
  top: number;
  size: number;
  rot: number;
  /** For a pillar beside a deck: the point under the deck its cap beam reaches to. */
  cap?: Point;
  /** A low concrete curb around its base, reaching this far past its sides (m); only where that stays out of the lanes. */
  curb?: number;
}

/**
 * Street and lot dressing (pipeline/lots.ts, pipeline/sidewalks.ts): things placed by rule
 * that the map doesn't have. Sizes and which ones are solid: src/geometry/dressing.ts.
 */
export type DressingKind =
  | 'container' | 'crane' | 'mound' | 'pipes' | 'crates' | 'dumpster' | 'worklight'
  | 'lamp' | 'bench' | 'pavilion'
  | 'booth' | 'stall' | 'wheelstop'
  | 'shed' | 'kiosk' | 'planter' | 'hydrant' | 'bin'
  | 'streetlight' | 'signal' | 'signalpole'
  | 'signstop' | 'signoneway' | 'signspeed' | 'signnose' | 'separator';

export interface Dressing {
  k: DressingKind;
  /** Center on the ground (map space), and the direction of its long side (radians counter-clockwise from east). */
  p: Point;
  rot: number;
  /**
   * Paint, for the kinds that come in colors (containers): an index into DRESSING_TINTS. For
   * signs, which face: the speed on a speed limit sign (an index into SIGN_SPEEDS), which way
   * a one-way sign's arrow points (0 right, 1 left, as the driver sees it).
   */
  c?: number;
  /** Height of the ground it stands on (m), where that isn't street level. */
  y?: number;
  /** A lamp up on a deck: how far from its foot the road ends on the other side (m). */
  far?: number;
  /** How much the road under it rises per meter east and north: a lamp's light lies on it, a separator stands on it. */
  tilt?: Point;
}

/** A car parked at the curb (pipeline/parking.ts). */
export interface ParkedCar {
  /** Center on the ground (map space) and heading (radians counter-clockwise from east). */
  p: Point;
  rot: number;
  /** Model and paint: indices into PARKED_MODELS and PARKED_PAINTS (src/car/parked.ts). */
  v: number;
  c: number;
  /** Height it stands at (three.js y), when not the street's: on raised land, or a stall on a parking deck's floor (those are added at run time). */
  y?: number;
}

export interface MapStats {
  features: number;
  roads: number;
  buildings: number;
  areas: number;
  skipped: Record<string, number>;
  /** Filled in when the map is clipped to a playable area. */
  clip?: {
    marginMeters: number;
    playableBuildings: number;
    sceneryBuildings: number;
    droppedBuildings: number;
    droppedRoads: number;
    droppedAreas: number;
  };
  /** Filled in when barriers and trees from the second export were added. */
  extras?: { barriers: number; barrierMeters: number; gapsCut: number; trees: number; treesMoved: number; treesClearedOfDecks?: number; fixtures: number; dropped: Record<string, number> };
  structures?: { deckPillars: number; moved: number; outriggers: number; skipped: number; curbs?: number; raisedBuildings: number; supports: number };
  parking?: { roads: number; slots: number; cars: number };
  lots?: LotStats;
  sidewalks?: { placed: Record<string, number>; skipped: Record<string, number> };
  lights?: { signalNodes: number; junctions: number; intersections?: number; signals: number; signalPoles: number; across?: number; streetlights: number; skipped: Record<string, number> };
  signs?: { placed: Record<string, number>; skipped: Record<string, number> };
}

/** What pipeline/lots.ts did with the empty land inside the drivable area. */
export interface LotStats {
  /** Lots by what they became: open (park, field, parking yard) or closed off. */
  byKind: Record<string, number>;
  /** Meters of wall by barrier kind. */
  wallMeters: Record<string, number>;
  /** Ground left open to drive on, and closed off (m2). */
  openArea: number;
  closedArea: number;
  stalls: number;
  /** Openings with bollards where a footpath goes in, and gates where a road does. */
  openings?: number;
  gates?: number;
}

/** A piece standing where a road is dug up (geometry/roadblocks.ts kinds): cones, plastic barriers, a sign. */
export interface Roadwork {
  kind: 'cone' | 'plastic' | 'sign';
  p: Point;
  /** Map heading its front faces. */
  rot: number;
  /** Height it stands at (m, three.js y). */
  y: number;
}

/** Ground that isn't at street level: a grid of heights (m), `nx` across for each of `ny` rows, south to north. Outside it the ground is 0. */
export interface Terrain {
  x0: number;
  y0: number;
  /** Size of a cell (m). */
  s: number;
  nx: number;
  ny: number;
  h: number[];
  /** Around everything that lies lower: no flat ground is drawn inside (scene/groundMaterial.ts). */
  outline?: Ring;
}

/** The real ground (geometry/hills.ts): heights every `s` m, row by row from south to north. Each row is its first height, the step to the next, then how much every step changes from the one before (cm). */
export interface HillGrid {
  x0: number;
  y0: number;
  s: number;
  nx: number;
  ny: number;
  h: number[];
}

export interface MapData {
  version: 7;
  origin: { lat: number; lon: number };
  /** Game meters per real meter across the ground (see MAP_SCALE). Missing means 1. */
  scale?: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  /** Outline of the drivable area, if one was given to the pipeline. */
  playable?: Ring;
  /** The district the playable area is, and its region (named in the playable area's file), for the map's header. */
  district?: { region: string; name: string };
  roads: Road[];
  /** Junction polygons between drivable roads. */
  junctions: Junction[];
  /** The generated streets, drawn instead of the plain road pieces inside the playable area. */
  streets?: Streets;
  crossings: Crossing[];
  buildings: Building[];
  areas: Area[];
  /** From the second export (data/barriers.overpassql). Missing when it wasn't given. */
  barriers?: Barrier[];
  trees?: Tree[];
  fixtures?: Fixture[];
  /** Pillars under decks and posts under raised buildings (pipeline/structures.ts). */
  pillars?: Pillar[];
  /** Cars parked along the curbs (and in the stalls of open parking lots). */
  parked?: ParkedCar[];
  /** Construction yards, lot interiors, park and sidewalk furniture (placed by rule). */
  dressing?: Dressing[];
  /** How high the ground lies; every other height in the map is over it. */
  hills?: HillGrid;
  /** Where the ground lies lower than the streets (pipeline/levels.ts). */
  terrain?: Terrain;
  roadworks?: Roadwork[];
  stats: MapStats;
}
