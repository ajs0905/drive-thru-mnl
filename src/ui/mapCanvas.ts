/**
 * Draws the map in 2D on a canvas: roads, buildings and the drivable edge. Only the
 * drivable area is drawn (everything is clipped to the edge, so roads cut off past it
 * don't show), with a soft shadow along the inside of the edge. The minimap and the big map don't call this every frame: they paste
 * cached tiles drawn with it (mapTiles.ts). Only what's in view is drawn
 * (geometry/mapView.ts buckets roads and buildings into grid cells).
 */
import { inView, type MapRoadKind, type MapViewData } from '../geometry/mapView';
import { sirenGlow } from '../car/sirens';
import type { Point } from '../map/types';

export const MAP_COLORS = {
  ground: '#161c24',
  building: '#2a3340',
  edge: '#ff7d22',
  label: '#e8edf2',
  /** Outside the drivable area: plain dark. */
  outside: '#07090d',
  /** The shadow along the inside of the edge: strokes centered on it (meters wide, opacity), half of each clipped away. */
  edgeShadow: [
    [60, 0.14],
    [32, 0.16],
    [12, 0.2],
  ] as [number, number][],
  labelHalo: 'rgba(10,14,20,0.85)',
  road: { service: '#4f5964', minor: '#87929e', major: '#c9d1d9' } as Record<MapRoadKind, string>,
};

/** Plain colors for the apps' maps: the whole map, no drivable edge, roads with a thin line along both sides. */
export interface MapPalette {
  ground: string;
  building: string;
  casing: string;
  road: string;
  major: string;
}
/** LalaDrop's map, by day and in dark mode. */
export const APP_MAPS: Record<'light' | 'dark', MapPalette> = {
  light: { ground: '#e8edf2', building: '#d8dfe8', casing: '#c9d2de', road: '#ffffff', major: '#fff6e0' },
  dark: { ground: '#12161c', building: '#1b212a', casing: '#0e1217', road: '#2c333d', major: '#3d4552' },
};

export interface MapViewport {
  /** Map point at the canvas center. */
  center: Point;
  /** Canvas pixels per map meter. */
  scale: number;
  /** Map rotation (radians): 0 = north up; heading-up views turn the map by headingUpRotation. */
  rotation: number;
}

export interface DrawOptions {
  buildings?: boolean;
  labels?: boolean;
  /** Smallest drawn road width (px), so thin streets stay visible zoomed out. */
  minRoadPx?: number;
  /** Drawn plainly in these colors instead of the HUD's. */
  palette?: MapPalette;
}

/** Canvas pixel of a map point, for a canvas `w` x `h` (device pixels). */
export function toCanvas(p: Point, view: MapViewport, w: number, h: number): Point {
  const [dx, dy] = [p[0] - view.center[0], p[1] - view.center[1]];
  const [c, s] = [Math.cos(-view.rotation), Math.sin(-view.rotation)];
  const [rx, ry] = [dx * c - dy * s, dx * s + dy * c];
  return [w / 2 + rx * view.scale, h / 2 - ry * view.scale];
}

/** Map point of a canvas pixel (the inverse of toCanvas). */
export function toMap(q: Point, view: MapViewport, w: number, h: number): Point {
  const [rx, ry] = [(q[0] - w / 2) / view.scale, -(q[1] - h / 2) / view.scale];
  const [c, s] = [Math.cos(view.rotation), Math.sin(view.rotation)];
  return [view.center[0] + rx * c - ry * s, view.center[1] + rx * s + ry * c];
}

/**
 * Where a box of the map lies: 'inside' the drivable area and out of reach of its edge's
 * shadow, 'outside' it, or 'near' the edge (told from the edge's own lines, so a box by a
 * long one may count as near when it isn't).
 */
export function edgeBy(edge: readonly Point[], x0: number, y0: number, x1: number, y1: number, reach = MAP_COLORS.edgeShadow[0][0] / 2): 'inside' | 'outside' | 'near' {
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
  let inside = false;
  for (let i = 0, j = edge.length - 1; i < edge.length; j = i++) {
    const [a, b] = [edge[i], edge[j]];
    if (Math.max(a[0], b[0]) > x0 - reach && Math.min(a[0], b[0]) < x1 + reach && Math.max(a[1], b[1]) > y0 - reach && Math.min(a[1], b[1]) < y1 + reach) return 'near';
    if (a[1] > cy !== b[1] > cy && cx < ((b[0] - a[0]) * (cy - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside ? 'inside' : 'outside';
}

export function drawMap(ctx: CanvasRenderingContext2D, data: MapViewData, view: MapViewport, opts: DrawOptions = {}) {
  const { width: w, height: h } = ctx.canvas;
  const { palette } = opts;
  // The box of map space the canvas shows (its corners, whatever the rotation).
  const corners = [toMap([0, 0], view, w, h), toMap([w, 0], view, w, h), toMap([0, h], view, w, h), toMap([w, h], view, w, h)];
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const pad = 20;
  const [x0, y0, x1, y1] = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
  // Cutting everything off at the edge and shading along it is most of the work, and only a few pieces of the map have any of it in them.
  const by = !palette && data.edge.length >= 3 ? edgeBy(data.edge, x0, y0, x1, y1) : 'inside';
  const hasEdge = by === 'near';
  ctx.fillStyle = palette?.ground ?? (by === 'inside' ? MAP_COLORS.ground : MAP_COLORS.outside);
  ctx.fillRect(0, 0, w, h);
  if (by === 'outside') return;
  const near = inView(data, x0, y0, x1, y1);
  const edge = () => {
    ctx.beginPath();
    data.edge.forEach((p, k) => (k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.closePath();
  };

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(view.scale, -view.scale);
  ctx.rotate(-view.rotation);
  ctx.translate(-view.center[0], -view.center[1]);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (hasEdge) {
    // Everything from here on stays inside the edge.
    ctx.save();
    edge();
    ctx.clip();
    ctx.fillStyle = MAP_COLORS.ground;
    ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  }

  if (opts.buildings !== false) {
    ctx.fillStyle = palette?.building ?? MAP_COLORS.building;
    ctx.beginPath();
    for (const i of near.buildings) {
      const ring = data.buildings[i];
      ring.forEach((p, k) => (k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.closePath();
    }
    ctx.fill();
  }

  const minWidth = (opts.minRoadPx ?? 1.5) / view.scale;
  if (palette) {
    ctx.strokeStyle = palette.casing;
    for (const i of near.roads) {
      const r = data.roads[i];
      ctx.lineWidth = Math.max(minWidth, r.w * 0.9) + 2.5 / view.scale;
      ctx.beginPath();
      r.points.forEach((p, k) => (k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.stroke();
    }
  }
  for (const i of near.roads) {
    const r = data.roads[i];
    ctx.strokeStyle = palette ? (r.kind === 'major' ? palette.major : palette.road) : MAP_COLORS.road[r.kind];
    ctx.lineWidth = Math.max(minWidth, r.w * 0.9);
    ctx.beginPath();
    r.points.forEach((p, k) => (k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
    ctx.stroke();
  }

  if (hasEdge) {
    // A soft shadow along the inside of the edge (the outer half of each stroke is clipped).
    for (const [width, alpha] of MAP_COLORS.edgeShadow) {
      ctx.strokeStyle = `rgba(0,0,0,${alpha})`;
      ctx.lineWidth = width;
      edge();
      ctx.stroke();
    }
    ctx.restore();
    // The edge itself: a thin solid line.
    ctx.strokeStyle = MAP_COLORS.edge;
    ctx.lineWidth = Math.max(2 / view.scale, 2.5);
    edge();
    ctx.stroke();
  }
  ctx.restore();

  if (opts.labels) drawLabels(ctx, data, view);
}

/** Street names, biggest streets first, skipping any that would overlap one already drawn. */
function drawLabels(ctx: CanvasRenderingContext2D, data: MapViewData, view: MapViewport) {
  const { width: w, height: h } = ctx.canvas;
  const dpr = Math.max(1, Math.min(3, w / Math.max(1, ctx.canvas.clientWidth || w)));
  const size = Math.round(12 * dpr);
  ctx.font = `700 ${size}px 'Overpass Variable', 'Helvetica Neue', Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  const taken: { x: number; y: number; r: number }[] = [];
  for (const l of data.labels) {
    // Only names whose street is long enough on screen to hold them.
    const text = textWidth(ctx, l.name, size);
    if (l.length * view.scale < text * 1.6) continue;
    const [x, y] = toCanvas(l.p, view, w, h);
    if (x < -text || y < -size || x > w + text || y > h + size) continue;
    const r = text / 2 + size;
    if (taken.some((t) => Math.hypot(t.x - x, t.y - y) < t.r + r)) continue;
    taken.push({ x, y, r });
    let angle = -(l.angle - view.rotation);
    if (angle > Math.PI / 2) angle -= Math.PI;
    if (angle < -Math.PI / 2) angle += Math.PI;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.strokeStyle = MAP_COLORS.labelHalo;
    ctx.lineWidth = 4 * dpr;
    ctx.strokeText(l.name, 0, 0);
    ctx.fillStyle = MAP_COLORS.label;
    ctx.fillText(l.name, 0, 0);
    ctx.restore();
  }
}

/** Text widths by font size and text: measuring every street name on every frame was slow. */
const widths = new Map<string, number>();
function textWidth(ctx: CanvasRenderingContext2D, text: string, size: number): number {
  const key = `${size}|${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    w = ctx.measureText(text).width;
    widths.set(key, w);
  }
  return w;
}

/** Draws only the street names (on top of the tiles, which have none: names stay upright and sharp at any zoom). */
export function drawMapLabels(ctx: CanvasRenderingContext2D, data: MapViewData, view: MapViewport) {
  drawLabels(ctx, data, view);
}

/** Colors for what the game draws over the map: the GPS route, the pickup and the drop-off. */
export const ROUTE_COLORS = { route: '#3fa9ff', pickup: '#ffd23f', dropoff: '#2fe07f' };

/**
 * A route over the map (after the tiles): a dark casing under a bright line, from `from`
 * meters along it to the end. Widths in canvas pixels.
 */
export function drawRoute(ctx: CanvasRenderingContext2D, points: Point[], acc: number[], from: number, view: MapViewport, width: number, color = ROUTE_COLORS.route) {
  const { width: w, height: h } = ctx.canvas;
  if (points.length < 2) return;
  let i = 0;
  while (i < points.length - 2 && acc[i + 1] < from) i++;
  const [a, b] = [points[i], points[i + 1]];
  const t = Math.max(0, Math.min(1, (from - acc[i]) / (acc[i + 1] - acc[i] || 1)));
  const start: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const path = () => {
    ctx.beginPath();
    const s = toCanvas(start, view, w, h);
    ctx.moveTo(s[0], s[1]);
    for (let k = i + 1; k < points.length; k++) {
      const q = toCanvas(points[k], view, w, h);
      ctx.lineTo(q[0], q[1]);
    }
  };
  ctx.strokeStyle = 'rgba(5,10,20,0.75)';
  ctx.lineWidth = width + 3;
  path();
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  path();
  ctx.stroke();
  ctx.restore();
}

/**
 * A stop on the map: a ringed dot at `p`, or, if it's outside the canvas (less `inset`
 * pixels), an arrow at the rim pointing toward it. Sizes in canvas pixels.
 */
export function drawStop(ctx: CanvasRenderingContext2D, p: Point, view: MapViewport, radius: number, color: string, inset = 0) {
  const { width: w, height: h } = ctx.canvas;
  const [x, y] = toCanvas(p, view, w, h);
  ctx.save();
  if (x >= inset && y >= inset && x <= w - inset && y <= h - inset) {
    ctx.fillStyle = color;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = Math.max(2, radius * 0.35);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    // Clamp onto the rim along the line from the center, and point outward.
    const [cx, cy] = [w / 2, h / 2];
    const [dx, dy] = [x - cx, y - cy];
    const k = Math.min((w / 2 - inset) / Math.abs(dx || 1e-9), (h / 2 - inset) / Math.abs(dy || 1e-9));
    const [ex, ey] = [cx + dx * k, cy + dy * k];
    ctx.translate(ex, ey);
    ctx.rotate(Math.atan2(dy, dx));
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(5,10,20,0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(radius * 0.9, 0);
    ctx.lineTo(-radius * 0.9, radius * 0.8);
    ctx.lineTo(-radius * 0.45, 0);
    ctx.lineTo(-radius * 0.9, -radius * 0.8);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
  }
  ctx.restore();
}

/** A chasing cop's arrow on a map: its colors now, flashing red, white and blue with its light bar (car/sirens.ts), or a steady red with a blue edge with reduced motion. */
export function copArrowColors(time: number, reduceFlashing: boolean): { fill: string; edge: string } {
  if (reduceFlashing) return { fill: '#ff3b30', edge: '#2f6bff' };
  const g = sirenGlow(time, 'flash');
  return { fill: g.red >= 0.5 ? '#ff3b30' : g.blue >= 0.5 ? '#2f6bff' : '#ffffff', edge: '#111111' };
}

/** A cop car with its lights off (patrolling, waiting, or leaving a chase) on a map: gray, and only within `QUIET_COP_NEAR` m of the player (the cops nearby, not every one about). */
export const QUIET_COP = { fill: '#9aa3ad', edge: '#111111' };
export const QUIET_COP_NEAR = 250;

/**
 * The arrows' sizes on the maps, the player's and the cops' alike: a share of the
 * minimap's width (ui.css `.minimap .me` matches), and CSS px on the big map (`.bigmap .me`).
 */
export const MAP_ARROW = { minimap: 0.11, bigmap: 22 };

/** The search ring (kamote/chase.ts `COOLDOWN.ring`): where the cops are looking for a player they lost, dashed orange. */
export function drawSearchRing(ctx: CanvasRenderingContext2D, center: Point, radius: number, view: MapViewport, line: number) {
  const { width: w, height: h } = ctx.canvas;
  const [x, y] = toCanvas(center, view, w, h);
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius * view.scale, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 125, 34, 0.12)';
  ctx.fill();
  ctx.setLineDash([line * 2.5, line * 1.6]);
  ctx.lineWidth = line;
  ctx.strokeStyle = '#ff7d22';
  ctx.stroke();
  ctx.restore();
}

/** The hiding bays (Kamote Mode's parking decks, kamote/hideouts.ts) on a map: green, while they show. */
export const HIDEOUT_COLOR = '#00d957';

/** A lit hiding bay to show on a map: where it is, and its floor ('P3'). */
export interface HideoutSpot {
  p: Point;
  floor: string;
}

/**
 * A hiding bay on a map, right where it is: a green diamond with a white rim and its
 * floor beside it, `size` px across. Off the canvas (less `inset` px) and `rim`, an arrow
 * at the rim pointing toward it instead (the minimap does that for the nearest one).
 */
export function drawHideout(ctx: CanvasRenderingContext2D, spot: HideoutSpot, view: MapViewport, size: number, inset = 0, rim = false) {
  const { width: w, height: h } = ctx.canvas;
  const [x, y] = toCanvas(spot.p, view, w, h);
  const r = size / 2;
  const on = x >= inset && y >= inset && x <= w - inset && y <= h - inset;
  if (!on && !rim) return;
  ctx.save();
  ctx.fillStyle = HIDEOUT_COLOR;
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = Math.max(1.5, size * 0.12);
  ctx.lineJoin = 'round';
  if (on) {
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.font = `800 ${Math.round(size * 0.62)}px 'Overpass Variable', 'Helvetica Neue', Arial, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(2, size * 0.16);
    ctx.strokeStyle = 'rgba(5,10,20,0.85)';
    ctx.strokeText(spot.floor, x + r + 2, y);
    ctx.fillStyle = '#fff';
    ctx.fillText(spot.floor, x + r + 2, y);
  } else {
    // Clamp onto the rim along the line from the center, and point outward.
    const [cx, cy] = [w / 2, h / 2];
    const [dx, dy] = [x - cx, y - cy];
    const k = Math.min((w / 2 - inset) / Math.abs(dx || 1e-9), (h / 2 - inset) / Math.abs(dy || 1e-9));
    ctx.translate(cx + dx * k, cy + dy * k);
    ctx.rotate(Math.atan2(dy, dx));
    ctx.strokeStyle = 'rgba(5,10,20,0.85)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(r * 0.9, 0);
    ctx.lineTo(-r * 0.9, r * 0.8);
    ctx.lineTo(-r * 0.45, 0);
    ctx.lineTo(-r * 0.9, -r * 0.8);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
  }
  ctx.restore();
}

/** The lit hiding bays, for the maps, while they show (a chase's COOLDOWN, or the cops alerted); none otherwise. */
export function hideoutSpots(game: { baysShown: boolean; hideouts: { decks: { bays: { p: Point; k: number }[] }[]; lit: (i: number) => boolean } | null }): HideoutSpot[] {
  const h = game.hideouts;
  if (!h || !game.baysShown) return [];
  return h.decks.flatMap((d, i) => (h.lit(i) ? d.bays.map((b) => ({ p: b.p, floor: `P${b.k + 1}` })) : []));
}

/** The spot nearest `p` (map), if any. */
export function nearestSpot(spots: HideoutSpot[], p: Point): HideoutSpot | null {
  let best: HideoutSpot | null = null;
  let d = Infinity;
  for (const s of spots) {
    const e = Math.hypot(s.p[0] - p[0], s.p[1] - p[1]);
    if (e < d) [best, d] = [s, e];
  }
  return best;
}

/**
 * A chasing cop on a map: an arrow like the player's, drawn in a `size` px box like the
 * player's icon (CarArrow, 24 units across) so they're the same size, pointing the cop's
 * way; off the map it's kept on the rim (`inset` px in), toward where it is.
 */
export function drawCopArrow(ctx: CanvasRenderingContext2D, p: Point, heading: number, view: MapViewport, size: number, colors: { fill: string; edge: string }, inset = 0) {
  const { width: w, height: h } = ctx.canvas;
  let [x, y] = toCanvas(p, view, w, h);
  if (x < inset || y < inset || x > w - inset || y > h - inset) {
    const [cx, cy] = [w / 2, h / 2];
    const [dx, dy] = [x - cx, y - cy];
    const k = Math.min((w / 2 - inset) / Math.abs(dx || 1e-9), (h / 2 - inset) / Math.abs(dy || 1e-9));
    [x, y] = [cx + dx * k, cy + dy * k];
  }
  const u = size / 24;
  ctx.save();
  ctx.translate(x, y);
  // The arrow points up the canvas; the map angle on screen is the heading less the view's turn.
  ctx.rotate(Math.PI / 2 - (heading - view.rotation));
  ctx.beginPath();
  ctx.moveTo(0, -10 * u);
  ctx.lineTo(8 * u, 9 * u);
  ctx.lineTo(0, 4.5 * u);
  ctx.lineTo(-8 * u, 9 * u);
  ctx.closePath();
  ctx.fillStyle = colors.fill;
  ctx.strokeStyle = colors.edge;
  ctx.lineWidth = 1.5 * u;
  ctx.lineJoin = 'round';
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
