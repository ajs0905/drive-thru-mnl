/**
 * The map as cached image tiles, for the minimap and the big map. Drawing every road and
 * building in view as shapes on every frame (20 times a second on the minimap, every
 * step of a pan or zoom on the big map) cost frame time while driving; now each square
 * of the map is drawn once per zoom level (mapCanvas.ts's drawMap) into a small canvas,
 * and a frame only pastes the tiles in view, turned and scaled.
 *
 * Zoom levels double from 0.25 to 16 canvas pixels per meter; a view uses the first
 * level at least as detailed as itself, so tiles are only ever shrunk (sharp), by at most
 * half. Tiles are drawn with a pixel of overlap on every side, so no seams show between
 * them, and the least recently used ones are dropped past `max` (or twice what the view
 * needs, if that's more). Where one isn't drawn yet, a piece of the coarsest level shows.
 */
import type { MapViewData } from '../geometry/mapView';
import { drawMap, toMap, type DrawOptions, type MapViewport } from './mapCanvas';

/** Tile size (canvas pixels, without the overlap) and the zoom levels (pixels per meter). */
export const TILE = 256;
const OVERLAP = 1;
export const LEVELS = [0.25, 0.5, 1, 2, 4, 8, 16];

/** The zoom level (pixels per meter) for a view's scale: the first at least as detailed. */
export function levelFor(scale: number): number {
  return LEVELS.find((l) => l >= scale) ?? LEVELS[LEVELS.length - 1];
}

/** The tiles (column, row) covering what a canvas `w` x `h` shows of the map at a level. */
export function tilesInView(view: MapViewport, w: number, h: number, level: number): [number, number][] {
  const corners = [toMap([0, 0], view, w, h), toMap([w, 0], view, w, h), toMap([0, h], view, w, h), toMap([w, h], view, w, h)];
  const size = TILE / level;
  const [x0, x1] = [Math.floor(Math.min(...corners.map((p) => p[0])) / size), Math.floor(Math.max(...corners.map((p) => p[0])) / size)];
  const [y0, y1] = [Math.floor(Math.min(...corners.map((p) => p[1])) / size), Math.floor(Math.max(...corners.map((p) => p[1])) / size)];
  const out: [number, number][] = [];
  for (let ix = x0; ix <= x1; ix++) for (let iy = y0; iy <= y1; iy++) out.push([ix, iy]);
  return out;
}

/**
 * Where a tile goes on the canvas: the canvas transform is translate(w/2, h/2), rotate(rotation),
 * scale(scale / level), then the tile is drawn at this offset (its top-left corner, tile pixels).
 */
export function tileOffset(view: MapViewport, level: number, ix: number, iy: number): [number, number] {
  const size = TILE / level;
  return [level * (ix * size - view.center[0]), level * (view.center[1] - (iy + 1) * size)];
}

type Tile = ImageBitmap | HTMLCanvasElement;
/** The level that stands in for tiles not drawn yet: a square of it covers a kilometer. */
const COARSE = LEVELS[0];

/** Where tile (ix, iy) of a level lies in the coarse tile over it: that tile, and the corner and side of the square (its pixels, without the overlap). */
export function inCoarse(level: number, ix: number, iy: number): { ix: number; iy: number; x: number; y: number; side: number } {
  const n = level / COARSE;
  const [cx, cy] = [Math.floor(ix / n), Math.floor(iy / n)];
  const side = TILE / n;
  return { ix: cx, iy: cy, x: (ix - cx * n) * side, y: ((cy + 1) * n - iy - 1) * side, side };
}

export class MapTiles {
  private cache = new Map<string, Tile>();
  private readonly data: MapViewData;
  private readonly options: (level: number) => DrawOptions;
  private readonly max: number;
  /** The one canvas every tile is drawn on, then copied off: phones take the graphics memory of canvases back when it runs short, and a tile that was its own canvas came out black from then on. */
  private easel: { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D } | null = null;

  /** `options` per level (buildings only when zoomed in, say); `max` tiles kept. */
  constructor(data: MapViewData, options: (level: number) => DrawOptions, max = 64) {
    this.data = data;
    this.options = options;
    this.max = max;
  }

  /**
   * Draws the view onto `ctx`. Missing tiles are drawn for `budget` ms a call (at least
   * one), nearest the middle first, and a coarse picture stands in for the rest; returns false if some are still
   * missing, so the caller can ask for another frame.
   */
  draw(ctx: CanvasRenderingContext2D, view: MapViewport, background: string, budget = 4): boolean {
    const { width: w, height: h } = ctx.canvas;
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, w, h);
    if (this.easel?.ctx.isContextLost?.()) this.clear();
    const level = levelFor(view.scale);
    const tiles = tilesInView(view, w, h, level);
    const until = performance.now() + budget;
    let drawn = 0;
    const make = (l: number, ix: number, iy: number): Tile | undefined => {
      const key = `${l}/${ix}/${iy}`;
      let tile = this.cache.get(key);
      if (tile) {
        // Most recently used last.
        this.cache.delete(key);
        this.cache.set(key, tile);
      } else if (drawn === 0 || performance.now() < until) {
        drawn++;
        tile = this.render(l, ix, iy);
        this.cache.set(key, tile);
      }
      return tile;
    };
    // The coarse ones under the view first, so there's always something to show.
    if (level !== COARSE && tiles.some(([ix, iy]) => !this.cache.has(`${level}/${ix}/${iy}`))) for (const [ix, iy] of tilesInView(view, w, h, COARSE)) make(COARSE, ix, iy);
    const size = TILE / level;
    const far = ([ix, iy]: [number, number]) => Math.hypot((ix + 0.5) * size - view.center[0], (iy + 0.5) * size - view.center[1]);
    tiles.sort((a, b) => far(a) - far(b));
    let complete = true;
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate(view.rotation);
    ctx.scale(view.scale / level, view.scale / level);
    for (const [ix, iy] of tiles) {
      const tile = make(level, ix, iy);
      const [x, y] = tileOffset(view, level, ix, iy);
      if (tile) {
        ctx.drawImage(tile, x - OVERLAP, y - OVERLAP);
        continue;
      }
      complete = false;
      const at = inCoarse(level, ix, iy);
      const coarse = this.cache.get(`${COARSE}/${at.ix}/${at.iy}`);
      if (coarse) ctx.drawImage(coarse, at.x + OVERLAP, at.y + OVERLAP, at.side, at.side, x, y, TILE, TILE);
    }
    ctx.restore();
    // Always room for everything in view, or tiles would push each other out every frame.
    const keep = Math.max(this.max, tiles.length * 2);
    for (const [key, tile] of this.cache) {
      if (this.cache.size <= keep) break;
      if (key.startsWith(`${COARSE}/`)) continue;
      this.cache.delete(key);
      release(tile);
    }
    return complete;
  }

  /** Forgets every tile: they're drawn again as they come into view. */
  clear() {
    for (const tile of this.cache.values()) release(tile);
    this.cache.clear();
    this.easel = null;
  }

  private render(level: number, ix: number, iy: number): Tile {
    const px = TILE + 2 * OVERLAP;
    const size = TILE / level;
    const at: MapViewport = { center: [(ix + 0.5) * size, (iy + 0.5) * size], scale: level, rotation: 0 };
    if (typeof OffscreenCanvas !== 'undefined' && !this.easel) {
      const canvas = new OffscreenCanvas(px, px);
      const ctx = canvas.getContext('2d');
      if (ctx) this.easel = { canvas, ctx };
      // Its graphics memory was taken back: the tiles' went with it.
      canvas.addEventListener('contextlost', () => this.clear());
    }
    if (this.easel) {
      drawMap(this.easel.ctx as unknown as CanvasRenderingContext2D, this.data, at, this.options(level));
      return this.easel.canvas.transferToImageBitmap();
    }
    const canvas = Object.assign(document.createElement('canvas'), { width: px, height: px });
    const ctx = canvas.getContext('2d');
    if (ctx) drawMap(ctx, this.data, at, this.options(level));
    return canvas;
  }
}

/** Gives a tile's memory back now instead of whenever the browser gets to it. */
function release(tile: Tile) {
  if ('close' in tile) tile.close();
}
