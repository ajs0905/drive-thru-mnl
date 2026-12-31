/**
 * Lots kept free for a big building that's still to come: what the map has on them goes (houses, sheds, driveways,
 * footpaths, planting), the ground is one level pad, and a tall construction hoarding runs all round it right behind
 * the sidewalk. Where the real place has its entrances there's a short driveway over the curb up to a closed gate.
 *
 * A lot is given only roughly, along the middle of the streets round it: its real outline is what these streets and
 * their sidewalks leave of it (`siteLots`), so the fence follows them wherever they run.
 */
import { DECK_BUILDINGS } from '../src/geometry/parkingDecks';
import { pointInRing } from '../src/geometry/polygon';
import type { MapData, Point, Ring } from '../src/map/types';
import { area, both, close, CORNER, group2, grow, minus, union, type Rings } from './roads/surface';

export interface Site {
  id: string;
  /** Along the middle of the streets around it (m). */
  ring: Ring;
  /** Its entrances: about where each lies on the outline, and how wide it is (m). */
  gates: { p: Point; w: number }[];
  /** Buildings on it that stay, by id; the fence goes round them. */
  keep: string[];
}

export const SITES: Site[] = [
  {
    // Between McKinley Parkway, 26th Street, C5's upper road and the hotel by Minipark Road.
    id: 'site/aura',
    ring: [[515, -469], [503, -505], [484, -549], [474, -566], [453, -593], [420, -628], [384, -658], [357, -676], [323, -693], [296, -705], [280, -710], [352, -838], [396, -858], [405, -831], [423, -795], [444, -763], [481, -722], [529, -681], [578, -646], [630, -609], [646, -597], [655, -586], [657, -578], [656, -570], [649, -551], [635, -528], [625, -518], [596, -497]],
    // The drop-off by McKinley Parkway, in and out, the tower's driveway, and the front on 26th Street.
    gates: [{ p: [478, -580], w: 7 }, { p: [372, -682], w: 7 }, { p: [303, -716], w: 7 }, { p: [590, -512], w: 8 }],
    keep: ['way/945677491'],
  },
  {
    // Between McKinley Parkway, 32nd Street, the car park's drive, C5's lane and 26th Street.
    id: 'site/market',
    ring: [[519, -457], [534, -415], [543, -385], [563, -324], [584, -266], [601, -245], [616, -224], [623, -202], [621, -180], [619, -164], [634, -111], [653, -51], [672, 9], [682, 36], [694, 61], [714, 91], [740, 115], [751, 121], [773, 116], [803, 106], [858, 89], [904, 74], [911, 67], [912, 56], [904, 50], [893, 17], [883, -11], [857, -98], [858, -109], [872, -120], [891, -127], [880, -137], [856, -162], [835, -189], [817, -226], [804, -260], [796, -297], [791, -324], [785, -361], [778, -406], [764, -457], [748, -486], [727, -510], [703, -529], [685, -539], [670, -537], [652, -521], [634, -504], [607, -485], [567, -467]],
    // The drop-off and the car park by McKinley Parkway, the car park and the bus terminal by 26th Street, the terminal's and the back entrance by C5's lane, and the way in from 32nd Street.
    gates: [{ p: [692, 32], w: 8 }, { p: [574, -326], w: 8 }, { p: [612, -478], w: 10 }, { p: [655, -506], w: 7 }, { p: [788, -300], w: 8 }, { p: [872, -128], w: 7 }, { p: [787, 100], w: 8 }],
    keep: [],
  },
];
/** Room between the fence and the sidewalk, the asphalt or a building beside it, its corners' radius, and how far the ground goes on past it (m). */
const ROOM = { street: 0.35, building: 1.2, corner: 3 };
export const SITE_HEIGHT = 3.4;

const inSite = (p: Point) => SITES.find((s) => pointInRing(p, s.ring));
const most = (points: Point[]) => { const s = points.map(inSite); return s.filter(Boolean).length > points.length / 2; };

/** The map without what stands and runs on these lots. */
export function clearSites(map: MapData): MapData {
  const stays = new Set([...SITES.flatMap((s) => s.keep), ...DECK_BUILDINGS]);
  return {
    ...map,
    buildings: map.buildings.filter((b) => stays.has(b.id) || !b.rings[0].some(inSite)),
    // Driveways, bays and footpaths; the streets round them stay.
    roads: map.roads.flatMap((r) => {
      if (r.cls !== 'path' && r.cls !== 'service') return [r];
      if (!r.points.some(inSite) || SITES.some((s) => r.points.every((p) => s.ring.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 9)))) return [r];
      if (r.cls === 'service') return most(r.points) || BAYS.has(r.id) ? [] : [r];
      // A path along the street outside goes on up to the lot.
      const runs: Point[][] = [[]];
      for (const p of r.points) if (inSite(p)) runs.push([]); else runs[runs.length - 1].push(p);
      return runs.filter((l) => l.length > 1).map((points, i) => ({ ...r, id: i ? `${r.id}~s${i}` : r.id, points }));
    }),
    areas: map.areas.filter((a) => !most(a.rings[0])),
  };
}
/** Bays along C5's lane that only served the lot. */
const BAYS = new Set(['way/323731987']);

export interface SiteLot { site: Site; /** The fence's line, the lot on its left. */ outline: Ring; gates: { /** On the outline, its middle. */ p: Point; /** Out to the street, 1 m long. */ n: Point; w: number; /** How far along the outline. */ s: number }[]; /** The driveways over the sidewalk. */ drives: Rings }

/** A ring without points closer than 0.4 m to the one before, and without those that don't bend it by 5 cm. */
function tidy(ring: readonly (readonly [number, number] | number[])[]): Point[] {
  const few: Point[] = [];
  for (const p of ring) { const q = few[few.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.4) few.push([p[0], p[1]]); }
  for (let again = true; again && few.length > 8;) {
    again = false;
    for (let i = 0; i < few.length; i++) {
      const [a, p, b] = [few[(i + few.length - 1) % few.length], few[i], few[(i + 1) % few.length]];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l > 9 || l < 0.01) continue;
      if (Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / l < 0.05) { few.splice(i, 1); i++; again = true; }
    }
  }
  return few;
}

/** The lots' own outlines, once the streets are laid. `asphalt`: every road's, C5's too; `walk`: the sidewalks; `off`: anywhere else the ground isn't the lot's. */
export function siteLots(asphalt: Rings, walk: Rings, off: Rings, buildings: MapData['buildings']): SiteLot[] {
  const ccw = (r: Ring): Ring => (area([r]) > 0 ? r : [...r].reverse());
  const kept = new Set(SITES.flatMap((s) => s.keep));
  const solid = union(buildings.filter((b) => (kept.has(b.id) || DECK_BUILDINGS.has(b.id))).map((b) => ccw(b.rings[0])));
  const out = union(union(grow(union(asphalt, walk), ROOM.street), grow(off, ROOM.street)), grow(solid, ROOM.building));
  return SITES.map((site) => {
    // Its one big piece, every corner round, without arms too thin for a lot.
    const free = grow(grow(minus([ccw(site.ring)], out), -ROOM.corner), ROOM.corner);
    const biggest = group2(both(free, [ccw(site.ring)])).sort((a, b) => area(b) - area(a))[0];
    if (!biggest) throw new Error(`no room left for ${site.id}`);
    // Without the crumbs of a centimeter that cutting leaves: each would be a post and a fold in the fence.
    const outline = tidy(biggest[0]).map(([x, y]): Point => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
    const at = [0];
    outline.forEach((p, i) => { const q = outline[(i + 1) % outline.length]; at.push(at[i] + Math.hypot(q[0] - p[0], q[1] - p[1])); });
    const drives: Rings = [];
    const gates = site.gates.map(({ p, w }) => {
      let best = { d: Infinity, s: 0, q: outline[0], n: [1, 0] as Point };
      outline.forEach((a, i) => {
        const b = outline[(i + 1) % outline.length];
        const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
        const l = Math.hypot(dx, dy) || 1;
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (l * l)));
        const q: Point = [a[0] + dx * t, a[1] + dy * t];
        const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (d < best.d) best = { d, s: at[i] + l * t, q, n: [dy / l, -dx / l] };
      });
      const { q, n, s } = best;
      const spot = (along: number, out1: number): Point => [q[0] + n[0] * out1 - n[1] * along, q[1] + n[1] * out1 + n[0] * along];
      const hit = (o: number) => [-1, 0, 1].every((e) => { const c = spot((e * w) / 2, o); return asphalt.some((r) => pointInRing(c, r)) && asphalt.filter((r) => pointInRing(c, r)).length % 2 === 1; });
      let far = 0.5;
      while (far < 16 && !hit(far)) far += 0.25;
      if (far >= 16) throw new Error(`the gate of ${site.id} at ${p.join(', ')} has no street in front of it`);
      const box = [spot(-w / 2, -0.05), spot(w / 2, -0.05), spot(w / 2, far + 1.2), spot(-w / 2, far + 1.2)];
      const drive = [area([box]) > 0 ? box : box.reverse()];
      // Round where it comes out on the street, like any driveway.
      const here = union(both(asphalt, grow(drive, 14)), drive);
      const mouth = both(minus(close(here, CORNER.drive), here), grow(drive, CORNER.drive + 0.5)).filter((r) => area([r]) > 0.05 && area([r]) < 9);
      drives.push(...union(drive, mouth));
      return { p: q, n, w, s };
    });
    return { site, outline, gates, drives: union(drives) };
  });
}
