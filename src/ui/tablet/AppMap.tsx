/**
 * A still map in one of the tablet's apps: fitted around some points, with a route and
 * markers over it. Drawn once per change, and its tiles are kept between openings.
 */
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import type { MapViewData } from '../../geometry/mapView';
import type { Point } from '../../map/types';
import { APP_MAPS, MAP_COLORS, toCanvas, type MapViewport } from '../mapCanvas';
import { fitMap } from '../mapFit';
import { MapTiles } from '../mapTiles';

/** Map tiles drawn in one frame: few, so the app's opening over it stays smooth. */
const TILES = 2;

type Look = 'light' | 'dark' | 'night';

/** Where a map marker goes: its middle at a map point. */
export interface Marker {
  key: string;
  p: Point;
  children: ReactNode;
}

export function AppMap({ view, look, w, h, points, left = 0, bottom = 0, path, color, line, markers, label }: { view: MapViewData; look: Look; /** Its size on the tablet (design px). */ w: number; h: number; points: Point[]; left?: number; bottom?: number; /** The way to draw over it. */ path?: Point[]; color: string; line: number; markers: Marker[]; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const fit = useMemo(() => fitMap(points, w, h, { left, bottom }), [points, w, h, left, bottom]);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let frame = 0;
    const draw = () => {
      frame = 0;
      // Twice the design's size covers the tablet's scale on a PC and a phone's sharp screen.
      const px = 2;
      [el.width, el.height] = [w * px, h * px];
      const ctx = el.getContext('2d');
      if (!ctx) return;
      const vp: MapViewport = { center: fit.center, scale: (w * px) / fit.across, rotation: 0 };
      const tiles = tilesFor(view, look);
      const complete = tiles.draw(ctx, vp, look === 'night' ? MAP_COLORS.ground : APP_MAPS[look].ground, TILES);
      if (path) {
        ctx.strokeStyle = color;
        ctx.lineWidth = line * px;
        ctx.lineCap = ctx.lineJoin = 'round';
        ctx.beginPath();
        path.forEach((p, i) => {
          const [x, y] = toCanvas(p, vp, el.width, el.height);
          if (i) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        });
        ctx.stroke();
      }
      if (!complete) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [view, look, w, h, fit, path, color, line]);
  return (
    <div className="app-map" style={{ width: w, height: h }} role="img" aria-label={label}>
      <canvas ref={canvas} />
      {markers.map((m) => (
        <span key={m.key} className="app-map-at" style={fit.at(m.p)}>
          {m.children}
        </span>
      ))}
    </div>
  );
}

const caches = new WeakMap<MapViewData, Map<Look, MapTiles>>();
function tilesFor(view: MapViewData, look: Look): MapTiles {
  const all = caches.get(view) ?? new Map<Look, MapTiles>();
  caches.set(view, all);
  let tiles = all.get(look);
  if (!tiles) {
    tiles = new MapTiles(view, (level) => ({ buildings: level >= 0.5, minRoadPx: 2, palette: look === 'night' ? NIGHT : APP_MAPS[look] }), 48);
    all.set(look, tiles);
  }
  return tiles;
}

/** KamoteCam's map: the HUD's dark colors, without the drivable edge. */
const NIGHT = { ground: MAP_COLORS.ground, building: '#212936', casing: '#161c24', road: '#46505c', major: '#6b7683' };
