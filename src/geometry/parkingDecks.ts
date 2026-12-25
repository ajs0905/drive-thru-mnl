/**
 * Kamote Mode's parking decks (K4): five buildings from the map become multi-level car
 * parks the player can drive into and hide in. Pure: this works out where everything
 * goes, in map space (x east, y north, heights in meters above the ground); the
 * renderer (scene/ParkingDecks.tsx), the collision mesh (parkingMesh.ts), the cops'
 * roads (`deckRoads`) and the hiding rules (kamote/hideouts.ts) all read the same layout.
 *
 * - **Frame**: the tightest box round the building's outline (`deckFrame`), `u` along its
 *   long side, `v` across. Aisles run along `u`; stall rows and their aisle repeat every
 *   `DECK.period` m across.
 * - **Decks**: the ground floor plus a slab every `DECK.level` m. Scissor ramps in two
 *   strips side by side in the middle, up one way, then the other, so each clears the one
 *   below; each slab has a hole where the ramp below comes up. `DECK.runOut` m at both
 *   ends of the ramps stay clear (no stalls, columns or signs) for coming off and turning.
 * - **Walls**: joined at the corners (`wallFrame`, mitred); on the ground floor a plain
 *   wall but for the two entrances (`ParkingSite.doors`: a wall of the outline facing a
 *   street, and how far along it), on every deck a parapet with a steel rail.
 * - **Stalls** in rows, kept `DECK.wallClear` m off the walls and, on the ground floor,
 *   away from the entrances; a parked car in about a quarter of them (seeded, so the same
 *   every time), never in a bay.
 * - **Bays**: two hiding bays a building, on the top deck and the one below, each two
 *   stalls side by side nearest `DECK.bayFrom` m from where the ramp comes up (at least
 *   `DECK.bayMin` m off it).
 * - **Props** the car can knock over, one piece each (`props`): light posts along the walls
 *   of the open top deck, the SLOW and level signs on their posts by the ramps, and the
 *   boom gates' arms (standing up: the gates are open). Ceiling lights along the aisles
 *   under every slab, every `DECK.lampEvery` m (in step with the floor's tile, so its baked
 *   light pools sit under them); columns on a grid.
 */
import type { Building, MapData, Point, Ring, Road } from '../map/types';
import { distanceToRing, distanceToSegment, pointInRing } from './polygon';

/** A parking building: the map building, its name, how many decks, and its two entrances (a wall of the outline, and how far along it, 0..1). */
export interface ParkingSite {
  id: string;
  name: string;
  decks: number;
  doors: [edge: number, t: number][];
}

/**
 * The five buildings (checked against the map: the entrances face streets, front and back
 * or a front and a side, found from the map by casting out from each wall).
 */
export const PARKING_SITES: ParkingSite[] = [
  { id: 'way/35979062', name: 'Market! Market!', decks: 4, doors: [[22, 0.5], [5, 0.534]] },
  { id: 'way/37554027', name: 'One Parkade', decks: 4, doors: [[2, 0.5], [1, 0.5]] },
  { id: 'way/37554033', name: 'Two Parkade', decks: 3, doors: [[2, 0.5], [1, 0.5]] },
  { id: 'way/203893616', name: 'Three Parkade', decks: 4, doors: [[3, 0.5], [0, 0.5]] },
  { id: 'way/491893700', name: 'North building', decks: 3, doors: [[0, 0.5], [3, 0.5]] },
];

/** The map buildings the decks replace (the city and the collision mesh leave them out). */
export const DECK_BUILDINGS = new Set(PARKING_SITES.map((s) => s.id));

export const DECK = {
  /** Floor to floor (m), a slab's thickness, the parapet and the rail on it, the walls' thickness. */
  level: 4.4,
  slab: 0.35,
  parapet: 1.05,
  rail: 0.35,
  wall: 0.3,
  /** The ground floor's surface (m): the physics ground's top, about where the streets are drawn. */
  base: 0.2,
  /** Ramps: half their run along `u` (m), the clear run-out at both ends, and how far across (`|v|`) that stays clear. */
  rampRun: 15,
  runOut: 12,
  rampClear: 9,
  /** A cross aisle (m wide) right past each run-out, across every row, so every aisle joins the ramps (and the entrances). */
  crossAisle: 7.5,
  /** The two ramp strips across (`v`, m): up the first from the ground floor, then the other, and so on. */
  strips: [
    [-6.5, -0.5],
    [0.5, 6.5],
  ] as [number, number][],
  /** Stalls: width, depth, and their rows: an aisle every `period` m across, a row each side of it `rowOff` m out. */
  stall: 2.5,
  stallDepth: 5.5,
  period: 17,
  rowOff: 5.75,
  /** An entrance's width (m), and no stalls within `doorClear` m of one on the ground floor. */
  door: 9,
  doorClear: 16,
  /** Stalls stay this far (m) off the walls. */
  wallClear: 2.5,
  /** Columns: every `columnEvery` m along the lines between back-to-back rows, `column` m square. */
  columnEvery: 8,
  column: 0.6,
  /** Ceiling lights every `lampEvery` m along the aisles (half a step off the frame's middle, like the floor tile's); light posts on the top deck every `postEvery` m along the walls. */
  lampEvery: 5,
  postEvery: 20,
  /** Hiding bays: two stalls wide, nearest `bayFrom` m from where the ramp comes up, at least `bayMin` m off it. */
  bayStalls: 2,
  bayFrom: 18,
  bayMin: 9,
  /** Share of the stalls with a parked car. */
  carShare: 0.25,
  /** The boom gates' arms: standing up from beside their posts (the gates are open), this far up and this long (m). */
  gateArm: { from: 0.9, length: 2.6 },
};

/** The deck's box: `u` along `U` (its long side), `v` along `V`, round `o`; half sizes `hu` and `hv`. Map space. */
export interface DeckFrame {
  ang: number;
  U: Point;
  V: Point;
  o: Point;
  hu: number;
  hv: number;
}

/** A wall of the outline: from `a` to `b`, `len` long, along `d`, `n` pointing in, at `ang` (rad). */
export interface WallEdge {
  a: Point;
  b: Point;
  len: number;
  d: Point;
  n: Point;
  ang: number;
}

export interface DeckDoor {
  edge: number;
  t: number;
  /** The middle of the opening, on the wall's line; `n` points in, `d` along the wall. */
  p: Point;
  n: Point;
  d: Point;
}

export interface DeckRamp {
  /** From deck `k` up to `k + 1`, in strip `k % 2` (`v0` to `v1`), going `dir` along `u`: from `uA` (at `yA`) to `uB` (at `yB`). */
  k: number;
  v0: number;
  v1: number;
  mid: number;
  dir: 1 | -1;
  uA: number;
  uB: number;
  yA: number;
  yB: number;
}

export interface DeckStall {
  /** Deck, place in the frame (the stall's middle), map point, the floor's height, and which way its back is (`back`: +1 or -1 along `v`). */
  k: number;
  u: number;
  v: number;
  p: Point;
  y: number;
  back: 1 | -1;
  /** Its width along `u` (m), if not one stall's (a bay). */
  w?: number;
}

/** A hiding bay: stalls side by side (`stalls`), as one wide stall. */
export interface DeckBay extends DeckStall {
  w: number;
  stalls: DeckStall[];
}

/**
 * Something on a deck the car can knock over (one piece): a light post on the top deck
 * (`rot`: the way its arm reaches, into the deck), a sign on its post (`rot`: the way it
 * faces; `look`: 'slow', or the level, 'P1' to 'P4'), or a boom gate's arm (`rot`: toward
 * the middle of its lane). Where its foot stands, on which floor height (or, the arm, the
 * height it stands from).
 */
export type DeckPropKind = 'lamp' | 'sign' | 'gate';

export interface DeckProp {
  kind: DeckPropKind;
  look: string;
  p: Point;
  rot: number;
  y: number;
}

/** A parked car in a stall: middle, heading (rad), floor height, and a number 0..1 for its model and paint. */
export interface DeckCar {
  p: Point;
  rot: number;
  y: number;
  pick: number;
}

export interface ParkingDeck {
  site: ParkingSite;
  ring: Ring;
  frame: DeckFrame;
  /** The top deck's index (decks - 1). */
  top: number;
  walls: WallEdge[];
  doors: DeckDoor[];
  ramps: DeckRamp[];
  /** Stall lines (deck, `u`, `v`), the stalls, the columns (deck, map point) and the ceiling lights (deck, map point). */
  lines: { k: number; u: number; v: number }[];
  stalls: DeckStall[];
  columns: { k: number; p: Point }[];
  lamps: { k: number; p: Point }[];
  props: DeckProp[];
  bays: DeckBay[];
  cars: DeckCar[];
}

/** The floor's height on deck `k` (m). */
export function levelY(k: number): number {
  return DECK.base + k * DECK.level;
}

/** Which deck a height is on (the car's base, m), clamped to the building's. */
export function levelAt(deck: Pick<ParkingDeck, 'top'>, height: number): number {
  return Math.max(0, Math.min(deck.top, Math.floor((height - DECK.base + 1.2) / DECK.level)));
}

/** A point in the frame (u, v) on the map. */
export function deckAt(f: DeckFrame, u: number, v: number): Point {
  return [f.o[0] + u * f.U[0] + v * f.V[0], f.o[1] + u * f.U[1] + v * f.V[1]];
}

/** A map point in the frame (u, v). */
export function deckUV(f: DeckFrame, p: Point): [number, number] {
  const [dx, dy] = [p[0] - f.o[0], p[1] - f.o[1]];
  return [dx * f.U[0] + dy * f.U[1], dx * f.V[0] + dy * f.V[1]];
}

function bbox(ring: Ring, ang: number): [number, number, number, number] {
  const [c, s] = [Math.cos(ang), Math.sin(ang)];
  const b: [number, number, number, number] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [x, y] of ring) {
    const [u, v] = [x * c + y * s, -x * s + y * c];
    b[0] = Math.min(b[0], u);
    b[1] = Math.max(b[1], u);
    b[2] = Math.min(b[2], v);
    b[3] = Math.max(b[3], v);
  }
  return b;
}

/** The tightest box round the outline (one side along one of its walls), `u` along its long side. */
export function deckFrame(ring: Ring): DeckFrame {
  let best: { area: number; ang: number; b: [number, number, number, number] } | null = null;
  for (let i = 0; i < ring.length; i++) {
    const [p, q] = [ring[i], ring[(i + 1) % ring.length]];
    const ang = Math.atan2(q[1] - p[1], q[0] - p[0]);
    const b = bbox(ring, ang);
    const area = (b[1] - b[0]) * (b[3] - b[2]);
    if (!best || area < best.area) best = { area, ang, b };
  }
  let { ang, b } = best!;
  if (b[3] - b[2] > b[1] - b[0]) {
    ang += Math.PI / 2;
    b = bbox(ring, ang);
  }
  const [c, s] = [Math.cos(ang), Math.sin(ang)];
  const [cu, cv] = [(b[0] + b[1]) / 2, (b[2] + b[3]) / 2];
  return { ang, U: [c, s], V: [-s, c], o: [cu * c - cv * s, cu * s + cv * c], hu: (b[1] - b[0]) / 2, hv: (b[3] - b[2]) / 2 };
}

/**
 * The outline's walls, joined at the corners: `point(i, s, o)` is the point `s` m along
 * wall `i`, `o` m in from its outer face; at a wall's ends it's the mitred corner it shares
 * with the next wall, so the walls meet with no gap or overlap.
 */
export function wallFrame(ring: Ring): { edges: WallEdge[]; point: (i: number, s: number, o: number) => Point } {
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
    area += a[0] * b[1] - b[0] * a[1];
  }
  const sgn = area > 0 ? 1 : -1;
  const edges = ring.map((a, i): WallEdge => {
    const b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6;
    const d: Point = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    return { a, b, len, d, n: [-d[1] * sgn, d[0] * sgn], ang: Math.atan2(d[1], d[0]) };
  });
  const corner = (i: number, o: number): Point => {
    const [e0, e1] = [edges[(i - 1 + ring.length) % ring.length], edges[i]];
    const k = 1 + e0.n[0] * e1.n[0] + e0.n[1] * e1.n[1];
    const m = k < 0.1 ? e1.n : [(e0.n[0] + e1.n[0]) / k, (e0.n[1] + e1.n[1]) / k];
    return [ring[i][0] + m[0] * o, ring[i][1] + m[1] * o];
  };
  const point = (i: number, s: number, o: number): Point => {
    if (s <= 0.001) return corner(i, o);
    const e = edges[i];
    if (s >= e.len - 0.001) return corner((i + 1) % ring.length, o);
    return [e.a[0] + e.d[0] * s + e.n[0] * o, e.a[1] + e.d[1] * s + e.n[1] * o];
  };
  return { edges, point };
}

/** Seeded random numbers (mulberry32): the same layout every time. */
export function seeded(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The outline as the deck uses it: the outer ring, without a repeated closing point. */
function outline(b: Building): Ring {
  const r = b.rings[0];
  const [a, z] = [r[0], r[r.length - 1]];
  return a[0] === z[0] && a[1] === z[1] ? r.slice(0, -1) : r;
}

/** Inside the ramps or their run-outs (frame coordinates): kept clear. */
export function inRampZone(u: number, v: number): boolean {
  return Math.abs(u) < DECK.rampRun + DECK.runOut && Math.abs(v) < DECK.rampClear;
}

/** Does `u0` to `u1` (frame) reach into either cross aisle? */
export function inCrossAisle(u0: number, u1: number): boolean {
  const [a, b] = [DECK.rampRun + DECK.runOut, DECK.rampRun + DECK.runOut + DECK.crossAisle];
  return (u0 < b && u1 > a) || (u0 < -a && u1 > -b);
}

/** The deck for one site, given its building from the map. */
export function deckLayout(site: ParkingSite, building: Building): ParkingDeck {
  const ring = outline(building);
  const f = deckFrame(ring);
  const top = site.decks - 1;
  const rand = seeded(7);
  const { edges } = wallFrame(ring);

  const doors = site.doors.map(([edge, t]): DeckDoor => {
    const [A, B] = [ring[edge], ring[(edge + 1) % ring.length]];
    const p: Point = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t];
    const l = Math.hypot(B[0] - A[0], B[1] - A[1]);
    const d: Point = [(B[0] - A[0]) / l, (B[1] - A[1]) / l];
    let n: Point = [-d[1], d[0]];
    if (!pointInRing([p[0] + n[0], p[1] + n[1]], ring)) n = [-n[0], -n[1]];
    return { edge, t, p, n, d };
  });
  const nearDoor = (p: Point, m: number) => doors.some((d) => Math.hypot(p[0] - d.p[0], p[1] - d.p[1]) < m);
  // The way in from each entrance, as wide as the opening and a little more, until past the stalls it keeps clear.
  const inDoorLane = (p: Point) =>
    doors.some((d) => {
      const [x, y] = [p[0] - d.p[0], p[1] - d.p[1]];
      const ahead = x * d.n[0] + y * d.n[1];
      return ahead > -1 && ahead < DECK.doorClear + 4 && Math.abs(x * d.d[0] + y * d.d[1]) < DECK.door / 2 + 1.5;
    });

  const ramps: DeckRamp[] = [];
  for (let k = 0; k < top; k++) {
    const [v0, v1] = DECK.strips[k % 2];
    const dir = k % 2 === 0 ? 1 : -1;
    ramps.push({ k, v0, v1, mid: (v0 + v1) / 2, dir, uA: -DECK.rampRun * dir, uB: DECK.rampRun * dir, yA: levelY(k), yB: levelY(k + 1) });
  }

  const props: DeckProp[] = [];

  // Stall lines and stalls, row by row: clear of the walls (a lane runs all round) and, on the ground floor, the entrances.
  const lines: ParkingDeck['lines'] = [];
  const stalls: DeckStall[] = [];
  const half = DECK.stallDepth / 2;
  const rows = Math.ceil(f.hv / DECK.period) + 1;
  for (let k = 0; k <= top; k++) {
    const y = levelY(k);
    const clear = (p: Point) => pointInRing(p, ring) && distanceToRing(p, ring) >= DECK.wallClear && (k > 0 || !nearDoor(p, DECK.doorClear));
    for (let row = -rows; row <= rows; row++) {
      for (const off of [-DECK.rowOff, DECK.rowOff]) {
        const vc = row * DECK.period + off;
        if (Math.abs(vc) > f.hv) continue;
        for (let u = -Math.floor(f.hu / DECK.stall) * DECK.stall; u < f.hu; u += DECK.stall) {
          if (inRampZone(u, vc) || inCrossAisle(u, u) || !clear(deckAt(f, u, vc - half)) || !clear(deckAt(f, u, vc + half))) continue;
          lines.push({ k, u, v: vc });
          const cu = u + DECK.stall / 2;
          const nu = u + DECK.stall;
          if (inRampZone(nu, vc) || inCrossAisle(u, nu) || !clear(deckAt(f, nu, vc - half)) || !clear(deckAt(f, nu, vc + half))) continue;
          stalls.push({ k, u: cu, v: vc, p: deckAt(f, cu, vc), y, back: off > 0 ? 1 : -1 });
        }
      }
    }
  }

  // Columns on the lines between back-to-back rows (not on the open top deck), one per spot.
  const columns: ParkingDeck['columns'] = [];
  const lamps: ParkingDeck['lamps'] = [];
  for (let k = 0; k < top; k++) {
    const seen = new Set<string>();
    for (let u = -f.hu + 4; u < f.hu; u += DECK.columnEvery) {
      for (let row = -rows; row <= rows + 1; row++) {
        const vv = row * DECK.period - DECK.period / 2;
        const key = `${u.toFixed(2)},${vv}`;
        const p = deckAt(f, u, vv);
        if (seen.has(key) || Math.abs(vv) > f.hv || inRampZone(u, vv) || inCrossAisle(u - 1, u + 1) || (k === 0 && inDoorLane(p)) || !pointInRing(p, ring) || distanceToRing(p, ring) < 1.2) continue;
        seen.add(key);
        columns.push({ k, p });
      }
    }
    // Lights along the aisles, under the slab above.
    for (let row = -rows; row <= rows; row++) {
      const v = row * DECK.period;
      if (Math.abs(v) > f.hv) continue;
      const step = DECK.lampEvery;
      for (let u = Math.ceil((-f.hu + 2 - step / 2) / step) * step + step / 2; u < f.hu - 2; u += step) {
        const p = deckAt(f, u, v);
        // (The middle aisle's lamps run on over the ramps, along the strip between them: the deck above is solid there.)
        if (!pointInRing(p, ring) || distanceToRing(p, ring) < 2) continue;
        lamps.push({ k, p });
      }
    }
  }

  // Two bays, each two stalls side by side: nearest `bayFrom` m from where the ramp comes up, on the top deck and the one below.
  const bays: DeckBay[] = [];
  const at = new Map(stalls.map((s) => [`${s.k}:${s.u.toFixed(2)}:${s.v}`, s]));
  for (const k of [top, top - 1].filter((x) => x >= 1)) {
    const r = ramps[k - 1];
    const head = deckAt(f, r.uB, r.mid);
    const options = stalls.flatMap((s): DeckBay[] => {
      if (s.k !== k) return [];
      const row = Array.from({ length: DECK.bayStalls }, (_, i) => at.get(`${k}:${(s.u + i * DECK.stall).toFixed(2)}:${s.v}`));
      if (row.some((x) => !x)) return [];
      const u = s.u + ((DECK.bayStalls - 1) * DECK.stall) / 2;
      return [{ ...s, u, p: deckAt(f, u, s.v), w: DECK.bayStalls * DECK.stall, stalls: row as DeckStall[] }];
    });
    const d = (b: DeckBay) => Math.hypot(b.p[0] - head[0], b.p[1] - head[1]);
    const pick = options.filter((b) => d(b) >= DECK.bayMin).sort((a, b) => Math.abs(d(a) - DECK.bayFrom) - Math.abs(d(b) - DECK.bayFrom))[0];
    if (pick) bays.push(pick);
  }
  // No stall line through the middle of a bay.
  const inBay = (k: number, u: number, v: number) => bays.some((b) => b.k === k && b.v === v && Math.abs(u - b.u) < b.w / 2 - 0.01);
  const kept = lines.filter((l) => !inBay(l.k, l.u, l.v));

  // The props: light posts on the open top deck along the walls, the lamp reaching in over the lane;
  for (const e of edges) {
    for (let s = 10; s < e.len - 5; s += DECK.postEvery) {
      const p: Point = [e.a[0] + e.d[0] * s + e.n[0] * 0.8, e.a[1] + e.d[1] * s + e.n[1] * 0.8];
      const [pu, pv] = deckUV(f, p);
      if (inRampZone(pu, pv)) continue;
      props.push({ kind: 'lamp', look: 'lamp', p, rot: Math.atan2(e.n[1], e.n[0]), y: levelY(top) });
    }
  }
  // SLOW at each ramp's foot and the level's sign where it comes up, on posts beside the lane;
  for (const r of ramps) {
    const face = Math.atan2(-f.U[1] * r.dir, -f.U[0] * r.dir);
    const side = Math.sign(r.mid) * 7.8;
    props.push({ kind: 'sign', look: 'slow', p: deckAt(f, r.uA - r.dir, side), rot: face, y: r.yA });
    props.push({ kind: 'sign', look: `P${Math.min(3, r.k + 1) + 1}`, p: deckAt(f, r.uB + r.dir * 1.5, side), rot: face, y: r.yB });
  }
  // the boom gates' arms, standing up beside their posts just inside each entrance.
  for (const door of doors) {
    const e = edges[door.edge];
    for (const sgn of [-1, 1]) {
      const s = door.t * e.len + sgn * (DECK.door / 2 - 0.5);
      const post: Point = [e.a[0] + e.d[0] * s + e.n[0] * 2.5, e.a[1] + e.d[1] * s + e.n[1] * 2.5];
      const toward: Point = [-e.d[0] * sgn, -e.d[1] * sgn];
      props.push({ kind: 'gate', look: 'gate', p: [post[0] + toward[0] * 0.2, post[1] + toward[1] * 0.2], rot: Math.atan2(toward[1], toward[0]), y: levelY(0) + DECK.gateArm.from });
    }
  }

  // Parked cars, nose in (toward the stall's back), never in a bay.
  const cars: DeckCar[] = [];
  const back = Math.atan2(f.V[1], f.V[0]);
  const taken = new Set(bays.flatMap((b) => b.stalls));
  for (const s of stalls) {
    const r = rand();
    if (taken.has(s) || r >= DECK.carShare) continue;
    cars.push({ p: s.p, rot: s.back > 0 ? back : back + Math.PI, y: s.y, pick: rand() });
  }

  return { site, ring, frame: f, top, walls: edges, doors, ramps, lines: kept, stalls, columns, lamps, props, bays, cars };
}

/** The decks of every site whose building is in the map (and in the playable area). */
export function parkingDecks(map: { buildings: Building[] }): ParkingDeck[] {
  const byId = new Map(map.buildings.map((b) => [b.id, b]));
  return PARKING_SITES.flatMap((site) => {
    const b = byId.get(site.id);
    if (!b || b.scenery || !b.rings[0] || outline(b).length <= Math.max(...site.doors.map(([e]) => e))) return [];
    return [deckLayout(site, b)];
  });
}

const made = new WeakMap<object, ParkingDeck[]>();

/** The decks for a map, worked out once and shared (the city, the physics, the cops and the hiding rules all use the same). */
export function decksOf(map: { buildings: Building[] }): ParkingDeck[] {
  let decks = made.get(map);
  if (!decks) made.set(map, (decks = parkingDecks(map)));
  return decks;
}

/**
 * The map with the street furniture cleared from in front of the parking decks' entrances
 * (the way from each opening, as wide, to the street it faces), so driving in never knocks
 * a planter over (property damage, in Kamote Mode). The same map if there's nothing to clear.
 */
export function clearEntrances(map: MapData): MapData {
  if (!map.dressing?.length) return map;
  const lanes = parkingDecks(map).flatMap((d) =>
    d.doors.flatMap((door) => {
      const street = streetFacing(door, map.roads);
      if (!street) return [];
      const [hx, hy] = [door.d[0] * (DECK.door / 2), door.d[1] * (DECK.door / 2)];
      return [-1, -0.5, 0, 0.5, 1].map((k): [Point, Point] => [
        [door.p[0] + hx * k, door.p[1] + hy * k],
        [street.p[0] + hx * k, street.p[1] + hy * k],
      ]);
    }),
  );
  const dressing = map.dressing.filter((x) => !lanes.some(([a, b]) => distanceToSegment(x.p, a, b) < 1.5));
  return dressing.length === map.dressing.length ? map : { ...map, dressing };
}

/** The deck and floor a point is on (map point, height of the car's base above the ground), or null outside every deck. */
export function deckPlace(decks: ParkingDeck[], p: Point, height: number): { deck: number; k: number } | null {
  for (let i = 0; i < decks.length; i++) {
    const d = decks[i];
    if (pointInRing(p, d.ring)) return { deck: i, k: levelAt(d, height) };
  }
  return null;
}

/** Is a point (map, height of the car's base) under a deck: on a covered floor of a parking deck, not the open top one? */
export function underDeck(decks: ParkingDeck[], p: Point, height: number): boolean {
  const at = deckPlace(decks, p, height);
  return at !== null && at.k < decks[at.deck].top;
}

/** Is a point (map) in a stall (frame coordinates of the stall's middle), with a margin (m)? */
export function inStall(f: DeckFrame, s: Pick<DeckStall, 'u' | 'v' | 'w'>, p: Point, margin = 0): boolean {
  const [u, v] = deckUV(f, p);
  return Math.abs(u - s.u) <= (s.w ?? DECK.stall) / 2 + margin && Math.abs(v - s.v) <= DECK.stallDepth / 2 + margin;
}

// ---------- The cops' roads inside ----------

/**
 * Roads inside a deck for the cops' route planner (game/session.ts `copRoute`): from each
 * entrance to the street outside, from the entrances to the foot of the first ramp, up
 * every ramp, and on each deck round from where a ramp comes up to the foot of the next.
 * They're service roads (no idle cop waits on them) at the floors' heights, both ways.
 * Each entrance joins the street it faces at the street's ends (the graph's nodes are road
 * ends), along the street, so the routes need no change to the streets themselves.
 */
export function deckRoads(deck: ParkingDeck, roads: Road[]): Road[] {
  const f = deck.frame;
  const out: Road[] = [];
  const at = (u: number, v: number): Point => round(deckAt(f, u, v));
  const id = (s: string) => `deck/${deck.site.id}/${s}`;
  const road = (name: string, points: Point[], z: number[]): Road => ({ id: id(name), highway: 'service', cls: 'service', w: 5.5, points, z });

  // Ramps: from a little before the foot to a little past the head.
  const foot: Point[] = [];
  const head: Point[] = [];
  for (const r of deck.ramps) {
    const ground = r.yA - DECK.base;
    const up = r.yB - DECK.base;
    foot.push(at(r.uA - r.dir * 2, r.mid));
    head.push(at(r.uB + r.dir * 2, r.mid));
    out.push(road(`ramp${r.k}`, [foot[r.k], at(r.uA, r.mid), at(r.uB, r.mid), head[r.k]], [ground, ground, up, up]));
  }
  // On each deck above the ground: round from the ramp that came up to the next one up (on
  // the top deck, to where the next would start), through the run-out.
  for (let k = 1; k <= deck.ramps.length; k++) {
    const r0 = deck.ramps[k - 1];
    const d = r0.dir;
    const z = r0.yB - DECK.base;
    const s0 = Math.sign(r0.mid);
    const u0 = r0.uB + d * 2;
    const end = foot[k] ?? at(u0, -r0.mid);
    const loop = [head[k - 1], at(u0 + d * 4, r0.mid + s0 * 1.5), at(u0 + d * 8, s0 * 4.5), at(u0 + d * 9.5, 0), at(u0 + d * 8, -s0 * 4.5), at(u0 + d * 4, -r0.mid - s0 * 1.5), end];
    out.push(road(`turn${k}`, loop, loop.map(() => z)));
  }
  // The ground floor: each entrance to the first ramp's foot, round the stalls and columns.
  const first = deck.ramps[0];
  if (first) {
    const grid = floorGrid(deck);
    deck.doors.forEach((door, i) => {
      const inside: Point = [door.p[0] + door.n[0] * 3, door.p[1] + door.n[1] * 3];
      const path = grid.path(inside, foot[0]);
      if (!path) return;
      const outside: Point = round([door.p[0] - door.n[0] * 3, door.p[1] - door.n[1] * 3]);
      const pts = [outside, round(door.p), ...path.map(round)];
      pts[pts.length - 1] = foot[0];
      out.push(road(`door${i}`, pts, pts.map(() => 0)));
      // The street outside: the entrance's way out joins it, then runs along it to both its ends.
      const street = streetFacing(door, roads);
      if (!street) return;
      const r = roads[street.road];
      const along = [...r.points.slice(street.i + 1)];
      const back = [...r.points.slice(0, street.i + 1)].reverse();
      const zOf = (idx: number) => r.z?.[idx] ?? 0;
      if (zOf(r.points.length - 1) < 0.5) out.push(road(`door${i}-a`, [outside, round(street.p), ...along], [0, 0, ...along.map(() => 0)]));
      if (zOf(0) < 0.5) out.push(road(`door${i}-b`, [outside, round(street.p), ...back], [0, 0, ...back.map(() => 0)]));
    });
  }
  return out.map(dedupe);
}

/** Drops repeated points (a road needs distinct ones in a row). */
function dedupe(r: Road): Road {
  const points: Point[] = [];
  const z: number[] = [];
  r.points.forEach((p, i) => {
    const q = points[points.length - 1];
    if (q && Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.05) return;
    points.push(p);
    z.push(r.z?.[i] ?? 0);
  });
  return { ...r, points, z };
}

const round = (p: Point): Point => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100];

/** The street an entrance faces: the nearest street (or failing that, service drive) on the ground straight out from it, within 40 m: which road, after which point, and where. */
export function streetFacing(door: DeckDoor, roads: Road[]): { road: number; i: number; p: Point; d: number } | null {
  return facing(door, roads, (r) => (r.cls === 'major' || r.cls === 'minor') && r.w >= 6) ?? facing(door, roads, (r) => r.cls === 'service');
}

function facing(door: DeckDoor, roads: Road[], takes: (r: Road) => boolean): { road: number; i: number; p: Point; d: number } | null {
  const [ox, oy] = [door.p[0] - door.n[0] * 0.2, door.p[1] - door.n[1] * 0.2];
  const [nx, ny] = [-door.n[0], -door.n[1]];
  let best: { road: number; i: number; p: Point; d: number } | null = null;
  roads.forEach((r, ri) => {
    if (r.scenery || !takes(r)) return;
    for (let i = 0; i + 1 < r.points.length; i++) {
      const [a, b] = [r.points[i], r.points[i + 1]];
      const [ex, ey] = [b[0] - a[0], b[1] - a[1]];
      const den = nx * ey - ny * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((a[0] - ox) * ey - (a[1] - oy) * ex) / den;
      const s = ((a[0] - ox) * ny - (a[1] - oy) * nx) / den;
      const z = (r.z?.[i] ?? 0) * (1 - s) + (r.z?.[i + 1] ?? 0) * s;
      if (t <= 0 || t > 40 || s < 0 || s > 1 || z > 1 || (best && t >= best.d)) continue;
      best = { road: ri, i, p: [a[0] + ex * s, a[1] + ey * s], d: t };
    }
  });
  return best;
}

/**
 * The ground floor as a grid of 1 m cells, for a way from an entrance to the first ramp
 * that keeps off the walls, the stalls, the columns and the ramps: a breadth-first search,
 * then pulled straight wherever the cells in between are all open.
 */
function floorGrid(deck: ParkingDeck) {
  const f = deck.frame;
  const cell = 1;
  const [nu, nv] = [Math.ceil((2 * f.hu) / cell) + 1, Math.ceil((2 * f.hv) / cell) + 1];
  const open = new Uint8Array(nu * nv);
  const uOf = (i: number) => -f.hu + i * cell;
  const vOf = (j: number) => -f.hv + j * cell;
  const stalls = deck.stalls.filter((s) => s.k === 0);
  const columns = deck.columns.filter((c) => c.k === 0).map((c) => deckUV(f, c.p));
  const ramp = deck.ramps[0];
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const [u, v] = [uOf(i), vOf(j)];
      if (stalls.some((s) => Math.abs(u - s.u) < DECK.stall / 2 + 0.8 && Math.abs(v - s.v) < DECK.stallDepth / 2 + 0.8)) continue;
      if (columns.some(([cu, cv]) => Math.hypot(u - cu, v - cv) < 1.4)) continue;
      if (ramp && Math.abs(u) < DECK.rampRun + 0.5 && v > Math.min(ramp.v0, ramp.v1) - 1 && v < Math.max(ramp.v0, ramp.v1) + 1) continue;
      // The walls last: the slowest to check.
      const p = deckAt(f, u, v);
      if (!pointInRing(p, deck.ring) || distanceToRing(p, deck.ring) < 1.6) continue;
      open[i * nv + j] = 1;
    }
  }
  const nearest = (p: Point): number => {
    const [u, v] = deckUV(f, p);
    const [ci, cj] = [Math.round((u + f.hu) / cell), Math.round((v + f.hv) / cell)];
    let best = -1;
    let bd = Infinity;
    for (let i = Math.max(0, ci - 4); i <= Math.min(nu - 1, ci + 4); i++) {
      for (let j = Math.max(0, cj - 4); j <= Math.min(nv - 1, cj + 4); j++) {
        const d = Math.hypot(i - ci, j - cj);
        if (open[i * nv + j] && d < bd) [best, bd] = [i * nv + j, d];
      }
    }
    return best;
  };
  const clearLine = (a: number, b: number) => {
    const [ai, aj, bi, bj] = [Math.floor(a / nv), a % nv, Math.floor(b / nv), b % nv];
    const n = Math.ceil(Math.hypot(bi - ai, bj - aj) * 2);
    for (let s = 0; s <= n; s++) {
      const [i, j] = [Math.round(ai + ((bi - ai) * s) / Math.max(1, n)), Math.round(aj + ((bj - aj) * s) / Math.max(1, n))];
      if (!open[i * nv + j]) return false;
    }
    return true;
  };
  return {
    open,
    path(from: Point, to: Point): Point[] | null {
      const [a, b] = [nearest(from), nearest(to)];
      if (a < 0 || b < 0) return null;
      const prev = new Int32Array(nu * nv).fill(-1);
      prev[a] = a;
      const queue = [a];
      for (let q = 0; q < queue.length && prev[b] < 0; q++) {
        const c = queue[q];
        const [i, j] = [Math.floor(c / nv), c % nv];
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const [x, y] = [i + di, j + dj];
          if (x < 0 || y < 0 || x >= nu || y >= nv) continue;
          const n = x * nv + y;
          // Diagonal steps only where both cells beside them are open (no cutting a corner).
          if (!open[n] || prev[n] >= 0 || (di && dj && (!open[x * nv + j] || !open[i * nv + y]))) continue;
          prev[n] = c;
          queue.push(n);
        }
      }
      if (prev[b] < 0) return null;
      const cells = [b];
      while (cells[cells.length - 1] !== a) cells.push(prev[cells[cells.length - 1]]);
      cells.reverse();
      // Pulled straight: from each kept cell, on to the farthest one it can see.
      const kept = [cells[0]];
      let i = 0;
      while (i < cells.length - 1) {
        let j = cells.length - 1;
        while (j > i + 1 && !clearLine(cells[i], cells[j])) j--;
        kept.push(cells[j]);
        i = j;
      }
      return kept.map((c) => deckAt(f, uOf(Math.floor(c / nv)), vOf(c % nv)));
    },
  };
}
