/**
 * The driving HUD (hud.css): the speed on an arc gauge, the street you're on on a green
 * overhead sign (it drops in when the street changes, and goes back up), and a heading-up minimap (tap or click it,
 * or press M, for the big map). Everything reads the car from the drive session in its
 * own animation loop, so the HUD never re-renders React every frame: the speed is
 * written straight into its element, the minimap redrawn up to 20 times a second from cached
 * map tiles (mapTiles.ts), only when the car has moved or turned, and the
 * street looked up 4 times a second (when the sign shows: streetSign.ts).
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { GameSession } from '../game/session';
import { headingUpRotation, type MapViewData } from '../geometry/mapView';
import type { Point } from '../map/types';
import type { DriveSession } from '../scene/driveSession';
import { CarArrow, HudGlyph } from './icons';
import { Padlock, type AppId } from './tablet/icons';
import { COOLDOWN } from '../kamote/chase';
import { copArrowColors, drawCopArrow, drawHideout, drawRoute, drawSearchRing, drawStop, hideoutSpots, nearestSpot, MAP_ARROW, MAP_COLORS, QUIET_COP, QUIET_COP_NEAR, ROUTE_COLORS, toCanvas, type MapViewport } from './mapCanvas';
import { MapTiles } from './mapTiles';
import { RunHud } from './RunHud';
import { StreetSign } from './streetSign';

/** The apps beside the tablet button, and the key that opens each. */
const SHORTCUTS: [app: 'laladrop' | 'kamotecam' | 'showroom', name: string, key: string][] = [
  ['laladrop', 'LalaDrop', 'P'],
  ['kamotecam', 'KamoteCam', 'C'],
  ['showroom', 'the Showroom', 'B'],
];

/** Minimap: meters across, redraws per second; street sign: seconds between lookups (when it shows: streetSign.ts). */
const HUD = { minimapMeters: 300, minimapFps: 20, streetEvery: 0.25 };
/** The speed gauge: the speed that fills it (km/h), its arc (three quarters of the circle) and the whole circle (drawing units). */
const GAUGE = { max: 200, arc: 197.9, round: 263.9 };

export function Hud({
  session,
  view,
  streetAt,
  onMap,
  onTablet,
  locked,
  onEndRun,
  game,
  touch,
  active = true,
  reduceFlashing = false,
  debug = false,
  children,
}: {
  session: DriveSession;
  view: MapViewData;
  streetAt: (p: Point, raised?: boolean, heading?: number) => string | undefined;
  onMap: () => void;
  /** Picks up the tablet, which pauses the game: on its home screen, or straight on an app. */
  onTablet: (on: 'home' | AppId) => void;
  /** In a chase: the apps' buttons are locked (the tablet's isn't: it pauses the game). */
  locked: boolean;
  /** The X on a run's strip. */
  onEndRun: () => void;
  /** The run in play and the GPS route, drawn on the minimap. */
  game: GameSession;
  touch: boolean;
  /** Off while the game is paused or a menu or the big map covers it: the minimap and the street sign stop updating (no animation frames). */
  active?: boolean;
  /** On a device set to reduce motion: a chasing cop's arrow on the minimap stays one color. */
  reduceFlashing?: boolean;
  /** `?debug`: a chasing cop's route and what it's doing, on the minimap. */
  debug?: boolean;
  /** Extra HUD parts (the touch controls). */
  children?: ReactNode;
}) {
  const speedEl = useRef<HTMLElement>(null);
  const arcEl = useRef<SVGCircleElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [street, setStreet] = useState<{ name: string; shown: boolean }>({ name: '', shown: false });
  const tiles = useMemo(() => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    return new MapTiles(view, () => ({ buildings: true, minRoadPx: 2 * dpr }), 48);
  }, [view]);

  useEffect(() => {
    if (!active) return;
    const state = { frame: 0, kmh: -1, lastDraw: 0, lastStreet: 0, drawn: { x: NaN, y: 0, heading: 0, complete: false, version: -1 } };
    const sign = new StreetSign();
    const tick = (now: number) => {
      state.frame = requestAnimationFrame(tick);
      const car = session.car;
      if (!car.placed) return;
      const kmh = Math.round(Math.abs(car.speed) * 3.6);
      if (kmh !== state.kmh && speedEl.current && arcEl.current) {
        state.kmh = kmh;
        speedEl.current.textContent = String(kmh);
        // The arc's round end would still show as a dot at 0.
        arcEl.current.style.opacity = kmh > 0 ? '1' : '0';
        arcEl.current.setAttribute('stroke-dasharray', `${Math.min(1, kmh / GAUGE.max) * GAUGE.arc} ${GAUGE.round}`);
      }
      const t = now / 1000;
      if (t - state.lastStreet >= HUD.streetEvery) {
        state.lastStreet = t;
        if (sign.update(streetAt([car.x, car.y], car.height > 3, car.heading), t)) setStreet({ name: sign.name, shown: sign.shown });
      }
      if (t - state.lastDraw >= 1 / HUD.minimapFps) {
        state.lastDraw = t;
        // Only when the car has moved or turned enough to see, or tiles are still missing; always with cops about (they move and flash).
        const d = state.drawn;
        if (!d.complete || session.cops.size > 0 || d.version !== game.version || Math.hypot(car.x - d.x, car.y - d.y) > 0.25 || Math.abs(car.heading - d.heading) > 0.004) {
          Object.assign(d, { x: car.x, y: car.y, heading: car.heading, version: game.version, complete: drawMinimap(canvas.current, tiles, car, game, session.cops, t, reduceFlashing, debug) });
        }
      }
    };
    state.frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(state.frame);
  }, [session, tiles, streetAt, game, active, reduceFlashing, debug]);

  return (
    <div className="hud2">
      <div className={street.shown ? 'street' : 'street hidden'} aria-live="polite" style={{ '--n': street.name.length } as CSSProperties}>
        <i />
        <i />
        <div>
          <b>{street.name}</b>
        </div>
      </div>
      <div className="hud-top-right">
        {SHORTCUTS.map(([app, name, key]) => (
          <button key={app} type="button" disabled={locked} aria-label={locked ? `${name} (locked in a chase)` : `Open ${name} (pauses)`} onClick={() => onTablet(app)}>
            <HudGlyph name={app} />
            {locked && (
              <span className="hud-lock">
                <Padlock size={11} />
              </span>
            )}
            {!touch && <kbd>{key}</kbd>}
          </button>
        ))}
        <button type="button" aria-label="Open the tablet (pauses)" onClick={() => onTablet('home')}>
          <HudGlyph name="tablet" />
          {!touch && <kbd>ESC</kbd>}
        </button>
      </div>
      <RunHud game={game} onEndRun={onEndRun} />
      <button type="button" className="minimap" aria-label="Open the big map" onClick={onMap}>
        <canvas ref={canvas} />
        <CarArrow className="me" />
      </button>
      <div className="gauge" role="status" aria-label="Speed in km/h">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="38" fill="#12161c" />
          <g fill="none" strokeLinecap="round" transform="rotate(135 50 50)">
            <circle cx="50" cy="50" r="42" stroke="#ffffff" strokeOpacity="0.35" strokeDasharray={`${GAUGE.arc} ${GAUGE.round}`} />
            <circle ref={arcEl} cx="50" cy="50" r="42" stroke="#ff7d22" strokeDasharray={`0 ${GAUGE.round}`} />
          </g>
        </svg>
        <b ref={speedEl}>0</b>
        <small>km/h</small>
      </div>
      {children}
    </div>
  );
}

/**
 * One minimap frame: the map turned so the car points up, the GPS route and its stop, and
 * Kamote Mode's cops: the search ring where they lost the player, the hiding bays (while
 * they show: the nearest one pointed to when it's off the map), chasing cops flashing, the ones with their lights off in gray (patrols and
 * parked cops too, within `QUIET_COP_NEAR` m, so the player can see where the cops nearby are). False if some tiles weren't drawn yet.
 */
function drawMinimap(canvas: HTMLCanvasElement | null, tiles: MapTiles, car: { x: number; y: number; heading: number }, game: GameSession, cops: DriveSession['cops'], time: number, reduceFlashing: boolean, debug: boolean): boolean {
  if (!canvas) return false;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const [w, h] = [Math.round(canvas.clientWidth * dpr), Math.round(canvas.clientHeight * dpr)];
  if (!w || !h) return false;
  if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  const view: MapViewport = { center: [car.x, car.y], scale: w / HUD.minimapMeters, rotation: headingUpRotation(car.heading) };
  const complete = tiles.draw(ctx, view, MAP_COLORS.outside);
  const gps = game.gps;
  if (gps) {
    drawRoute(ctx, gps.route.points, gps.route.acc, gps.s, view, 4 * dpr);
    drawStop(ctx, gps.target, view, 6 * dpr, gps.kind === 'pickup' ? ROUTE_COLORS.pickup : ROUTE_COLORS.dropoff, 10 * dpr);
  } else if (game.run?.phase === 'intro' || game.run?.phase === 'countdown') drawStop(ctx, game.run.pickup, view, 6 * dpr, ROUTE_COLORS.pickup, 10 * dpr);
  const chase = game.chasing ? game.chase : null;
  if (chase?.cooling && chase.lastSeen) drawSearchRing(ctx, chase.lastSeen.p, COOLDOWN.ring, view, 2 * dpr);
  // The hiding bays while they show; an arrow at the rim toward the nearest when it's off the map.
  const spots = hideoutSpots(game);
  const nearest = nearestSpot(spots, [car.x, car.y]);
  for (const s of spots) drawHideout(ctx, s, view, 13 * dpr, 10 * dpr, s === nearest);
  // With ?debug, each cop's route, where it's steering for and what it's doing (its spot round the player and its mode, kamote/pursuit.ts), to tell what went wrong when one does something odd.
  if (debug && cops.size) {
    ctx.save();
    ctx.font = `bold ${10 * dpr}px sans-serif`;
    ctx.fillStyle = '#fff';
    let line = 0;
    for (const [id, cop] of cops) {
      if (cop.route && cop.route.length > 1) {
        const acc = [0];
        for (let i = 1; i < cop.route.length; i++) acc.push(acc[i - 1] + Math.hypot(cop.route[i][0] - cop.route[i - 1][0], cop.route[i][1] - cop.route[i - 1][1]));
        drawRoute(ctx, cop.route, acc, 0, view, 2 * dpr, '#7fd0ff');
      }
      // Where it's steering for: a yellow line from the cop to the point, and a dot.
      if (cop.aim) {
        const [ax, ay] = toCanvas(cop.aim, view, w, h);
        const [cx, cy] = toCanvas([cop.x, cop.y], view, w, h);
        ctx.strokeStyle = '#ffd400';
        ctx.lineWidth = 1.5 * dpr;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(ax, ay);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(ax, ay, 2.5 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = '#ffd400';
        ctx.fill();
        ctx.fillStyle = '#fff';
      }
      ctx.fillText(`${id}: ${cop.mode}${cop.seen ? ', sees you' : ''}`, 6 * dpr, h - 6 * dpr - line++ * 12 * dpr);
    }
    ctx.restore();
  }
  const size = w * MAP_ARROW.minimap;
  for (const cop of cops.values()) {
    if (cop.lights) drawCopArrow(ctx, [cop.x, cop.y], cop.heading, view, size, copArrowColors(time, reduceFlashing), size / 2);
    else if (Math.hypot(cop.x - car.x, cop.y - car.y) < QUIET_COP_NEAR) drawCopArrow(ctx, [cop.x, cop.y], cop.heading, view, size, QUIET_COP);
  }
  return complete;
}
