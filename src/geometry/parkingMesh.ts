/**
 * The parking decks' meshes and collision (K4), from their layout (parkingDecks.ts). Pure:
 * flat-shaded triangles in three.js space (x east, y up, z south) as typed arrays, one
 * list per material, for scene/ParkingDecks.tsx to wrap; plus the solid parts as triangle
 * lists for the physics (geometry/collision.ts), built from the same pieces, so the car
 * hits exactly what's drawn.
 *
 * Real geometry: the decks (a slab a floor, with the ramp's hole), the scissor ramps with
 * a concrete skirt down each side (so nothing drives in under them), the walls joined at
 * the corners (ground floor walls with the entrances open, a parapet and a steel rail on
 * every deck), railings round the ramp holes, columns, stall lines, wheel stops, ceiling
 * lights, the boom gates' posts and the EXIT sign (the SLOW and level signs, the gates' arms
 * and the top decks' light posts are props the car can knock over: scene/deckProps.ts).
 * Painted in the atlas (`DECK_ATLAS`, drawn by scene/parkingTextures.ts): the edge pillars
 * on the facade, the ramp's surface and arrow, the column faces with their level's
 * colours, the signs, the bay marks. Under the decks everything takes the inside materials
 * (see `DeckMaterial`).
 *
 * Solid, by what the physics does with it: `walls` (the camera keeps in front of them,
 * the cops' feelers feel them, they block a cop's view): the outer walls and parapets, and
 * an unseen screen above each covered deck's parapet. `structures` (drivable or overhead):
 * the decks, the ramps and their skirts, the railings, the wheel stops. `posts` (thin, the
 * cops feel them, the camera ignores them): the columns and the gate posts.
 */
import earcut from 'earcut';
import type { Point, Ring } from '../map/types';
import { DECK, deckAt, deckUV, levelY, wallFrame, type ParkingDeck } from './parkingDecks';
import { distanceToRing, pointInRing } from './polygon';

/**
 * The materials. Those with an `In` twin come in two: out in the daylight (lit by the sun,
 * in its shadows), and under the decks (`...In`: lit by the parking's own lights, baked in,
 * so the sun never shows through and no shadow flickers there). The ceiling is always
 * inside; the lamps, the bay marks and their glow light themselves.
 */
export type DeckMaterial =
  | 'concrete'
  | 'floor'
  | 'atlas'
  | 'metal'
  | 'line'
  | 'concreteIn'
  | 'floorIn'
  | 'atlasIn'
  | 'metalIn'
  | 'lineIn'
  | 'ceiling'
  | 'lamp'
  | 'bayOn'
  | 'bayOff'
  | 'glow';

/** Which materials have a texture (and so a `uv` per vertex). */
export const DECK_TEXTURED: Record<DeckMaterial, boolean> = {
  concrete: false,
  floor: true,
  atlas: true,
  metal: false,
  line: false,
  concreteIn: false,
  floorIn: true,
  atlasIn: true,
  metalIn: false,
  lineIn: false,
  ceiling: true,
  lamp: false,
  bayOn: true,
  bayOff: true,
  glow: false,
};

/** The materials that have an inside twin, and its name. */
const INSIDE: Partial<Record<DeckMaterial, DeckMaterial>> = { concrete: 'concreteIn', floor: 'floorIn', atlas: 'atlasIn', metal: 'metalIn', line: 'lineIn' };

export interface DeckLayer {
  position: Float32Array;
  normal: Float32Array;
  uv?: Float32Array;
}

export interface TriList {
  /** xyz per vertex, three.js space; three indices a triangle. */
  vertices: number[];
  indices: number[];
}

export interface DeckMesh {
  layers: Partial<Record<DeckMaterial, DeckLayer>>;
  walls: TriList;
  structures: TriList;
  posts: TriList;
  /** Drawn triangles, all materials. */
  triangles: number;
}

/** A rectangle of the atlas: u0, v0, u1, v1 (texture space, v up). */
export type AtlasRect = [number, number, number, number];

const ATLAS_SIZE = 1024;
const cell = (x: number, y: number, w: number, h: number): AtlasRect => [x / ATLAS_SIZE, 1 - (y + h) / ATLAS_SIZE, (x + w) / ATLAS_SIZE, 1 - y / ATLAS_SIZE];

/**
 * The atlas, 1024 square, in rows of 128 px: row 0 the facade's edge pillar (it repeats
 * sideways, one every 5 m), row 2 the ramp's surface (repeats every 4 m), row 4 the
 * level signs, EXIT and SLOW, row 5 the ramp arrow, rows 6 and 7 the column faces by
 * level, ENTRANCE, the boom arm and the wheel stops, and the bay marks (lit and unlit,
 * square: a bay is two stalls wide).
 */
export const DECK_ATLAS = {
  size: ATLAS_SIZE,
  P: [0, 1, 2, 3].map((i) => cell(i * 128 + 2, 514, 124, 124)),
  col: [0, 1, 2, 3].map((i) => cell(i * 64 + 1, 769, 62, 254)),
  entrance: cell(258, 770, 380, 124),
  boom: cell(257, 901, 382, 26),
  stop: cell(257, 935, 382, 26),
  exit: cell(514, 514, 252, 124),
  slow: cell(770, 514, 252, 124),
  arrow: cell(52, 644, 152, 124),
  bayOn: cell(642, 770, 188, 188),
  bayOff: cell(834, 770, 188, 188),
  wallTop: [0, 1 - 127.5 / ATLAS_SIZE, 1, 1 - 0.5 / ATLAS_SIZE] as AtlasRect,
  ramp: [0, 1 - 383.5 / ATLAS_SIZE, 1, 1 - 256.5 / ATLAS_SIZE] as AtlasRect,
};

/** The floor and ceiling tiles: two stalls (5 m) by one period (stall rows and their aisle). */
export const DECK_TILE = { u: 5, v: DECK.period };

type V3 = [number, number, number];
type UV = [number, number];
type BoxFace = 'side' | 'ends' | 'top' | 'bottom';

const W = (p: Point, h: number): V3 => [p[0], h, -p[1]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => scale(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));
const UP: V3 = [0, 1, 0];
/** A map direction as a three.js vector. */
const dir3 = (d: Point): V3 => [d[0], 0, -d[1]];

class Layer {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] | null;
  /** Where faces under the decks go instead (see `DeckMaterial`), and what counts as under them. */
  twin: Layer | null = null;
  inside: ((c: V3) => boolean) | null = null;
  constructor(textured: boolean) {
    this.uv = textured ? [] : null;
  }
  get triangles() {
    return this.pos.length / 9;
  }
  /** A convex polygon (fan), turned to face `want` if given; to the inside twin if it's under the decks. */
  face(pts: V3[], uvs?: UV[], want?: V3) {
    if (this.twin && this.inside?.(scale(pts.reduce((a, b) => add(a, b), [0, 0, 0] as V3), 1 / pts.length))) {
      this.twin.face(pts, uvs, want);
      return;
    }
    let n = unit(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])));
    if (want && dot(n, want) < 0) {
      pts = [pts[0], ...pts.slice(1).reverse()];
      if (uvs) uvs = [uvs[0], ...uvs.slice(1).reverse()];
      n = scale(n, -1);
    }
    for (let i = 1; i + 1 < pts.length; i++) {
      for (const k of [0, i, i + 1]) {
        this.pos.push(...pts[k]);
        this.nrm.push(...n);
        if (this.uv) this.uv.push(...(uvs?.[k] ?? [0, 0]));
      }
    }
  }
  build(): DeckLayer {
    return { position: new Float32Array(this.pos), normal: new Float32Array(this.nrm), ...(this.uv ? { uv: new Float32Array(this.uv) } : {}) };
  }
}

class Solid {
  vertices: number[] = [];
  indices: number[] = [];
  /** A convex polygon (fan). Rapier's triangle meshes collide from either side, so winding doesn't matter. */
  face(pts: V3[]) {
    const n = this.vertices.length / 3;
    for (const p of pts) this.vertices.push(...p);
    for (let i = 1; i + 1 < pts.length; i++) this.indices.push(n, n + i, n + i + 1);
  }
}

/** The four corners of a rect cell, in face order: bottom left, bottom right, top right, top left. */
const cellUVs = (c: AtlasRect): UV[] => [
  [c[0], c[1]],
  [c[2], c[1]],
  [c[2], c[3]],
  [c[0], c[3]],
];

/**
 * A box from its middle and three half-axes (`ax` its length, `ay` up, `az` across).
 * With `cell`, each face shows the whole cell (its bottom at the box's bottom on the
 * sides). `skip` leaves faces out: 'top', 'bottom', 'ends' (the faces across `ax`).
 */
function obox(layer: Layer | null, solid: Solid | null, c: V3, ax: V3, ay: V3, az: V3, cellRect?: AtlasRect, skip: BoxFace[] = []) {
  const corner = (sx: number, sy: number, sz: number): V3 => add(add(add(c, scale(ax, sx)), scale(ay, sy)), scale(az, sz));
  const uvs = cellRect ? cellUVs(cellRect) : undefined;
  const faces: [V3[], V3, BoxFace][] = [
    [[corner(-1, -1, 1), corner(1, -1, 1), corner(1, 1, 1), corner(-1, 1, 1)], az, 'side'],
    [[corner(1, -1, -1), corner(-1, -1, -1), corner(-1, 1, -1), corner(1, 1, -1)], scale(az, -1), 'side'],
    [[corner(1, -1, 1), corner(1, -1, -1), corner(1, 1, -1), corner(1, 1, 1)], ax, 'ends'],
    [[corner(-1, -1, -1), corner(-1, -1, 1), corner(-1, 1, 1), corner(-1, 1, -1)], scale(ax, -1), 'ends'],
    [[corner(-1, 1, 1), corner(1, 1, 1), corner(1, 1, -1), corner(-1, 1, -1)], ay, 'top'],
    [[corner(-1, -1, -1), corner(1, -1, -1), corner(1, -1, 1), corner(-1, -1, 1)], scale(ay, -1), 'bottom'],
  ];
  for (const [pts, want, kind] of faces) {
    if (skip.includes(kind)) continue;
    layer?.face(pts, uvs, want);
    solid?.face(pts);
  }
}

/** A box standing on the floor: middle (map), from `y0` to `y1`, `len` along map angle `ang`, `wid` across. */
function box(layer: Layer | null, solid: Solid | null, p: Point, y0: number, y1: number, len: number, wid: number, ang: number, cellRect?: AtlasRect, skip: BoxFace[] = []) {
  const d = dir3([Math.cos(ang), Math.sin(ang)]);
  const across = cross(d, UP);
  obox(layer, solid, W(p, (y0 + y1) / 2), scale(d, len / 2), [0, (y1 - y0) / 2, 0], scale(across, wid / 2), cellRect, skip);
}

/**
 * A flat sign: an atlas cell on a `w` by `h` m plane, its middle at map point `p` and
 * height `y`, facing map direction `face`; with a plain back (`back`) just behind it, so
 * from behind it doesn't read backwards (the atlas is drawn both sides).
 */
function signAt(layer: Layer, c: AtlasRect, p: Point, y: number, face: Point, w: number, h: number, back?: Layer) {
  const n = dir3(face);
  const right: V3 = [n[2], 0, -n[0]];
  const m = W(p, y);
  const [r, u] = [scale(right, w / 2), scale(UP, h / 2)];
  layer.face([sub(sub(m, r), u), sub(add(m, r), u), add(add(m, r), u), add(sub(m, r), u)], cellUVs(c), n);
  if (!back) return;
  const b = sub(m, scale(n, 0.03));
  back.face([sub(sub(b, r), u), sub(add(b, r), u), add(add(b, r), u), add(sub(b, r), u)], undefined, scale(n, -1));
}

/** Flat on a floor: the four map corners at height `y`, facing up. */
function flat(layer: Layer, pts: Point[], y: number, uvs?: UV[]) {
  layer.face(
    pts.map((p) => W(p, y)),
    uvs,
    UP,
  );
}

/** A slab: the outline less a hole, its top at `y`, `t` thick; top (with the floor tile) and its edges. */
function slab(top: Layer, side: Layer, solid: Solid | null, deck: ParkingDeck, hole: Ring | null, y: number, t: number, ceiling: Layer | null) {
  const f = deck.frame;
  const rings = hole ? [deck.ring, hole] : [deck.ring];
  const flatPts = rings.flat();
  const idx = earcut(flatPts.flat(), hole ? [deck.ring.length] : undefined, 2);
  const tile = (p: Point): UV => {
    const [u, v] = deckUV(f, p);
    return [u / DECK_TILE.u, v / DECK_TILE.v + 0.5];
  };
  for (let k = 0; k < idx.length; k += 3) {
    const tri = [flatPts[idx[k]], flatPts[idx[k + 1]], flatPts[idx[k + 2]]];
    top.face(
      tri.map((p) => W(p, y)),
      tri.map(tile),
      UP,
    );
    solid?.face(tri.map((p) => W(p, y)));
    ceiling?.face(
      tri.map((p) => W(p, y - t - 0.02)),
      tri.map(tile),
      [0, -1, 0],
    );
  }
  if (t <= 0) return;
  // The edges: the outline's (facing out), and the hole's (facing into it).
  const { edges } = wallFrame(deck.ring);
  edges.forEach((e) => side.face([W(e.a, y - t), W(e.b, y - t), W(e.b, y), W(e.a, y)], undefined, dir3([-e.n[0], -e.n[1]])));
  if (hole) {
    const mid: Point = [hole.reduce((s, p) => s + p[0], 0) / hole.length, hole.reduce((s, p) => s + p[1], 0) / hole.length];
    hole.forEach((a, i) => {
      const b = hole[(i + 1) % hole.length];
      const em: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      side.face([W(a, y - t), W(b, y - t), W(b, y), W(a, y)], undefined, dir3([mid[0] - em[0], mid[1] - em[1]]));
    });
  }
}

/** The two strips of the ramps (frame), the hole a deck has where the ramp below arrives. */
function holeOf(deck: ParkingDeck, k: number): Ring | null {
  if (k <= 0) return null;
  const r = deck.ramps[k - 1];
  const R = DECK.rampRun;
  return [
    [-R, r.v0],
    [R, r.v0],
    [R, r.v1],
    [-R, r.v1],
  ].map(([u, v]) => deckAt(deck.frame, u, v));
}

/** Everything drawn and solid for one deck. */
export function deckMesh(deck: ParkingDeck): DeckMesh {
  const L = Object.fromEntries((Object.keys(DECK_TEXTURED) as DeckMaterial[]).map((m) => [m, new Layer(DECK_TEXTURED[m])])) as Record<DeckMaterial, Layer>;
  const walls = new Solid();
  const structures = new Solid();
  const posts = new Solid();
  const f = deck.frame;
  const { top } = deck;
  // Under the decks: inside the walls (past the outer face) and below the open top deck.
  const under = (c: V3) => {
    const p: Point = [c[0], -c[2]];
    return c[1] < levelY(top) - 0.01 && pointInRing(p, deck.ring) && distanceToRing(p, deck.ring) > 0.2;
  };
  for (const [out, inside] of Object.entries(INSIDE) as [DeckMaterial, DeckMaterial][]) {
    L[out].twin = L[inside];
    L[out].inside = under;
  }
  const angU = f.ang;
  const at = (u: number, v: number) => deckAt(f, u, v);
  const A = DECK_ATLAS;

  // Decks: the ground floor (drawn only: the physics ground is under it), then a slab every
  // level, with the hole where the ramp below comes up and the ceiling under it.
  // (A slab's big triangles are put inside or out by its deck, not by where their middles fall.)
  slab(L.floorIn, L.concrete, null, deck, null, levelY(0) + 0.005, 0, null);
  for (let k = 1; k <= top; k++) slab(k < top ? L.floorIn : L.floor, L.concrete, structures, deck, holeOf(deck, k), levelY(k), DECK.slab, L.ceiling);

  // Ramps: the slab, its grooved surface and arrow, a skirt down each side, and the railings
  // round the hole it comes up through. (Their SLOW and level signs are props: deck.props.)
  for (const r of deck.ramps) {
    const corners: [number, number, number][] = [
      [r.uA, r.v0, r.yA],
      [r.uB, r.v0, r.yB],
      [r.uB, r.v1, r.yB],
      [r.uA, r.v1, r.yA],
    ];
    const topPts = corners.map(([u, v, y]) => W(at(u, v), y));
    const botPts = topPts.map((p): V3 => [p[0], p[1] - DECK.slab, p[2]]);
    const centre = scale(topPts.reduce((s, p) => add(s, p), [0, 0, 0] as V3), 1 / 4);
    const along = unit(sub(W(at(r.uB, r.mid), r.yB), W(at(r.uA, r.mid), r.yA)));
    const sideDir = unit(sub(W(at(0, 1), 0), W(at(0, 0), 0)));
    let normal = cross(sideDir, along);
    const side = normal[1] < 0 ? scale(sideDir, -1) : sideDir;
    normal = cross(side, along);
    L.concrete.face(topPts, undefined, normal);
    structures.face(topPts);
    L.concrete.face(botPts, undefined, scale(normal, -1));
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const out = sub(scale(add(topPts[i], topPts[j]), 0.5), centre);
      L.concrete.face([botPts[i], botPts[j], topPts[j], topPts[i]], undefined, [out[0], 0, out[2]]);
    }
    const len = Math.hypot(...sub(topPts[1], topPts[0]));
    const lift = topPts.map((p): V3 => add(p, scale(normal, 0.02)));
    L.atlas.face(lift, [
      [0, A.ramp[1]],
      [len / 4, A.ramp[1]],
      [len / 4, A.ramp[3]],
      [0, A.ramp[3]],
    ], normal);
    // The arrow, up the ramp.
    const mid = add(W(at(0, r.mid), (r.yA + r.yB) / 2), scale(normal, 0.04));
    const [sx, ay] = [scale(side, 1.2), scale(along, 1)];
    L.atlas.face([sub(sub(mid, sx), ay), sub(add(mid, sx), ay), add(add(mid, sx), ay), add(sub(mid, sx), ay)], cellUVs(A.arrow), normal);
    // Skirts: from the floor up to the ramp's underside, along both sides.
    for (const [v, inward] of [
      [r.v0, 1],
      [r.v1, -1],
    ] as const) {
      const out = scale(dir3(f.V), -inward);
      const tri = (o: number): V3[] => [W(at(r.uA, v + inward * o), r.yA), W(at(r.uB, v + inward * o), r.yA), W(at(r.uB, v + inward * o), r.yB - DECK.slab)];
      L.concrete.face(tri(0), undefined, out);
      L.concrete.face(tri(0.2), undefined, scale(out, -1));
      structures.face(tri(0));
    }
    // The railings round the hole above (both long sides and the far end).
    const hk = r.k + 1;
    for (const v of [r.v0, r.v1]) box(L.concrete, structures, at(0, v), levelY(hk), levelY(hk) + 1, 2 * DECK.rampRun, 0.2, angU);
    box(L.concrete, structures, at(r.uA, r.mid), levelY(hk), levelY(hk) + 1, 0.2, r.v1 - r.v0, angU);
  }

  // Outer walls, joined at the corners: on every deck a parapet with a steel rail on it and
  // the edge pillars painted on one quad a level; on the ground floor a plain wall the full
  // height, but for the entrances. Between a covered deck's rail and the slab above, an
  // unseen screen in the walls: no cop on the street sees in, and no camera looks out.
  const wf = wallFrame(deck.ring);
  const wallBlock = (layer: Layer, solid: Solid | null, i: number, s0: number, s1: number, o0: number, o1: number, y0: number, y1: number) => {
    const p = [wf.point(i, s0, o0), wf.point(i, s1, o0), wf.point(i, s1, o1), wf.point(i, s0, o1)];
    const lo = p.map((q) => W(q, y0));
    const hi = p.map((q) => W(q, y1));
    const mid = scale([...lo, ...hi].reduce((s, v) => add(s, v), [0, 0, 0] as V3), 1 / 8);
    const out = (pts: V3[]) => sub(scale(add(pts[0], pts[2]), 0.5), mid);
    const faces: V3[][] = [hi, lo];
    for (let j = 0; j < 4; j++) {
      const k = (j + 1) % 4;
      faces.push([lo[j], lo[k], hi[k], hi[j]]);
    }
    for (const pts of faces) layer.face(pts, undefined, out(pts));
    // The physics: the outer and inner faces.
    if (solid) {
      solid.face([lo[0], lo[1], hi[1], hi[0]]);
      solid.face([lo[3], lo[2], hi[2], hi[3]]);
    }
  };
  wf.edges.forEach((e, i) => {
    if (e.len < 0.5) return;
    const gaps = deck.doors
      .filter((d) => d.edge === i)
      .map((d) => [d.t * e.len - DECK.door / 2, d.t * e.len + DECK.door / 2])
      .sort((a, b) => a[0] - b[0]);
    const pieces: [number, number][] = [];
    let from = 0;
    for (const [g0, g1] of gaps) {
      pieces.push([from, g0]);
      from = g1;
    }
    pieces.push([from, e.len]);
    for (let k = 0; k <= top; k++) {
      if (k > 0) {
        const y = levelY(k);
        wallBlock(L.concrete, null, i, 0, e.len, 0, DECK.wall, y, y + DECK.parapet);
        wallBlock(L.metal, null, i, 0, e.len, 0.115, 0.185, y + DECK.parapet + DECK.rail, y + DECK.parapet + DECK.rail + 0.07);
        // Solid up to the rail's top.
        walls.face([W(wf.point(i, 0, 0), y), W(wf.point(i, e.len, 0), y), W(wf.point(i, e.len, 0), y + DECK.parapet + DECK.rail + 0.07), W(wf.point(i, 0, 0), y + DECK.parapet + DECK.rail + 0.07)]);
        walls.face([W(wf.point(i, 0, DECK.wall), y), W(wf.point(i, e.len, DECK.wall), y), W(wf.point(i, e.len, DECK.wall), y + DECK.parapet + DECK.rail + 0.07), W(wf.point(i, 0, DECK.wall), y + DECK.parapet + DECK.rail + 0.07)]);
        if (k < top) {
          const [lo, hi] = [y + DECK.parapet + DECK.rail + 0.07, levelY(k + 1) - DECK.slab];
          walls.face([W(wf.point(i, 0, 0), lo), W(wf.point(i, e.len, 0), lo), W(wf.point(i, e.len, 0), hi), W(wf.point(i, 0, 0), hi)]);
        }
      }
      if (k === top) break;
      const y0 = k === 0 ? 0 : levelY(k) + DECK.parapet;
      const y1 = levelY(k + 1) - DECK.slab;
      for (const [t0, t1] of k === 0 ? pieces : [[0, e.len] as [number, number]]) {
        if (t1 - t0 < 0.2) continue;
        if (k === 0) wallBlock(L.concrete, walls, i, t0, t1, 0, DECK.wall, y0, y1);
        const [q0, q1] = [wf.point(i, t0, -0.02), wf.point(i, t1, -0.02)];
        L.atlas.face([W(q0, y0), W(q1, y0), W(q1, y1), W(q0, y1)], [
          [t0 / 5, A.wallTop[1]],
          [t1 / 5, A.wallTop[1]],
          [t1 / 5, A.wallTop[3]],
          [t0 / 5, A.wallTop[3]],
        ], dir3([-e.n[0], -e.n[1]]));
      }
    }
  });

  // The entrances: ENTRANCE over each opening outside, and the boom gates' posts just inside
  // (their arms are props: deck.props).
  for (const d of deck.doors) {
    const e = wf.edges[d.edge];
    const inset = (p: Point, o: number): Point => [p[0] + e.n[0] * o, p[1] + e.n[1] * o];
    const along = (s: number): Point => [e.a[0] + e.d[0] * s, e.a[1] + e.d[1] * s];
    signAt(L.atlas, A.entrance, inset(d.p, -0.08), levelY(1) - DECK.slab - 0.7, [-e.n[0], -e.n[1]], 3.6, 1.15, L.metal);
    for (const sgn of [-1, 1]) box(L.metal, posts, inset(along(d.t * e.len + sgn * (DECK.door / 2 - 0.5)), 2.5), 0, levelY(0) + 1, 0.25, 0.25, e.ang);
  }
  // EXIT, hung on two rods from the ceiling inside the way out (the second entrance), facing in, to the side of the lane.
  const exit = deck.doors[deck.doors.length - 1];
  if (exit) {
    const [p, face, w, h, y]: [Point, Point, number, number, number] = [[exit.p[0] + exit.n[0] * 5, exit.p[1] + exit.n[1] * 5], exit.n, 1.8, 0.9, levelY(0) + 2.6];
    signAt(L.atlas, A.exit, p, y, face, w, h, L.metal);
    const side: Point = [-face[1], face[0]];
    for (const s of [-1, 1]) box(L.metal, null, [p[0] + side[0] * w * 0.35 * s, p[1] + side[1] * w * 0.35 * s], y + h / 2, levelY(1) - DECK.slab, 0.04, 0.04, 0);
  }

  // Stall lines and wheel stops; columns (wearing their level's colours); ceiling lights.
  for (const l of deck.lines) {
    const p = at(l.u, l.v);
    const y = levelY(l.k) + 0.012;
    const [du, dv] = [scale(dir3(f.U), 0.06), scale(dir3(f.V), DECK.stallDepth / 2)];
    const m = W(p, y);
    L.line.face([sub(sub(m, du), dv), add(sub(m, dv), du), add(add(m, du), dv), sub(add(m, dv), du)], undefined, UP);
  }
  for (const s of deck.stalls) box(L.atlas, structures, at(s.u, s.v + s.back * 1.85), levelY(s.k), levelY(s.k) + 0.13, 1.6, 0.22, angU, A.stop, ['bottom']);
  for (const c of deck.columns) box(L.atlas, posts, c.p, levelY(c.k), levelY(c.k + 1) - DECK.slab, DECK.column, DECK.column, angU, A.col[Math.min(3, c.k)], ['top', 'bottom']);
  for (const l of deck.lamps) {
    // A slim fluorescent batten flat on the ceiling: the tray, and the lit tube along it.
    const y = levelY(l.k + 1) - DECK.slab;
    box(L.metal, null, l.p, y - 0.045, y, 1.5, 0.17, angU, undefined, ['top']);
    box(L.lamp, null, l.p, y - 0.075, y - 0.045, 1.42, 0.07, angU, undefined, ['top']);
  }

  // The bays: their marks lit and unlit (the scene shows one or the other, or neither),
  // readable from the aisle, and the glow over them.
  for (const s of deck.bays) {
    const y = levelY(s.k) + 0.03;
    const [hw, hd, b] = [s.w / 2 - 0.1, DECK.stallDepth / 2 - 0.15, s.back];
    const pts = [at(s.u - hw * b, s.v - hd * b), at(s.u + hw * b, s.v - hd * b), at(s.u + hw * b, s.v + hd * b), at(s.u - hw * b, s.v + hd * b)];
    for (const [layer, c] of [
      [L.bayOn, A.bayOn],
      [L.bayOff, A.bayOff],
    ] as const)
      flat(layer, pts, y, cellUVs(c));
    box(L.glow, null, s.p, levelY(s.k), levelY(s.k) + 3, s.w - 0.2, DECK.stallDepth - 0.3, angU);
  }

  const layers: DeckMesh['layers'] = {};
  let triangles = 0;
  for (const [m, layer] of Object.entries(L) as [DeckMaterial, Layer][]) {
    if (!layer.triangles) continue;
    layers[m] = layer.build();
    triangles += layer.triangles;
  }
  return { layers, walls, structures, posts, triangles };
}

const made = new WeakMap<ParkingDeck, DeckMesh>();

/** `deckMesh`, made once a deck: the renderer and the physics share it (about 50 ms for the biggest building). */
export function deckMeshOf(deck: ParkingDeck): DeckMesh {
  let m = made.get(deck);
  if (!m) made.set(deck, (m = deckMesh(deck)));
  return m;
}
