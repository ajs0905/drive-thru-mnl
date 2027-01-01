/**
 * CLI: npm run pipeline [-- <input.geojson> <output.json>] [--playable <file> | --no-playable] [--margin <m>]
 *                        [--extras <file> | --no-extras]
 * Defaults: data/raw/bgc.geojson -> public/data/bgc.json, playable area from data/playable-area.geojson,
 * barriers and trees from data/raw/bgc-barriers.geojson when it exists.
 */
import { clearSites, siteLots } from './sites';
import { clashes, closeOff } from './closeOff';
import { landStairs } from './roads/stairs';
import { standBack } from './roads/standBack';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { FeatureCollection, Polygon } from 'geojson';
import { createProjection, MAP_SCALE } from '../src/geo/projection';
import type { MapData, Point, Ring, Road } from '../src/map/types';
import { clipToPlayable } from './clip';
import { correctHeights, moveBuildings } from './corrections';
import { c5Stations, lowOutline } from '../src/geometry/c5Frame';
import { terrainBox } from '../src/geometry/terrain';
import { hillGrid, type GroundFile } from './hills';
import { levelHills } from './levelHills';
import { elevateRoads } from './elevation';
import { levelRoads, settleFurniture } from './levels';
import { layerRoads } from './roadLayers';
import { smoothRaisedCurves } from './smoothRaised';
import { placeLots } from './lots';
import { placeParkedCars } from './parking';
import { placeSidewalkDressing } from './sidewalks';
import { clearOfBlocks, noseDressing } from './noses';
import { placeSigns } from './signs';
import { deckLamps } from './deckLamps';
import { GREEN, greens } from './roads/greens';
import { islandLines } from './roads/rings';
import { Line } from '../src/geometry/line';
import { smoothDecks } from './smoothDecks';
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
import { distanceToSegment, pointInRing } from '../src/geometry/polygon';
import { clearStreets } from './roads/clear';
import { nearLights } from './roads/lamps';
import { clearRoads } from './clearRoads';
import { DECK, DECK_BUILDINGS, parkingDecks, streetFacing } from '../src/geometry/parkingDecks';
import { wedges } from '../src/geometry/c5Works';
import { bendEnds, sideBySide, MEDIAN } from '../src/geometry/c5Lanes';
import { layRoads, pieces, shapes } from './roads/lay';
import { areasOffRoads, makeRoom } from './roads/room';
import { makeParks } from './roads/parks';
import { roundPiers, sensible } from './roads/zebras';
import { cutLand, cutRamps, levelLand, placeRamps, splitSlivers } from './roads/level';
import { LAND } from '../src/geometry/land';
import { RAMP, Ramps } from '../src/geometry/ramps';
import { dressingCorners } from '../src/geometry/dressing';
import { STREET_Y } from '../src/geometry/streets';
import { listLoose, sweepLoose, tidyBuildings } from './loose';
import { pack, unpack } from '../src/map/streets';
import { area, both, close, CORNER, cutLines, group2, grow, Inside, minus, stroke, union } from './roads/surface';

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
map = { ...map, buildings: moveBuildings(correctHeights(map.buildings)) };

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
map = clearSites(map);
const elevation = elevateRoads(map.roads);
const settled = settleRaised(elevation.roads, map.buildings);
const rounded = smoothRaisedCurves(settled.roads);
const levelled = levelRoads(rounded.roads);
const extrasPath = noExtras ? undefined : (extrasArg ?? (existsSync('data/raw/bgc-barriers.geojson') ? 'data/raw/bgc-barriers.geojson' : undefined));
const rawExtras = extrasPath ? extractExtras(readJson<FeatureCollection>(resolve(extrasPath)), map.origin, map.scale) : undefined;

// The streets you drive on are made by the road generator (pipeline/roads). The scenery's roads past the edge and C5's works keep the plain way.
const drivable = (r: Road) => r.cls !== 'path';
const elsewhere = (r: Road) => !!r.scenery || !!r.part;
// C5 keeps the width it's laid out with: the houses give way there, as along every street (roads/room.ts).
const plainRoads = levelled.roads.filter((r) => !drivable(r) || elsewhere(r));
const fitted = fitRoadWidths(plainRoads.filter((r) => !r.part), map.buildings);
fitted.roads = plainRoads.map((r) => fitted.roads.find((o) => o.id === r.id) ?? r);
// Down in Pembo the sidewalks count too.
const withWalks = fitted.roads.map((r) => (r.part === 'lower' ? { ...r, w: r.w + 4.4 } : r));
const onRoads = dropBuildingsOnRoads(map.buildings, withWalks);
const trimmedOff = trimBuildingsOffRoads(onRoads.buildings, withWalks);
// A house that can't give way enough down there goes.
const lowerRoads = withWalks.filter((r) => r.part === 'lower');
const clearOf = trimmedOff.buildings.filter((b) => !lowerRoads.some((r) => r.points.some((p, i) => { const q = r.points[i - 1]; return !!q && b.rings[0].some((e, k) => { const f = b.rings[0][(k + 1) % b.rings[0].length]; return [0, 0.25, 0.5, 0.75].some((t) => distanceToSegment([e[0] + (f[0] - e[0]) * t, e[1] + (f[1] - e[1]) * t], q, p) < r.w / 2 - 0.9); }); })));
const nested = dropNestedBuildings(clearOf);
const cleared = { ...onRoads, buildings: nested.buildings };
const medians = closeMedianGaps(fitted.roads);
const graph = buildJunctions(medians.roads);
const zebras = placeCrossings(graph.roads, graph.junctions);
const layered = layerRoads(zebras.roads);
const paved = patchHoles({ ...map, roads: layered.roads, junctions: graph.junctions });

const turns = new Map(fc.features.flatMap((f) => { const v = (f.properties ?? {}) as Record<string, string>; return v['turn:lanes'] ? [[String(f.id ?? v['@id']), v['turn:lanes']] as const] : []; }));
const indoors = new Inside(map.buildings.filter((b) => !b.scenery && (b.minH ?? 0) < 2.5).map((b) => b.rings[0]));
const laidLog: string[] = [];
const needed = new Set(parkingDecks(map).flatMap((d) => d.doors.flatMap((door) => { const s = streetFacing(door, levelled.roads); return s ? [levelled.roads[s.road].id] : []; })));
const laid = layRoads({
  needed,
  roads: levelled.roads.filter((r) => drivable(r) && !elsewhere(r)),
  fixed: levelled.roads.filter((r) => drivable(r) && elsewhere(r)),
  signals: rawExtras?.signals ?? [],
  crossings: levelled.roads.filter((r) => r.crossing && !r.scenery && !r.z),
  indoors: (p) => indoors.has(p),
  stays: map.buildings.filter((b) => DECK_BUILDINGS.has(b.id)).map((b) => b.rings[0]),
  turns,
  log: (s) => laidLog.push(s),
});
const tick = (s: string) => { if (process.env.TICK) console.log(s, Math.round(performance.now() - t0)); };
tick('laid');
// Every door of a parking building has asphalt up to the street, at the street's height like its floor.
const garages = parkingDecks(map);
let driveIns: Ring[] = [];
const garageInside = grow(union(garages.map((d) => (area([d.ring]) > 0 ? [...d.ring] : [...d.ring].reverse()))), -0.45);
{
  const sf = laid.surface;
  const road = new Inside(sf.all);
  const aprons = garages.flatMap((d) => d.doors.flatMap((door) => {
    const out = pointInRing([door.p[0] + door.n[0], door.p[1] + door.n[1]], d.ring) ? -1 : 1;
    const at = (along: number, across: number): Point => [door.p[0] + door.n[0] * out * along - door.n[1] * across, door.p[1] + door.n[1] * out * along + door.n[0] * across];
    const half = DECK.door / 2 + 0.4;
    let far = 0.5;
    while (far < 20 && ![-half, 0, half].every((w) => road.has(at(far, w)))) far += 0.5;
    if (far >= 20) return [];
    const box = [at(-0.4, -half), at(far + 2.5, -half), at(far + 2.5, half), at(-0.4, half)];
    return [area([box]) > 0 ? box : box.reverse()];
  }));
  // Round where it comes out on the street, like any driveway.
  const mouths = aprons.flatMap((a) => { const here = union(both(sf.all, grow([a], 14)), [a]); return both(minus(close(here, CORNER.drive), here), grow([a], CORNER.drive + 0.5)).filter((q) => area([q]) > 0.05 && area([q]) < 9); });
  driveIns = union(aprons, mouths) as Ring[];
  // Only at the entrances: closed all over the city, it leaves crumbs on every round corner.
  const doorway = both(sf.all, grow(union(driveIns as Point[][]), 3));
  const add = minus(minus(both(close(union(doorway, driveIns as Point[][]), 0.1), grow(union(driveIns as Point[][]), 1)), sf.all), garageInside).filter((q) => Math.abs(area([q])) > 0.05);
  Object.assign(sf, { side: union(sf.side, add), all: union(sf.all, add), walk: minus(sf.walk, add) });
}
// The lots kept free for the malls: their outline, and the driveways up to their closed gates.
const cutRing = levelled.terrain ? grow(union([lowOutline(c5Stations({ roads: levelled.roads }), terrainBox(levelled.terrain))]), -0.3) : [];
const sites = siteLots(union(laid.surface.all, laid.surface.others), laid.surface.walk, cutRing, map.buildings);
{
  const sf = laid.surface;
  const add = minus(union(sites.flatMap((q) => q.drives)), union(sf.all, sf.others)).filter((q) => Math.abs(area([q])) > 0.05);
  Object.assign(sf, { side: union(sf.side, add), all: union(sf.all, add), walk: minus(sf.walk, add) });
}
const garageFloors = union(garages.map((d) => (area([d.ring]) > 0 ? [...d.ring] : [...d.ring].reverse())));
const room = makeRoom(cleared.buildings, laid.surface);
tick('room');
// Filling stations and terminals: their roofs stand on posts for a reason.
const stations = new Set(fc.features.flatMap((f) => { const t = (f.properties ?? {}) as Record<string, string>; return t.amenity === 'fuel' || t.amenity === 'bus_station' || t.public_transport || /terminal|station/i.test(t.name ?? '') ? [String(f.id ?? t['@id'])] : []; }));
const tidied = tidyBuildings(room.buildings, laid.roads, stations, DECK_BUILDINGS);
const region = grow(map.playable ? [map.playable] : [], 0);
const low = levelled.terrain?.outline?.length ? [levelled.terrain.outline] : [];
const offRoad = union(union(laid.surface.all, laid.surface.walk), laid.surface.others);
// Footpaths keep only what's off the streets and their sidewalks.
const paths = layered.roads.flatMap((r): Road[] => {
  if (r.part && (laid.cut.has(`${r.id}|0`) || laid.cut.has(`${r.id}|1`))) return [{ ...r, trim: [Math.max(r.trim?.[0] ?? -1, laid.cut.get(`${r.id}|0`) ?? -1), Math.max(r.trim?.[1] ?? -1, laid.cut.get(`${r.id}|1`) ?? -1)] }];
  if (r.cls !== 'path' || r.scenery || r.z) return [r];
  return cutLines([r.points], offRoad).filter((l) => l.length > 1 && l.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0) > 4).map((points, i) => ({ ...r, id: i ? `${r.id}~${i}` : r.id, points: points.map(([x, y]): Point => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]) }));
});
// A footbridge's stairs that come down in the middle of a street land in front of it.
const inStreet = new Inside(union(laid.surface.all, laid.surface.others));
{
  const landed = landStairs(paths, (p) => inStreet.has(p));
  paths.splice(0, paths.length, ...landed.paths);
  console.log(`  footbridge stairs in a street: ${landed.cut} made shorter, ${landed.gone} gone`);
}
const parks = makeParks({ areas: map.areas, buildings: tidied.buildings, roads: paths, playable: map.playable ?? [], streets: laid.net.streets, surface: laid.surface });
// Around C5's cut its own works bring the curbs.
// The painted wedges where its roads part have their asphalt from there too: the streets' own is drawn towards the camera and would hide the stripes.
const works = sideBySide(bendEnds(levelled.roads)).roads.filter((r) => r.part);
const painted = union(wedges(works).map((q) => (area([q]) < 0 ? [...q].reverse() : q)));
// (The city's asphalt reaches a bit in over C5's, so no hairline of bare ground is left between the two.)
const drawn = { ...shapes({ ...laid.surface, main: minus(union(laid.surface.main, both(grow(minus(laid.surface.main, laid.surface.mend), 0.3), minus(laid.surface.flat, grow(laid.surface.mend, 0.35)))), painted) }, region, union(low), parks.lawns, union(cutRing)), lawnCurb: parks.curb.map(pack) };
// No curb across a parking building's door, no edge line across its driveway.
const openLines = (list: number[][], holes: Point[][]) => (holes.length ? cutLines(list.map(unpack), holes).filter((l) => l.length > 1) as Point[][] : list.map(unpack)).map(pack);
drawn.curb = openLines(drawn.curb, grow(garageFloors, 0.15) as Point[][]);
laid.streets.edge = openLines(laid.streets.edge, grow(driveIns, 1.2) as Point[][]);
// A curb lies along the asphalt's edge and a line a little in from it: what runs out over the middle, where C5's asphalt and ours meet, is neither.
{
  const theirs = union(laid.surface.others, union(laid.surface.flat, laid.surface.steep));
  const whole = close(union(laid.surface.all, theirs), 0.4);
  const long = (l: number[]) => unpack(l).reduce((s, p, i, all) => (i ? s + Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]) : 0), 0);
  drawn.curb = openLines(drawn.curb, grow(whole, -0.55) as Point[][]).filter((l) => long(l) > 1.5);
  // Nor does a line turn in across the road right where C5's own begins.
  laid.streets.edge = openLines(laid.streets.edge, union(grow(whole, -0.8), both(grow(theirs, 2), grow(whole, -0.42))) as Point[][]).filter((l) => long(l) > 1.5);
  // Or flare out a little there, where the asphalt of the two isn't quite as wide: off, so C5's line runs straight on into it.
  const by = new Inside(grow(stroke(works.map((r) => r.points), 12), 10) as Point[][]);
  const unhooked = (l: Point[]): Point[] => {
    if (l.length < 4 || !by.has(l[0])) return l;
    const way = (i: number) => Math.atan2(l[i + 1][1] - l[i][1], l[i + 1][0] - l[i][0]);
    let gone = 0;
    for (let i = 0, d = 0; i + 2 < l.length; i++) {
      d += Math.hypot(l[i + 1][0] - l[i][0], l[i + 1][1] - l[i][1]);
      if (d > 5.5) break;
      // How far it goes on straight from here.
      let after = 0;
      for (let k = i + 1; k + 1 < l.length && Math.abs(Math.atan2(Math.sin(way(k) - way(i + 1)), Math.cos(way(k) - way(i + 1)))) < 0.05; k++) after += Math.hypot(l[k + 1][0] - l[k][0], l[k + 1][1] - l[k][1]);
      const turn = Math.max(...Array.from({ length: i + 1 }, (_, k) => Math.abs(Math.atan2(Math.sin(way(k) - way(i + 1)), Math.cos(way(k) - way(i + 1))))));
      // The straight part starts here, and the bit before it is no corner or round end of an island.
      if (after > 8) { if (turn > 0.1 && turn < 1.2) gone = i + 1; break; }
    }
    return l.slice(gone);
  };
  laid.streets.edge = laid.streets.edge.map((l) => pack(unhooked((unhooked(unpack(l) as Point[]).slice().reverse())).reverse()));
  // Round the end of an island that C5's road runs along: left to C5's own line.
  const roundEnd = (l: Point[]) => {
    let turn = 0;
    for (let i = 2; i < l.length; i++) { const d = Math.atan2(l[i][1] - l[i - 1][1], l[i][0] - l[i - 1][0]) - Math.atan2(l[i - 1][1] - l[i - 2][1], l[i - 1][0] - l[i - 2][0]); turn += Math.atan2(Math.sin(d), Math.cos(d)); }
    return Math.abs(turn) > 1.4;
  };
  const near = new Inside(grow(laid.surface.flat, 1.5) as Point[][]);
  const rounds = laid.streets.edge.filter((e) => { const l = unpack(e) as Point[]; return long(e) < 14 && near.has(l[0]) !== near.has(l[l.length - 1]) && by.has(l[0]) && by.has(l[l.length - 1]) && roundEnd(l); });
  laid.streets.edge = laid.streets.edge.filter((e) => !rounds.includes(e));
  // Beside a median the line is yellow on C5: on along the same median, to its end or the next crossing, so it doesn't turn white right where the city's street begins.
  const alongMedian: number[][] = [];
  for (const r of works) if (r.oneway && MEDIAN.has(r.part!)) for (const end of [0, r.points.length - 1]) {
    if (Math.abs(r.z?.[end] ?? 0) > 0.3) continue;
    const [p, q] = end ? [r.points[end - 1], r.points[end]] : [r.points[0], r.points[1]];
    const m = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const tip = r.points[end];
    const spot: Point = [tip[0] - ((q[1] - p[1]) / m) * (r.w / 2 - 0.5), tip[1] + ((q[0] - p[0]) / m) * (r.w / 2 - 0.5)];
    const near1 = laid.streets.edge.map((e, i) => { const l = unpack(e) as Point[]; const [a, b] = [l[0], l[l.length - 1]].map((x) => Math.hypot(x[0] - spot[0], x[1] - spot[1])); return { i, l: a <= b ? l : [...l].reverse(), d: Math.min(a, b), back: a > b }; }).filter((e) => e.d < 9).sort((a, b) => a.d - b.d)[0];
    if (!near1) continue;
    const { l } = near1;
    while (l.length > 2 && Math.hypot(l[1][0] - l[0][0], l[1][1] - l[0][1]) < 0.6) l.shift();
    const way = (i: number) => Math.atan2(l[i + 1][1] - l[i][1], l[i + 1][0] - l[i][0]);
    const goes = Math.atan2((q[1] - p[1]) * (end ? 1 : -1), (q[0] - p[0]) * (end ? 1 : -1));
    const off = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    // (Over its first few meters: the very first bit may be a tiny one.)
    const some = l.find((x) => Math.hypot(x[0] - l[0][0], x[1] - l[0][1]) > 3);
    if (!some || off(Math.atan2(some[1] - l[0][1], some[0] - l[0][0]), goes) > 0.6) continue;
    // Up to where it turns round the median's end.
    let stop = l.length - 1;
    for (let i = 1, gone = 0; i < l.length - 1 && stop === l.length - 1; i++) {
      gone += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]);
      if (gone < 3) continue;
      let d = 0; for (let k = i; k < l.length - 1 && d < 4; k++) { if (off(way(k), way(i - 1)) > 0.8) { stop = i; break; } d += Math.hypot(l[k + 1][0] - l[k][0], l[k + 1][1] - l[k][1]); } }
    if (stop < 1) continue;
    alongMedian.push(pack(l.slice(0, stop + 1)));
    const rest = l.slice(stop);
    laid.streets.edge = laid.streets.edge.flatMap((e, i) => (i !== near1.i ? [e] : rest.length > 1 ? [pack(near1.back ? rest.reverse() : rest)] : []));
    console.log('  yellow on along the median:', tip.map(Math.round).join(','), Math.round(long(alongMedian[alongMedian.length - 1])), 'm');
  }
  laid.streets.around = [...rounds, ...alongMedian];
  console.log('  round an island, in C5\'s color:', rounds.map((e) => (unpack(e)[0] as Point).map(Math.round).join(',')).join(' '));
  // A curb that stops short of the next one along the same sidewalk there: on to it.
  const tar = new Inside(whole as Point[][]);
  const curbs = drawn.curb.map((l) => unpack(l) as Point[]);
  for (let i = 0; i < curbs.length; i++) for (let again = true; again;) {
    again = false;
    const a = curbs[i];
    const e = a[a.length - 1];
    if (a.length < 2 || !by.has(e)) break;
    const way = (p: Point, q: Point): Point => { const m = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [(q[0] - p[0]) / m, (q[1] - p[1]) / m]; };
    for (let j = 0; j < curbs.length && !again; j++) {
      const b = curbs[j];
      const d = Math.hypot(b[0][0] - e[0], b[0][1] - e[1]);
      if (j === i || b.length < 2 || d > 5 || d < 0.01) continue;
      const [u, g, v] = [way(a[a.length - 2], e), way(e, b[0]), way(b[0], b[1])];
      // (It runs with the road on its left.)
      const along = [0.3, 0.5, 0.7].every((f) => { const p: Point = [e[0] + g[0] * d * f, e[1] + g[1] * d * f]; return !tar.has([p[0] + g[1] * 0.5, p[1] - g[0] * 0.5]) && tar.has([p[0] - g[1] * 0.5, p[1] + g[0] * 0.5]); });
      if (d > 0.6 && !(along && u[0] * g[0] + u[1] * g[1] > 0.8 && v[0] * g[0] + v[1] * g[1] > 0.8)) continue;
      console.log('  curb joined at C5:', e.map(Math.round).join(','), d.toFixed(1));
      // In one bend, the way the asphalt's edge goes.
      if (d > 0.6) for (const f of [0.2, 0.4, 0.6, 0.8]) { const h = 1 - f; a.push([0, 1].map((k) => h ** 3 * e[k] + 3 * h * h * f * (e[k] + (u[k] * d) / 2.4) + 3 * h * f * f * (b[0][k] - (v[k] * d) / 2.4) + f ** 3 * b[0][k]) as Point); }
      a.push(...b);
      curbs.splice(j, 1);
      if (j < i) i--;
      again = true;
    }
  }
  drawn.curb = curbs.map(pack);
}
const doors = parks.doors.map((d) => d.p);
tick('parks');
map = {
  ...map,
  roads: smoothDecks([...paths, ...parks.ways, ...laid.roads], laid.streets.lines, console.log),
  junctions: [...paved.junctions, ...laid.junctions],
  crossings: sensible([...zebras.crossings, ...laid.crossings], [...paths, ...laid.roads]),
  streets: { ...laid.streets, ...drawn },
  buildings: tidied.buildings,
  areas: [...areasOffRoads(parks.areas, laid.surface), ...sites.map((q) => ({ id: q.site.id, kind: 'landuse' as const, landuse: 'construction', rings: [q.outline] }))],
  stats: { ...map.stats, roads: paths.length + laid.roads.length + parks.ways.length, buildings: tidied.buildings.length },
};
tick('areas');
writeFileSync('data/room-changes.json', `${JSON.stringify(room.changes, null, 1)}\n`);
let extras: ExtrasStats | undefined;
let signals: Point[] = [];
if (rawExtras) {
  const raw = rawExtras;
  signals = raw.signals;
  const placed = placeExtras(raw, map, margin);
  extras = placed.stats;
  map = { ...map, barriers: placed.barriers, trees: placed.trees, fixtures: placed.fixtures, stats: { ...map.stats, extras } };
}
const structures = placeStructures(map.roads, map.buildings);
map = { ...map, pillars: structures.pillars, stats: { ...map.stats, structures: structures.stats } };
const lots = placeLots(map, fc, sites);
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
// Piers along the middle of a road stand on a raised island.
const swept = clearRoads(map.roads, { barriers: map.barriers ?? [], fixtures: map.fixtures ?? [], pillars: map.pillars ?? [] });
map = { ...map, barriers: swept.barriers, fixtures: swept.fixtures };
// Lots made after the streets end at the sidewalk too.
map = { ...map, areas: areasOffRoads(map.areas, laid.surface) };
const parking = placeParkedCars(map);
map = {
  ...map,
  parked: [...parking.parked, ...lots.parked],
  stats: { ...map.stats, parking: { roads: parking.stats.roads, slots: parking.stats.slots, cars: parking.stats.cars } },
};
const lights = placeLights(map, signals);
map = { ...map, dressing: [...(map.dressing ?? []), ...lights.dressing], stats: { ...map.stats, lights: lights.stats } };
map = { ...map, dressing: [...(map.dressing ?? []), ...nearLights(map, laid.surface.all, union(map.buildings.filter((b) => !b.scenery && (b.minH ?? 0) < 2.5).map((b) => (area([b.rings[0]]) > 0 ? b.rings[0] : [...b.rings[0]].reverse()))))] };
// Nothing in front of the gates of the lots kept free, and no trees in them.
{
  const [front, inside] = [new Inside(grow(union(sites.flatMap((q) => q.drives)), 2.4)), new Inside(sites.map((q) => q.outline))];
  map = { ...map, trees: map.trees?.filter((t) => !inside.has(t.p) && !front.has(t.p)), dressing: map.dressing?.filter((d) => !front.has(d.p)), parked: map.parked?.filter((p) => !front.has(p.p)) };
}
const sidewalks = placeSidewalkDressing(map);
const atGates = new Inside(grow(union(sites.flatMap((q) => q.drives)), 2.4));
map = { ...map, dressing: [...(map.dressing ?? []), ...sidewalks.dressing.filter((d) => !atGates.has(d.p))], stats: { ...map.stats, sidewalks: sidewalks.stats } };
const signs = placeSigns(map);
map = { ...map, dressing: [...(map.dressing ?? []), ...signs.dressing], stats: { ...map.stats, signs: signs.stats } };
// Whatever step put it there, nothing stands on the asphalt.
const clear = clearStreets(map, laid.surface);
map = clear.map;
// A stop sign belongs to a line to stop at, or to a driveway coming out.
{
  const bars = laid.streets.bars.map(([i, at, lo, hi]) => { const l = laid.net.streets[i].line; return [l.point(at, lo), l.point(at, hi)] as const; });
  const drives = new Inside(grow(laid.surface.side, 2));
  map = { ...map, dressing: map.dressing?.filter((d) => d.k !== 'signstop' || drives.has(d.p) || bars.some(([a, b]) => distanceToSegment(d.p, a, b) < 8)) };
}
// Nor anywhere else without a reason.
const loose = sweepLoose(map, doors);
map = loose.map;
const stillLoose = listLoose(map, doors, stations, DECK_BUILDINGS);
if (levelled.terrain) map = settleFurniture({ ...map, terrain: levelled.terrain });
const above = deckLamps(map);
const noses = noseDressing(laid.marks.gores);
map = { ...map, dressing: [...clearOfBlocks(map.dressing ?? [], noses), ...above, ...noses] };
console.log(`  lamps on flyovers: ${above.length}`);
/** A path on a little at both ends, so it reaches the sidewalk at any angle. */
const onward = (l: Point[]): Point[] => { const on = (p: Point, q: Point): Point => { const d = Math.hypot(p[0] - q[0], p[1] - q[1]) || 1; return [p[0] + ((p[0] - q[0]) / d) * 2, p[1] + ((p[1] - q[1]) / d) * 2]; }; return l.length < 2 ? l : [on(l[0], l[1]), ...l, on(l[l.length - 1], l[l.length - 2])]; };
// All the land level with the sidewalks, with ramps up to them.
{
  // C5's cut as it is by now, a little wider than where the streets were laid.
  const cutOut = union(map.terrain?.outline?.length ? [area([map.terrain.outline]) > 0 ? [...map.terrain.outline] : [...map.terrain.outline].reverse()] : []);
  // The solid land is this: everything but the asphalt, the works at C5 and the parking buildings' floors.
  // Footpaths are one flat shape with the ways through the parks: no square ends over the curb.
  const noPath = union(union(laid.surface.all, laid.surface.walk), laid.surface.others);
  const inHouses = union(map.buildings.filter((b) => !b.scenery && (b.minH ?? 0) < 2.5).map((b) => (area([b.rings[0]]) > 0 ? b.rings[0] : [...b.rings[0]].reverse())));
  const width = new Map<number, Point[][]>();
  for (const r of map.roads) if (r.cls === 'path' && !r.scenery && !r.z && !r.part && !r.id.startsWith('park/')) width.set(r.w, [...(width.get(r.w) ?? []), r.points]);
  const paved = minus(both(union(parks.paved, [...width].flatMap(([w, l]) => stroke(l.map(onward), w))), region), union(noPath, inHouses)).filter((q) => Math.abs(area([q])) > 0.3);
  const land = levelLand(map.areas, region, union(union(noPath, garageFloors), cutOut), minus(paved, union(garageFloors, cutOut)));
  const ramps = placeRamps(union(laid.surface.all), map.crossings, doors);
  // Nothing stands or parks where people come up: no fence across, no tree in it, no car in front.
  const ups = union(ramps.map(([x, y, rot, half]) => { const [c, s] = [Math.cos(rot), Math.sin(rot)]; return [[-0.6, -half - 0.3], [RAMP.deep + 1, -half - 0.3], [RAMP.deep + 1, half + 0.3], [-0.6, half + 0.3]].map(([d, w]): Point => [x + c * d - s * w, y + s * d + c * w]); }));
  const [onUps, front] = [new Inside(ups), new Inside(union(ramps.map(([x, y, rot, half]) => { const [c, s] = [Math.cos(rot), Math.sin(rot)]; return [[-2.6, -half - 0.6], [0.6, -half - 0.6], [0.6, half + 0.6], [-2.6, half + 0.6]].map(([d, w]): Point => [x + c * d - s * w, y + s * d + c * w]); })))];
  const nose = (c: { p: Point; rot: number }) => [-2.2, 0, 2.2].map((u): Point => [c.p[0] + Math.cos(c.rot) * u, c.p[1] + Math.sin(c.rot) * u]);
  map = {
    ...map,
    barriers: map.barriers?.flatMap((b) => { if (b.scenery || b.kind === 'island') return [b]; const l = cutLines([b.points], ups).filter((e) => e.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - e[i - 1][0], p[1] - e[i - 1][1]) : 0), 0) > 1.5); return l.length === 1 && l[0].length === b.points.length ? [b] : l.map((points, i) => ({ ...b, id: i ? `${b.id}~u${i}` : b.id, points: points.map(([x, y]): Point => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]) })); }),
    trees: map.trees?.filter((t) => !onUps.has(t.p)),
    dressing: map.dressing?.filter((d) => !onUps.has(d.p) || d.k === 'signal' || d.k === 'signalpole' || d.k === 'streetlight'),
    parked: map.parked?.filter((c) => !nose(c).some((p) => front.has(p))),
  };
  const back = standBack(map.dressing ?? [], new Inside(union(laid.surface.all, laid.surface.others)), new Inside(inHouses));
  map = { ...map, dressing: back.dressing };
  console.log(`  moved in from the curb: ${back.moved} lamps and sheds; ${back.gone} sheds gone`);
  // No lamp in a footbridge's stairs, no shed with a foot on the asphalt of a street or driveway.
  const inStairs = (p: Point) => map.roads.some((r) => r.highway === 'steps' && r.z && !r.scenery && r.points.some((q, i) => i > 0 && Math.max(r.z![i - 1], r.z![i]) > 0.3 && distanceToSegment(p, r.points[i - 1], q) < r.w / 2 + 0.4));
  const wellIn = new Inside(grow(union(laid.surface.all, laid.surface.others), -0.4));
  const before = map.dressing?.length ?? 0;
  map = { ...map, dressing: map.dressing?.filter((d) => !(d.k === 'streetlight' && (d.y ?? 0) < 1 && inStairs(d.p)) && !(d.k === 'shed' && dressingCorners(d.k, d.p, d.rot).some((p) => wellIn.has(p)))) };
  console.log(`  in stairs or over a driveway: ${before - (map.dressing?.length ?? 0)} lamps and sheds gone`);
  // The curb stone has its own strip along the asphalt.
  // Along C5's asphalt there's no such strip, so no land reaches in over it, nor over ours where the two meet.
  const joint = minus(union(laid.surface.others, both(grow(laid.surface.others, 0.4), grow(union(laid.surface.all), 0.02))), cutOut);
  land.areas = cutLand(land.areas, joint);
  const parted = splitSlivers(minus(land.ground, union(cutOut, joint)), minus(both(laid.surface.walk, region), union(cutOut, grow(union(laid.surface.all, laid.surface.flat), 0.25))));
  // A pocket of ground a few meters wide, all round between streets, their sidewalks and C5's cut, is paved like them: no dark leftover patches.
  const outOfCut = cutRing.length ? grow(cutRing, 0.32) : [];
  const pockets = group2(outOfCut.length ? minus(parted.ground, outOfCut) : parted.ground).filter((q) => area(q) < 900 && area(q) > 4 && !grow(q, -3.2).length).flat();
  Object.assign(parted, { ground: minus(parted.ground, union(pockets, outOfCut)), walk: union(parted.walk, pockets) });
  // Crumbs of it beside C5's asphalt, where a curb ends at the joint: that asphalt runs on under them.
  const byWorks = grow(laid.surface.others, 0.6);
  parted.ground = minus(parted.ground, group2(parted.ground).filter((q) => area(q) < 2.5 && both(q, byWorks).length).flat());
  // Our asphalt reaches in over C5's a little (`drawn`): no crumbs of ground on it there.
  const overC5 = both(grow(minus(laid.surface.main, laid.surface.mend), 0.32), laid.surface.flat);
  parted.ground = minus(parted.ground, overC5);
  const cut = cutRamps(minus(parted.walk, overC5), ramps);
  // The islands and medians: grass, with their curb as an even border.
  // (C5's flyover, once it's up, isn't in the way: the ground goes on under it.)
  const partsAt = (ok: (z: number) => boolean, more: number) => union(works.map((r) => { const runs: Point[][] = []; let now: Point[] = []; r.points.forEach((p, i) => { if (ok(r.z?.[i] ?? 0)) now.push(p); else { if (now.length > 1) runs.push(now); now = []; } }); if (now.length > 1) runs.push(now); return stroke(runs, r.w + more); }).reduce((s, q) => union(s, q), [] as Point[][]));
  const lowRoads = union(union(laid.surface.all, partsAt((z) => z < 0.8, 0)), laid.surface.flat);
  const raisedOver = minus(partsAt((z) => z >= 0.7, 1.6), lowRoads);
  const allRoads = union(minus(union(laid.surface.others, laid.surface.steep), raisedOver), lowRoads);
  const planted = greens({
    land: union(union(cut.walk, parted.ground), minus(both(raisedOver, region), cutOut)), paths: minus(paved, union(garageFloors, cutOut)), asphalt: allRoads, built: inHouses, lawns: parks.lawns, region, ramps,
    walls: (map.barriers ?? []).filter((b) => ['lotwall', 'hoarding', 'sitegate'].includes(b.kind)).map((b) => ({ id: b.id, points: b.points })),
    mapped: union(land.areas.filter((a) => a.kind === 'landuse' && a.landuse === 'grass').flatMap((a) => a.rings.map((r, i) => ((area([r]) > 0) === (i === 0) ? r : [...r].reverse())))),
    sheds: (map.dressing ?? []).filter((d) => d.k === 'shed' || d.k === 'kiosk').map((d) => d.p),
    c5: grow(stroke(works.map((r) => r.points), 24), 3), cut: cutOut,
  });
  const grassy = planted.grass;
  cut.walk = minus(cut.walk, grassy);
  // Hairs of it that stick out over C5's asphalt, left where two cuts meet.
  cut.walk = minus(cut.walk, both(minus(cut.walk, grow(grow(cut.walk, -0.04), 0.06)), grow(union(laid.surface.others, laid.surface.steep), 0.5)));
  parted.ground = group2(minus(minus(parted.ground, grassy), union(laid.surface.all, laid.surface.flat))).filter((q) => area(q) > 0.1).flat();
  land.areas = cutLand(land.areas, grassy);
  if (planted.walls.length) map = { ...map, barriers: map.barriers?.filter((b) => !planted.walls.includes(b.id)) };
  const greenEdge = cutLines(grassy.map((q) => [...q, q[0]]), union(grow(allRoads, GREEN.border + 0.12), grow(cutOut, 9))).filter((l) => l.length > 1);
  // A hedge out there stops where the grass does.
  const paving = grow(planted.across, 0.45);
  map = { ...map, barriers: map.barriers?.flatMap((b) => { if (b.kind !== 'hedge' || b.scenery || !paving.length) return [b]; const l = cutLines([b.points], paving); return l.length === 1 && l[0].length === b.points.length && l[0].every((p, i) => p[0] === b.points[i][0] && p[1] === b.points[i][1]) ? [b] : l.filter((e) => e.length > 1).map((points, i) => ({ ...b, id: `${b.id}~${i}`, points })); }) };
  // No bins, pots or hydrants out there.
  const onIsland = new Inside(planted.islands);
  const cleared = (map.dressing ?? []).filter((d) => ['bin', 'planter', 'hydrant'].includes(d.k) && onIsland.has(d.p));
  map = { ...map, dressing: map.dressing?.filter((d) => !cleared.includes(d)) };
  console.log(`  planted: ${Math.round(area(grassy))} m2 of grass on ${group2(planted.islands).length} islands, ${cleared.length} bins, pots and hydrants gone there`);
  // The line round each of them, closed.
  {
    const s = map.streets!;
    const flat = (l: number[][] = []) => l.map((e) => unpack(e) as Point[]);
    const bars = s.bars.flatMap(([st, at, lo, hi]): Point[][] => { const p = unpack(s.lines[st].p) as Point[]; let d = 0; for (let i = 1; i < p.length; i++) { const e = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (d + e >= at || i === p.length - 1) { const t = (at - d) / (e || 1); const [ux, uy] = [(p[i][0] - p[i - 1][0]) / (e || 1), (p[i][1] - p[i - 1][1]) / (e || 1)]; const c: Point = [p[i - 1][0] + ux * e * t, p[i - 1][1] + uy * e * t]; return [[[c[0] - uy * lo, c[1] + ux * lo], [c[0] - uy * hi, c[1] + ux * hi]]]; } d += e; } return []; });
    // The solid lines painted along a street, beside a ramp for one.
    const sides = s.runs.filter((r) => !r[4]).map(([st, o, a, b]): Point[] => { const l = new Line(unpack(s.lines[st].p) as Point[]); const n = Math.max(1, Math.ceil((b - a) / 2)); return Array.from({ length: n + 1 }, (_, i) => l.point(a + ((b - a) * i) / n, o)); });
    const round = islandLines({ islands: planted.islands, asphalt: allRoads, main: laid.surface.main, cut: cutOut, works: partsAt((z) => Math.abs(z) < 0.6, 0), up: partsAt((z) => z > 0.3, 0.8), bars, roads: map.roads, crossings: map.crossings, edge: flat(s.edge), around: flat(s.around), paint: (s.paint ?? []).filter((g) => !g.n && !g.z).map((g) => unpack(g.p) as Point[]), sides });
    map = { ...map, streets: { ...s, edge: round.edge.map(pack), around: round.around.map(pack), rings: round.rings.map((r) => ({ p: pack(r.p), ...(r.yellow && { yellow: true }) })) } };
    console.log(`  lines round islands: ${Math.round(round.added)} m added on the city's streets, ${round.rings.length} along C5`);
  }
  const put = (r: Parameters<typeof pieces>[0]) => pieces(r, 64).map((q) => q.map(pack));
  map = { ...map, areas: land.areas, crossings: roundPiers(map.crossings, map.pillars ?? []), streets: { ...map.streets!, walk: put(cut.walk), ways: put(minus(paved, union(union(garageFloors, cutOut), planted.stray.length ? grow(planted.stray, 0.05) : []))), ground: put(parted.ground), green: put(grow(grassy, 0.03)), greenEdge: greenEdge.map(pack), ramps, slopes: cut.slopes.map((q) => q.map(pack)) } };
  tick(`land, ${ramps.length} ramps`);
  // What stands on the raised land stands that much higher.
  const raised = new Inside(minus(minus(region, grow(union(laid.surface.all, laid.surface.others), 0.1)), union(cutOut, garageFloors)));
  const slope = new Ramps(ramps);
  const rise = (p: Point) => (raised.has(p) ? Math.round(LAND.rise * (1 - slope.down(p)) * 1000) / 1000 : 0);
  map = {
    ...map,
    dressing: map.dressing?.map((d) => { const y = d.y ? 0 : rise(d.p); return y ? { ...d, y } : d; }),
    parked: map.parked?.map((c) => { const y = rise(c.p); return y ? { ...c, y: Math.round((STREET_Y.road + y) * 1000) / 1000 } : c; }),
  };
}
// Everything stands: what a car could still leave the streets onto is closed off.
if (map.streets && map.playable?.length) {
  const closed = closeOff(map);
  // Nothing of it may stand in anything: better no map than one that clips.
  const { bad } = clashes(map, closed.map);
  if (bad.length) throw new Error(`the closed-off ground clips in ${bad.length} places: ${bad.slice(0, 12).map((b) => `${b.what} at ${b.at.map((v) => v.toFixed(1)).join(', ')}`).join('; ')}`);
  map = closed.map;
  const { meters, bollards, gates, cuts } = closed.stats;
  console.log(`  closed off: ${(closed.stats.closed / 1e4).toFixed(0)} ha, ${Object.entries(meters).map(([k, v]) => `${k} ${v} m`).join(', ')}, ${bollards} bollards, ${gates} gates; ${cuts.length} shortcuts left (${cuts.map((c) => c.at.join(', ')).join('; ')})`);
  tick('open ground');
}
// The hills go in last: every other height is over them.
if (playablePath && existsSync('data/ground.json')) map = { ...map, hills: hillGrid(levelHills(readJson<GroundFile>('data/ground.json'), map)) };
if (map.stats.clip) {
  const sceneryLeft = map.buildings.filter((b) => b.scenery).length;
  map.stats.clip = { ...map.stats.clip, playableBuildings: map.buildings.length - sceneryLeft, sceneryBuildings: sceneryLeft };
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
console.log(`  streets: ${laidLog.join(', ')}`);
console.log(`  streets: ${laid.roads.length} pieces, ${laid.junctions.length} junctions, ${laid.crossings.length} crossings, ${laid.streets.runs.length} lines, ${laid.streets.bars.length} lines to wait at, ${laid.streets.arrows.length} arrows, ${laid.streets.boxes.length} yellow boxes`);
console.log(`  room for them: ${room.changes.filter((c) => c.left).length} buildings cut back, ${room.changes.filter((c) => !c.left).length} gone`);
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
console.log(`  streets kept clear: ${JSON.stringify(clear.stats.moved)} moved behind the curb, ${JSON.stringify(clear.stats.gone)} taken away, ${clear.stats.walls + swept.stats.cut} walls and rails cut open, ${swept.stats.islands} islands round piers`);
console.log(`  parks: ${parks.stats.kept} kept, ${parks.stats.gone} other greens gone (${parks.stats.roofs} of them on a roof), ${parks.stats.water} waters taken out, ${parks.doors.length} openings`);
console.log(`  ways through a park: ${parks.stats.through.length} in ${new Set(parks.stats.through.map((t) => t.id)).size} parks${parks.stats.through.map((t) => `\n    ${t.streets}, ${t.long} m, at ${t.at.map(Math.round).join(', ')}`).join('')}`);
console.log(`  loose pieces: ${tidied.stats.tiny} tiny buildings gone, ${tidied.stats.roofs.length} roofs on posts gone (${tidied.stats.roofs.join(', ')}), ${JSON.stringify(loose.stats)}`);
console.log(`  solid things left without a reason: ${stillLoose.length}${stillLoose.map((s) => `\n    ${s}`).join('')}`);
const skipped = Object.entries(stats.skipped).sort((a, b) => b[1] - a[1]);
if (skipped.length) console.log(`  skipped: ${skipped.map(([k, v]) => `${k} ${v}`).join(', ')}`);
