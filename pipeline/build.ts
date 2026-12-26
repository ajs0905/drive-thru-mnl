/**
 * CLI: npm run pipeline [-- <input.geojson> <output.json>] [--playable <file> | --no-playable] [--margin <m>]
 *                        [--extras <file> | --no-extras]
 * Defaults: data/raw/bgc.geojson -> public/data/bgc.json, playable area from data/playable-area.geojson,
 * barriers and trees from data/raw/bgc-barriers.geojson when it exists.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { FeatureCollection, Polygon } from 'geojson';
import { createProjection, MAP_SCALE } from '../src/geo/projection';
import type { MapData, Point, Ring } from '../src/map/types';
import { clipToPlayable } from './clip';
import { correctHeights } from './corrections';
import { hillGrid, type GroundFile } from './hills';
import { levelHills } from './levelHills';
import { elevateRoads } from './elevation';
import { levelRoads, settleFurniture } from './levels';
import { layerRoads } from './roadLayers';
import { smoothRaisedCurves } from './smoothRaised';
import { placeLots } from './lots';
import { placeParkedCars } from './parking';
import { placeSidewalkDressing } from './sidewalks';
import { placeSigns } from './signs';
import { placeLights } from './lights';
import { placeStructures } from './structures';
import { dropBuildingsOnRoads, fitRoadWidths, trimBuildingsOffRoads } from './fitWidths';
import { dropNestedBuildings } from './overlaps';
import { placeCrossings } from './crossings';
import { buildJunctions } from './junctions';
import { closeMedianGaps } from './medians';
import { patchHoles } from './paving';
import { settleRaised } from './settleRaised';
import { extractMap } from './extract';
import { extractExtras, placeExtras, type ExtrasStats } from './barriers';
import { moveOutOfLanes } from './fixtureLanes';
import { pointInRing } from '../src/geometry/polygon';

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  if (i === -1) return undefined;
  const value = args[i + 1];
  args.splice(i, 2);
  return value;
};
const noPlayable = args.includes('--no-playable');
if (noPlayable) args.splice(args.indexOf('--no-playable'), 1);
const noExtras = args.includes('--no-extras');
if (noExtras) args.splice(args.indexOf('--no-extras'), 1);
const extrasArg = flag('--extras');
const playableArg = flag('--playable');
const margin = Number(flag('--margin') ?? 300);
const [input = 'data/raw/bgc.geojson', output = 'public/data/bgc.json'] = args;

const fail = (msg: string): never => {
  console.error(msg);
  process.exit(1);
};

const readJson = <T>(path: string): T => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch (err) {
    return fail(`Could not read ${path}: ${(err as Error).message}`);
  }
};

/** Finds the playable polygon: explicit flag, then data/, then data/raw/ (older location). */
function findPlayable(): string | undefined {
  if (noPlayable) return undefined;
  if (playableArg) return playableArg;
  return ['data/playable-area.geojson', 'data/raw/playable-area.geojson'].find((p) => existsSync(p));
}

/** First Polygon in a geojson.io export, as a lat/lon ring, and the district it names (`region` and `district` properties), if it does. */
function playableArea(path: string): { ring: [number, number][]; district?: MapData['district'] } {
  const fc = readJson<FeatureCollection>(path);
  const feature = fc.features?.find((f) => f.geometry?.type === 'Polygon');
  const poly = feature?.geometry as Polygon | undefined;
  if (!poly) return fail(`${path} has no Polygon. Draw one at geojson.io and export it as GeoJSON.`);
  const props = (feature?.properties ?? {}) as Record<string, unknown>;
  const named = typeof props.region === 'string' && typeof props.district === 'string';
  return { ring: poly.coordinates[0] as [number, number][], ...(named && { district: { region: props.region as string, name: props.district as string } }) };
}

if (!Number.isFinite(margin) || margin < 0) fail('--margin must be a number of meters >= 0');

const inPath = resolve(input);
const outPath = resolve(output);
const fc = readJson<FeatureCollection>(inPath);

const t0 = performance.now();
let map: MapData = extractMap(fc, { scale: MAP_SCALE });
map = { ...map, buildings: correctHeights(map.buildings) };

const playablePath = findPlayable();
if (playablePath) {
  const proj = createProjection(map.origin, map.scale);
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const area = playableArea(playablePath);
  const ring: Ring = area.ring.map(([lon, lat]): Point => {
    const { x, y } = proj.toLocal({ lat, lon });
    return [round2(x), round2(y)];
  });
  // geojson.io repeats the first point at the end; our rings don't.
  const [first, last] = [ring[0], ring[ring.length - 1]];
  if (ring.length > 1 && first[0] === last[0] && first[1] === last[1]) ring.pop();
  map = clipToPlayable(map, ring, margin);
  if (area.district) map = { ...map, district: area.district };
}
const elevation = elevateRoads(map.roads);
const settled = settleRaised(elevation.roads, map.buildings);
const rounded = smoothRaisedCurves(settled.roads);
const levelled = levelRoads(rounded.roads);
const fitted = fitRoadWidths(levelled.roads, map.buildings);
const onRoads = dropBuildingsOnRoads(map.buildings, fitted.roads);
const trimmedOff = trimBuildingsOffRoads(onRoads.buildings, fitted.roads);
const nested = dropNestedBuildings(trimmedOff.buildings);
const cleared = { ...onRoads, buildings: nested.buildings };
const medians = closeMedianGaps(fitted.roads);
const graph = buildJunctions(medians.roads);
const zebras = placeCrossings(graph.roads, graph.junctions);
const layered = layerRoads(zebras.roads);
map = {
  ...map,
  roads: layered.roads,
  junctions: graph.junctions,
  crossings: zebras.crossings,
  buildings: cleared.buildings,
  stats: { ...map.stats, roads: zebras.roads.length, buildings: cleared.buildings.length },
};
const paved = patchHoles(map);
map = { ...map, junctions: paved.junctions };
const extrasPath = noExtras ? undefined : (extrasArg ?? (existsSync('data/raw/bgc-barriers.geojson') ? 'data/raw/bgc-barriers.geojson' : undefined));
let extras: ExtrasStats | undefined;
let signals: Point[] = [];
if (extrasPath) {
  const raw = extractExtras(readJson<FeatureCollection>(resolve(extrasPath)), map.origin, map.scale);
  signals = raw.signals;
  const placed = placeExtras(raw, map, margin);
  extras = placed.stats;
  map = { ...map, barriers: placed.barriers, trees: placed.trees, fixtures: placed.fixtures, stats: { ...map.stats, extras } };
}
const structures = placeStructures(map.roads, map.buildings);
map = { ...map, pillars: structures.pillars, stats: { ...map.stats, structures: structures.stats } };
const lots = placeLots(map, fc);
map = {
  ...map,
  areas: [...map.areas, ...lots.areas],
  barriers: [...(map.barriers ?? []), ...lots.barriers],
  fixtures: [...(map.fixtures ?? []), ...lots.fixtures],
  trees: [...(map.trees ?? []), ...lots.trees],
  dressing: lots.dressing,
  stats: { ...map.stats, lots: lots.stats },
};
// Bollards and blocks OSM left in the lanes of roads that stay open around them go to the curb (pipeline/fixtureLanes.ts).
const lanes = moveOutOfLanes(map.roads, map.fixtures ?? [], (q) =>
  map.buildings.some((b) => (b.minH ?? 0) < 2.5 && pointInRing(q, b.rings[0]) && !b.rings.slice(1).some((h) => pointInRing(q, h))),
);
map = { ...map, fixtures: lanes.fixtures };
const parking = placeParkedCars(map);
map = {
  ...map,
  parked: [...parking.parked, ...lots.parked],
  stats: { ...map.stats, parking: { roads: parking.stats.roads, slots: parking.stats.slots, cars: parking.stats.cars } },
};
const lights = placeLights(map, signals);
map = { ...map, dressing: [...(map.dressing ?? []), ...lights.dressing], stats: { ...map.stats, lights: lights.stats } };
const sidewalks = placeSidewalkDressing(map);
map = { ...map, dressing: [...(map.dressing ?? []), ...sidewalks.dressing], stats: { ...map.stats, sidewalks: sidewalks.stats } };
const signs = placeSigns(map);
map = { ...map, dressing: [...(map.dressing ?? []), ...signs.dressing], stats: { ...map.stats, signs: signs.stats } };
if (levelled.terrain) map = settleFurniture({ ...map, terrain: levelled.terrain });
// The hills go in last: every other height is over them.
if (playablePath && existsSync('data/ground.json')) map = { ...map, hills: hillGrid(levelHills(readJson<GroundFile>('data/ground.json'), map)) };
if (map.stats.clip) {
  const sceneryLeft = cleared.buildings.filter((b) => b.scenery).length;
  map.stats.clip = { ...map.stats.clip, playableBuildings: cleared.buildings.length - sceneryLeft, sceneryBuildings: sceneryLeft };
}
const ms = performance.now() - t0;

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(map));

const kb = (p: string) => (statSync(p).size / 1024).toFixed(0);
const { bounds: b, stats } = map;
const pct = (n: number, d: number) => (d ? ((100 * n) / d).toFixed(1) : '0');
const hTagged = map.buildings.filter((x) => x.hSrc !== 'estimate').length;

console.log(`${input} (${kb(inPath)} KB) -> ${output} (${kb(outPath)} KB) in ${ms.toFixed(0)} ms`);
console.log(`  roads ${stats.roads}, buildings ${stats.buildings}, areas ${stats.areas} from ${stats.features} features`);
console.log(`  extent ${(b.maxX - b.minX).toFixed(0)} m x ${(b.maxY - b.minY).toFixed(0)} m`);
console.log(`  heights: ${hTagged} from tags (${pct(hTagged, map.buildings.length)}%), the rest estimated`);
if (stats.clip) {
  const c = stats.clip;
  console.log(`  playable area: ${playablePath}, scenery ring ${c.marginMeters} m`);
  console.log(`    buildings: ${c.playableBuildings} playable, ${c.sceneryBuildings} scenery, ${c.droppedBuildings} dropped`);
  console.log(`    dropped: ${c.droppedRoads} roads, ${c.droppedAreas} areas`);
} else {
  console.log('  no playable area (using everything)');
}
const e = elevation.stats;
console.log(
  `  elevation: ${e.raisedRoads} raised road pieces, ${e.rampsOnGround} ramps on approach roads, ` +
    `${e.rampsOnBridge} on the bridge itself (${e.goresKeptLow} ramps moved to stay out of other lanes, ${e.overlapsLeft} still overlapping), ${e.bridgesLeftAtGround} small bridges left at ground`,
);
const st = settled.stats;
console.log(
  `  raised cleanup: ${st.insideRemovedMeters.toFixed(0)} m of walkway inside buildings removed, ${st.scrapsRemoved} scraps removed, ` +
    `${st.endsLowered} mid-air ends brought down, ${st.endsAtBuildings} left at building walls`,
);
console.log(`  raised curves: ${rounded.smoothed} flyovers and ramps rounded (${rounded.added} points added)`);
console.log(`  levels: ${levelled.changed} roads with their own height (${levelled.closed} basement driveways closed), ${map.terrain ? `${map.terrain.nx} x ${map.terrain.ny} ground cells` : 'flat ground'}`);
console.log(`  road widths: ${fitted.stats.narrowed} of ${fitted.stats.checked} roads narrowed to fit between buildings`);
console.log(`  buildings standing on a road removed: ${cleared.dropped}; ${trimmedOff.stats.trimmed} cut back off a road, ${trimmedOff.stats.dropped} dropped (mostly on it)`);
console.log(`  buildings inside others removed: ${nested.hidden} hidden inside a bigger one, ${nested.outlines} construction outlines around a finished building`);
console.log(`  medians: ${medians.stats.widened} carriageways widened to close slivers under ${1.2} m`);
const g = graph.stats;
console.log(
  `  junctions: ${g.junctions} polygons (${g.clusters} merged from ${g.merged} nearby junctions), ${g.split} road splits, ` +
    `${g.continuations} plain continuations, ${g.failed} left as overlaps`,
);
const pv = paved.stats;
console.log(`  paving: ${pv.paved} of ${pv.holes} enclosed gaps filled with ${pv.patches} patches, the rest left as islands`);
const z = zebras.stats;
console.log(
  `  crossings: ${z.placed} zebras from ${z.ways} crossing ways (${z.moved} moved out of junctions; ` +
    `${z.waysWithoutRoad} cross no road, ${z.skippedShallow} hits too shallow, ${z.skippedRaised} under a flyover, ` +
    `${z.droppedOverlap} overlapping, ${z.droppedNoRoom} no room)`,
);
console.log(`  road layers: ${layered.stats.overlapping} roads overlap another of their class, ${layered.stats.lifted} drawn a few mm higher (${layered.stats.layers} layers)`);
if (extras) {
  const dropped = Object.entries(extras.dropped).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  console.log(
    `  extras from ${extrasPath}: ${extras.barriers} barrier pieces (${extras.barrierMeters} m, ${extras.gapsCut} openings cut), ` +
      `${extras.trees} trees (${extras.treesMoved} moved off a road, ${extras.treesClearedOfDecks} away from a flyover), ${extras.fixtures} gates, booms, bollards and blocks`,
  );
  if (dropped) console.log(`    dropped: ${dropped}`);
}
console.log(`  fixtures in open lanes: ${lanes.moved} bollards and blocks moved to the curb, ${lanes.dropped} dropped (no room there)`);
{
  const st = structures.stats;
  console.log(
    `  structures: ${st.deckPillars} deck pillars (${st.moved} moved off a road below, ${st.outriggers} beside the deck with a cap beam, ${st.skipped} left out, ${st.curbs ?? 0} with a curb around the base), ` +
      `${st.supports} posts under ${st.raisedBuildings} raised buildings and canopies`,
  );
}
{
  const p = parking.stats;
  const why = Object.entries(p.skipped).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  console.log(`  parked cars: ${p.cars} on ${p.roads} streets (${p.slots} curb slots; skipped: ${why})`);
}
{
  const l = lots.stats;
  const kinds = Object.entries(l.byKind).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  const walls = Object.entries(l.wallMeters).map(([k, v]) => `${v} m of ${k}`).join(', ');
  const dressed = Object.entries(lots.dressing.reduce<Record<string, number>>((m, d) => ({ ...m, [d.k]: (m[d.k] ?? 0) + 1 }), {})).map(([k, v]) => `${k} ${v}`).join(', ');
  console.log(`  lots: ${kinds}; ${walls} (${l.openings ?? 0} footpath openings with bollards, ${l.gates ?? 0} gates across roads); ${(l.openArea / 1e4).toFixed(1)} ha open, ${(l.closedArea / 1e4).toFixed(1)} ha closed off`);
  console.log(`    parking yard: ${l.stalls} stalls, ${lots.parked.length} cars; ${lots.trees.length} park trees; dressing: ${dressed}`);
}
{
  const l = lights.stats;
  const why = Object.entries(l.skipped).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  console.log(`  lights: ${l.signals} traffic lights on mast arms and ${l.signalPoles} on poles (${l.across ?? 0} of them on a post across the junction) at ${l.junctions} junctions in ${l.intersections ?? 0} intersections (from ${l.signalNodes} signal nodes), ${l.streetlights} street lights (skipped: ${why})`);
}
{
  const w = sidewalks.stats;
  const list = (r: Record<string, number>) => Object.entries(r).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  console.log(`  sidewalks: ${list(w.placed)} (skipped: ${list(w.skipped)})`);
}
{
  const g = signs.stats;
  const list = (r: Record<string, number>) => Object.entries(r).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ');
  console.log(`  signs: ${list(g.placed)} (skipped: ${list(g.skipped)})`);
}
const skipped = Object.entries(stats.skipped).sort((a, b) => b[1] - a[1]);
if (skipped.length) console.log(`  skipped: ${skipped.map(([k, v]) => `${k} ${v}`).join(', ')}`);
