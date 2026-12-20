/**
 * The light under the parking decks (Kamote Mode, K4), baked once into a small map a
 * building: how bright each spot of each covered floor is, `DECK_LIGHT.perM` texels a
 * meter, the floors stacked in rows (floor 0 at the top). Pure: the scene turns it into a
 * texture that every surface under the decks (floors, ceilings, walls, columns, the props
 * there) is multiplied by, picked by its own place and height (scene/ParkingDecks.tsx).
 *
 * What lights a spot, added up:
 * - **A dim floor of light** everywhere (`ambient`).
 * - **The ceiling lamps** (the layout's `lamps`, on that floor): wide and soft, cool
 *   white, so the floor is evenly lit and only the backs of the stalls are a little dimmer.
 * - **Daylight** where it comes in: on the decks, over the parapets all round (fading in
 *   from the walls); on the ground floor, through the two entrances; under the top deck,
 *   down through the hole where the ramp comes up from below.
 *
 * And what shades it: a dark spot under each parked car, a softer one round each
 * column, and a little along the foot of the walls.
 */
import type { Point } from '../map/types';
import { DECK, deckUV, levelY, type ParkingDeck } from './parkingDecks';
/** Distance (m) from a point to the nearest of some segments (flat arrays of ax, ay, bx, by): squared distances, one root. */
function nearest(x: number, y: number, seg: Float64Array): number {
  let best = Infinity;
  for (let k = 0; k < seg.length; k += 4) {
    const ax = seg[k];
    const ay = seg[k + 1];
    const dx = seg[k + 2] - ax;
    const dy = seg[k + 3] - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    const ex = x - ax - dx * t;
    const ey = y - ay - dy * t;
    best = Math.min(best, ex * ex + ey * ey);
  }
  return Math.sqrt(best);
}

export const DECK_LIGHT = {
  /** Texels a meter. */
  perM: 2,
  /** The dim floor of light everywhere. */
  ambient: 0.4,
  /** A lamp's light: strongest under it, and how far (m) it reaches along the aisle and across it (about a third left at that distance). Wider than the lamps are apart, so they run together into one even light, a little less at the backs of the stalls. */
  lamp: { peak: 0.27, along: 5, across: 6 },
  /** Daylight: over the parapets (strength, and how far in it reaches, m), through an entrance, down the top deck's ramp hole. */
  day: { side: 0.55, sideReach: 4.5, door: 0.75, doorReach: 7, hole: 0.5, holeReach: 4 },
  /** Shade under a parked car (its share of the light taken, and the car's half size across and along, m), round a column, along the walls. */
  car: { dark: 0.6, half: [1.2, 2.5] as [number, number] },
  column: { dark: 0.3, reach: 1 },
  wall: { dark: 0.3, reach: 1.2 },
  /** The lamps' light is a cool white, daylight a little warmer. */
  lampTint: [0.95, 1, 1.06] as [number, number, number],
  dayTint: [1.05, 1, 0.94] as [number, number, number],
  /** The brightest a spot gets (the texture stores 0 to this), and the darkest. */
  most: 1.6,
  least: 0.12,
};

export interface DeckLightMap {
  /** Texels across (along the frame's `u`) and down a floor's row (along `v`), and how many floors (the covered ones). */
  width: number;
  rowHeight: number;
  floors: number;
  /**
   * RGBA, a byte each, 0 to 255 for 0 to `DECK_LIGHT.most`: the lamps' light in the colors, and the
   * daylight on its own in the alpha (it fades with the day, `DECK_LIGHT.dayTint` its color). Floor
   * `k`'s row starts at `k * rowHeight`.
   */
  data: Uint8Array;
}

/** Visits the texels of a floor's grid within three `reach`es of a point, with each one's squared distance and its offset along `u` and `v` (m). */
function splat(width: number, rows: number, f: ParkingDeck['frame'], at: Point, reach: number, each: (i: number, d2: number, du: number, dv: number) => void) {
  const per = DECK_LIGHT.perM;
  const [u, v] = deckUV(f, at);
  const [ci, cj] = [(u + f.hu) * per - 0.5, (v + f.hv) * per - 0.5];
  const r = Math.ceil(reach * 3 * per);
  for (let j = Math.max(0, Math.floor(cj - r)); j <= Math.min(rows - 1, Math.ceil(cj + r)); j++) {
    for (let i = Math.max(0, Math.floor(ci - r)); i <= Math.min(width - 1, Math.ceil(ci + r)); i++) {
      const du = (i - ci) / per;
      const dv = (j - cj) / per;
      each(j * width + i, du * du + dv * dv, du, dv);
    }
  }
}

/** A deck's light map's size: texels across and down a floor's row, and the covered floors. */
export function deckLightSize(deck: ParkingDeck): { width: number; rowHeight: number; floors: number } {
  return { width: Math.ceil(2 * deck.frame.hu * DECK_LIGHT.perM), rowHeight: Math.ceil(2 * deck.frame.hv * DECK_LIGHT.perM), floors: deck.top };
}

/**
 * The light map for a deck's covered floors (null with none: a deck has at least two
 * floors), into `out` if given (`deckLightSize`'s texels, four bytes each). About 50 ms
 * for the biggest building on a desktop.
 */
export function deckLightMap(deck: ParkingDeck, out?: Uint8Array): DeckLightMap | null {
  const L = DECK_LIGHT;
  const f = deck.frame;
  const { width, rowHeight: rows, floors } = deckLightSize(deck);
  if (floors < 1) return null;
  const data = out ?? new Uint8Array(width * rows * floors * 4);
  // Each texel's middle on the map, and how far it is from the walls and from the entrances' openings.
  const ringSeg = new Float64Array(deck.ring.flatMap((a, i) => [...a, ...deck.ring[(i + 1) % deck.ring.length]]));
  const doorSeg = deck.doors.map((door) => {
    const [hx, hy] = [door.d[0] * (DECK.door / 2), door.d[1] * (DECK.door / 2)];
    return new Float64Array([door.p[0] - hx, door.p[1] - hy, door.p[0] + hx, door.p[1] + hy]);
  });
  const wall = new Float32Array(width * rows);
  const doorLight = new Float32Array(width * rows);
  // A texel's place in the frame (u, v), and on the map.
  const uOf = (i: number) => (i + 0.5) / L.perM - f.hu;
  const vOf = (j: number) => (j + 0.5) / L.perM - f.hv;
  for (let j = 0; j < rows; j++) {
    const v = vOf(j);
    for (let i = 0; i < width; i++) {
      const u = uOf(i);
      const x = f.o[0] + u * f.U[0] + v * f.V[0];
      const y = f.o[1] + u * f.U[1] + v * f.V[1];
      wall[j * width + i] = nearest(x, y, ringSeg);
      for (const seg of doorSeg) doorLight[j * width + i] += L.day.door * Math.exp(-nearest(x, y, seg) / L.day.doorReach);
    }
  }
  const topHole = deck.ramps[deck.top - 1];
  for (let k = 0; k < floors; k++) {
    const lamp = new Float32Array(width * rows);
    const day = new Float32Array(width * rows);
    const shade = new Float32Array(width * rows).fill(1);
    for (const l of deck.lamps) {
      if (l.k !== k) continue;
      splat(width, rows, f, l.p, L.lamp.across, (i, _d2, du, dv) => (lamp[i] += L.lamp.peak * Math.exp(-(du * du) / (L.lamp.along * L.lamp.along) - (dv * dv) / (L.lamp.across * L.lamp.across))));
    }
    for (let i = 0; i < width * rows; i++) {
      let d = 0;
      // Over the parapets (the ground floor has walls all round).
      if (k > 0) d += L.day.side * Math.exp(-Math.max(0, wall[i] - 0.8) / L.day.sideReach);
      // Through the entrances.
      if (k === 0) d += doorLight[i];
      // Down the top deck's ramp hole, onto the floor under it.
      if (k === floors - 1 && topHole) {
        const u = uOf(i % width);
        const v = vOf(Math.floor(i / width));
        const du = Math.max(0, Math.abs(u) - DECK.rampRun);
        const dv = Math.max(0, topHole.v0 - v, v - topHole.v1);
        d += L.day.hole * Math.exp(-Math.sqrt(du * du + dv * dv) / L.day.holeReach);
      }
      day[i] = d;
      shade[i] *= 1 - L.wall.dark * Math.exp(-wall[i] / L.wall.reach);
    }
    for (const c of deck.columns) {
      if (c.k !== k) continue;
      splat(width, rows, f, c.p, L.column.reach, (i, d2) => (shade[i] *= 1 - L.column.dark * Math.exp(-d2 / (L.column.reach * L.column.reach))));
    }
    const y = levelY(k);
    const [hu, hv] = L.car.half;
    for (const car of deck.cars) {
      if (Math.abs(car.y - y) > 0.01) continue;
      // The cars lie across the aisles (along `v`): the shade is longer that way.
      const [cu, cv] = deckUV(f, car.p);
      const per = L.perM;
      const [ci, cj] = [(cu + f.hu) * per - 0.5, (cv + f.hv) * per - 0.5];
      for (let j = Math.max(0, Math.floor(cj - hv * 2 * per)); j <= Math.min(rows - 1, Math.ceil(cj + hv * 2 * per)); j++) {
        for (let i = Math.max(0, Math.floor(ci - hu * 2 * per)); i <= Math.min(width - 1, Math.ceil(ci + hu * 2 * per)); i++) {
          const du = (i - ci) / per / hu;
          const dv = (j - cj) / per / hv;
          shade[j * width + i] *= 1 - L.car.dark * Math.exp(-(du * du + dv * dv) * 1.6);
        }
      }
    }
    const base = k * width * rows * 4;
    for (let i = 0; i < width * rows; i++) {
      for (let c = 0; c < 3; c++) {
        const v = (L.ambient + lamp[i] * L.lampTint[c]) * shade[i];
        data[base + i * 4 + c] = Math.round((Math.min(L.most, v) / L.most) * 255);
      }
      data[base + i * 4 + 3] = Math.round((Math.min(L.most, day[i] * shade[i]) / L.most) * 255);
    }
  }
  return { width, rowHeight: rows, floors, data };
}

/** How bright a spot is (`DECK_LIGHT.least` to `most`, the green channel) with this much of the daylight, for tests and checks. */
export function lightAt(map: DeckLightMap, deck: ParkingDeck, p: Point, k: number, daylight = 1): number {
  const [u, v] = deckUV(deck.frame, p);
  const i = Math.min(map.width - 1, Math.max(0, Math.floor((u + deck.frame.hu) * DECK_LIGHT.perM)));
  const j = Math.min(map.rowHeight - 1, Math.max(0, Math.floor((v + deck.frame.hv) * DECK_LIGHT.perM)));
  const at = (k * map.width * map.rowHeight + j * map.width + i) * 4;
  const lit = ((map.data[at + 1] + map.data[at + 3] * DECK_LIGHT.dayTint[1] * daylight) / 255) * DECK_LIGHT.most;
  return Math.max(DECK_LIGHT.least, Math.min(DECK_LIGHT.most, lit));
}
