import { MapControls } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import { curbStart } from './car/curbSpot';
import { spotFromLink } from './car/spots';
import { carFromLink } from './game/cars';
import { GameSession } from './game/session';
import { mapViewData, streetNameLookup } from './geometry/mapView';
import { downloadShare, loadMap, type MapSource } from './map/loadMap';
import { BACKDROP, BACKDROP_PORTRAIT, LOADING_MAP, PORTRAIT_QUERY, backdropReady } from './ui/backdrop';
import type { MapData } from './map/types';
import { City } from './scene/City';
import { showHills } from './scene/hillShader';
import { Dressing } from './scene/Dressing';
import { Debris } from './scene/Debris';
import { DebrisStore } from './scene/breakaway';
import { propLists } from './geometry/dressing';
import { clearEntrances, decksOf, levelY } from './geometry/parkingDecks';
import { stallCars } from './car/parked';
import { propItem } from './scene/deckProps';
import { ParkedCars } from './scene/ParkedCars';
import { ParkedPoses } from './scene/parkedPoses';
import { roadblocksFor } from './geometry/roadblocks';
import { PALETTE, ROAD_Y, type CityMeshes } from './scene/cityGeometry';
import { initialGraphics, graphicsName, presetGraphics, presetOf, saveGraphics, settingsOf, type Graphics } from './scene/graphics';
import { capFrames, framePace } from './scene/frameCap';
import { alwaysRender, dprFor, QUALITIES, ResolutionPace, supportsReversedDepth, supportsWebgl, type Quality } from './scene/quality';
import { Sky } from './scene/Sky';
import { Sun } from './scene/Sun';
import { Surroundings } from './scene/Surroundings';
import { DayCycle } from './scene/DayCycle';
import { CityLights } from './scene/CityLights';
import { parseTime, type TimeSetting } from './scene/timeOfDay';
import { DriveSession } from './scene/driveSession';
import { BACK, loadProgress, STEP } from './ui/drive';
import { LoadScreen, MenuLoading } from './ui/LoadScreen';
import { Menu } from './ui/Menu';
import { AboutPage, SettingsPage } from './ui/MenuPanel';
import { EndRunPopup, Popup } from './ui/Popup';
import { loadDark, loadShowStats, loadTime, reducedMotion, saveDark, saveShowStats, saveTime } from './ui/prefs';
import type { SettingsState } from './ui/settingsRows';
import { useHeldSideways, useSideways, useUpright } from './ui/sideways';
import { TouchControls } from './ui/TouchControls';
import { nitroFor } from './car/nitro';
import { TripLoading } from './ui/TripLoading';
import { isSteady, STEADY_FRAMES, TRIP, type Trip } from './ui/trip';
import type { AppId } from './ui/tablet/icons';
import './ui/ui.css';
import './ui/menu.css';

// Drive mode and the physics engine load only when the player starts driving.
const loadDrive = () => import('./scene/Drive');
// The tablet (the pause screen and its apps) comes along with it, so opening it never waits.
const loadTablet = () => import('./ui/tablet/Tablet');
const Tablet = lazy(loadTablet);
// So do the results of the runs and the chases.
const loadResults = () => import('./ui/results/Results');
const Results = lazy(loadResults);
// And the driving HUD and the big map.
const loadHud = () => import('./ui/Hud').then((m) => ({ default: m.Hud }));
const Hud = lazy(loadHud);
const loadBigMap = () => import('./ui/BigMap').then((m) => ({ default: m.BigMap }));
const BigMap = lazy(loadBigMap);
// Kamote Mode's parking decks, drawn once the city is up (their meshes and textures are made on the spot).
const ParkingDecks = lazy(() => import('./scene/ParkingDecks'));
const Roadblocks = lazy(() => import('./scene/Roadblocks').then((m) => ({ default: m.Roadblocks })));
const C5Works = lazy(() => import('./scene/C5Works'));
const PerfReadout = lazy(() => import('./scene/PerfReadout'));
const Drive = lazy(loadDrive);

const PARAMS = new URLSearchParams(window.location.search);
/**
 * The debug map view (free camera, Enter drives from where it looks), for checking spots
 * from map QA's camera links: `?cam=...` or `?view=map`. Players get the menu.
 */
const MAP_VIEW = PARAMS.has('cam') || PARAMS.get('view') === 'map';
/** Frame rate, draw calls and triangles in a corner: `?debug` (and always in the map view), or turned on in Settings. */
const DEBUG = MAP_VIEW || PARAMS.has('debug');
/** `?perf`: what a frame spends its time on (scene/PerfReadout.tsx). */
const PERF = PARAMS.has('perf');
/** For testing the cars: `?drive=highway-sedan` (or another cop id) drives that cop, `?drive=mnl12` (or another player's car, by its number or its id) drives it without buying it, `?cops` parks all the cop cars behind the start. */
const DRIVE_CAR = carFromLink(PARAMS.get('drive'));
const COP_LINEUP = PARAMS.has('cops');
/** For testing: `?nitro` gives the player's car nitro (car/nitro.ts), `?nitro=2` and `?nitro=3` its stronger levels. Not on the old physics. */
const NITRO_LINK = PARAMS.has('oldphysics') ? null : PARAMS.get('nitro');
/** For testing: `?at=c5` starts on C5's service road by SM Aura, a little before the road works (car/spots.ts). */
const START_AT = PARAMS.get('at');
/** For testing: `?hills=0.5` halves the ground's hills, `?hills=0` is flat. */
const HILLS_SHARE = PARAMS.has('hills') ? Number(PARAMS.get('hills')) || 0 : 1;
/** For testing Kamote Mode's chase: `?chase` starts one a moment after driving starts (as Go live in KamoteCam does), `?chase=5` at that alert level. 0: none. */
const AUTO_CHASE = PARAMS.has('chase') ? Math.max(1, Number(PARAMS.get('chase')) || 1) : 0;
/** For testing: `?rain` rains from the start, `?rain=heavy` harder, `?rain=coming` with the clouds first (scene/weather.ts). */
const FORCED_RAIN = PARAMS.get('rain');
/** For testing and pictures: `?time=night` (or day, sunset, auto), whatever Settings says. */
const FORCED_TIME = PARAMS.has('time') ? parseTime(PARAMS.get('time')) : null;
/** Seconds of driving physics before the tablet is picked up by itself on the first drive: the car has landed and the camera has settled. */
const WELCOME_AFTER = 0.9;

/** How long the loading screen takes to clear off the drive, and the game to ease back (ms, menu.css `.load.leaving`, trip.css `.arriving`). */
const LOAD_FADE = 800;
/** How long the loading screen asks an upright phone to turn before it offers a way on (ms). */
const TURN_HELP = 8000;
/** The keys that open the tablet straight on an app while driving. */
const APP_KEYS: Record<string, AppId> = { KeyP: 'laladrop', KeyC: 'kamotecam', KeyB: 'showroom' };

/** A phone or tablet: touch controls, and the touch version of the help. */
const TOUCH = window.matchMedia?.('(pointer: coarse)').matches ?? false;
// Phones: 60 frames a second at most, whatever their screen can do (benchmarks aside).
if (TOUCH && !alwaysRender()) capFrames();

// Checked once: reversed depth if the GPU has it, otherwise a logarithmic depth buffer.
// `?depth=log` forces the logarithmic one, to see what phones without the extension see.
const REVERSED_DEPTH = PARAMS.get('depth') !== 'log' && supportsReversedDepth();
// Frames are drawn only when something changes (camera moves, shadows catch up), unless ?render=always.
const ALWAYS_RENDER = alwaysRender();

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; map: MapData; source: MapSource };

interface Perf {
  fps: number;
  calls: number;
  triangles: number;
  /** Nothing drawn for a while (on-demand rendering with nothing changing). */
  idle: boolean;
}

/** Runs `fn` after the browser has painted what's on screen now (two animation frames). */
function afterPaint(fn: () => void) {
  requestAnimationFrame(() => requestAnimationFrame(fn));
}

const LEGEND: [string, string][] = [
  ['Towers / commercial', PALETTE.commercial],
  ['Residential', PALETTE.residential],
  ['Schools / civic', PALETTE.civic],
  ['Parks', PALETTE.park],
  ['Scenery (not drivable)', PALETTE.scenery],
  ['Playable edge', PALETTE.playableEdge],
];

/**
 * Reports each drawn frame's renderer stats. The renderer's counters are reset by hand
 * at the start of each frame (automatic resets are off, see onCreated), so they add up
 * every pass, shadow map included, not just the last one.
 */
function FrameProbe({ onFrame }: { onFrame: (calls: number, triangles: number) => void }) {
  // Runs before the frame renders: what's in the counters is the whole previous frame.
  useFrame(({ gl }) => {
    onFrame(gl.info.render.calls, gl.info.render.triangles);
    gl.info.reset();
  });
  return null;
}

/** The performance factor, kept outside React: changing it doesn't redraw the app. */
interface HeldFactor {
  factor: number;
}

/**
 * Adaptive resolution: averages the frame rate over runs of 30 consecutive frames and
 * nudges the performance factor (see quality.ts `ResolutionPace`). Gaps between frames (idle,
 * on-demand rendering) are skipped, so not drawing doesn't look like being slow. The canvas
 * takes its new size here, in the same frame it's drawn again: changed between two frames, it
 * could show empty (black) for one, and the whole app was gone through again for it.
 */
function AdaptiveResolution({ held, range, active }: { held: HeldFactor; range: [number, number]; active: boolean }) {
  const run = useRef({ frames: 0, time: 0, warm: 0 });
  const pace = useMemo(() => new ResolutionPace(), []);
  const get = useThree((s) => s.get);
  useFrame((_, delta) => {
    const r = run.current;
    // Only while frames run back to back (not the odd frame drawn while paused), and not the
    // first few after starting again (shaders, the shadow map and tiles catching up).
    if (!active || delta > 0.1) {
      Object.assign(r, { frames: 0, time: 0, warm: RESUME_WARMUP });
      return;
    }
    if (r.warm > 0) {
      r.warm--;
      return;
    }
    r.frames++;
    r.time += delta;
    if (r.frames >= 30) {
      const next = pace.next(held.factor, r.frames / r.time, r.time, framePace.work);
      r.frames = 0;
      r.time = 0;
      if (next === held.factor) return;
      held.factor = next;
      get().setDpr(dprFor(range, next, window.devicePixelRatio || 1));
    }
  });
  return null;
}

/** Calls `onSteady` once the game draws evenly again after the car was put somewhere new (under a trip's loading screen). */
function WhenSteady({ onSteady }: { onSteady: () => void }) {
  const frames = useRef<number[]>([]);
  const done = useRef(false);
  useFrame((_, delta) => {
    if (done.current) return;
    frames.current.push(delta);
    if (frames.current.length > STEADY_FRAMES) frames.current.shift();
    if (!isSteady(frames.current)) return;
    done.current = true;
    onSteady();
  });
  return null;
}

/** Frames skipped by the resolution's frame rate count after driving resumes (the first ones after closing the map or a menu run slow while the GPU catches up, and mustn't lower the resolution). */
const RESUME_WARMUP = 45;

/**
 * When the drive starts again after a pause (the tablet, the big map, a result), the
 * clock forgets the paused time: the next frame's step would otherwise span the whole
 * pause, and the physics would run up to half a second of steps in one frame to catch up
 * (a hitch, and the car and traffic jumping forward).
 */
function ResumeClock({ running }: { running: boolean }) {
  const clock = useThree((s) => s.clock);
  // A layout effect: done in the same commit that starts the frame loop again, so no frame can come first.
  useLayoutEffect(() => {
    if (running) clock.getDelta();
  }, [running, clock]);
  return null;
}

/**
 * No right-click menu over the game (it offered to save or copy the 3D view as an image),
 * except on links, so they can still be opened in a new tab.
 */
function noContextMenu(e: MouseEvent) {
  if (!(e.target instanceof Element && e.target.closest('a'))) e.preventDefault();
}

/** Starts the camera south-east of the playable area, looking at its center. */
function initialView(map: MapData) {
  const ring = map.playable;
  const b = map.bounds;
  let cx = (b.minX + b.maxX) / 2;
  let cy = (b.minY + b.maxY) / 2;
  if (ring?.length) {
    cx = ring.reduce((s, p) => s + p[0], 0) / ring.length;
    cy = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  }
  let target: [number, number, number] = [cx, 0, -cy];
  let position: [number, number, number] = [cx + 700, 1100, -cy + 1500];
  // Debug / screenshot helper: ?cam=x,y,z,tx,ty,tz (three.js coordinates; six plain numbers within 20 km, or it's ignored)
  const cam = new URLSearchParams(window.location.search).get('cam')?.split(',').map(Number);
  if (cam?.length === 6 && cam.every((n) => Number.isFinite(n) && Math.abs(n) < 20000)) {
    position = [cam[0], cam[1], cam[2]];
    target = [cam[3], cam[4], cam[5]];
  }
  return { target, position };
}

const fmt = (n: number) => n.toLocaleString('en-US');

type Screen = 'menu' | 'map' | 'drive';
type Panel = 'settings' | 'about' | null;

export default function App() {
  const [state, setState] = useState<State>({ status: 'loading' });
  // The map is downloaded when PLAY is pressed, not behind the menu (the debug map view needs it at once). Each try counts one up.
  const [attempt, setAttempt] = useState(MAP_VIEW ? 1 : 0);
  const [downloaded, setDownloaded] = useState(0);
  const [perf, setPerf] = useState<Perf | null>(null);
  const [built, setBuilt] = useState<CityMeshes | null>(null);
  const onBuilt = useCallback((m: CityMeshes) => setBuilt(m), []);
  // The city is built only after the loading screen has shown "Building ...": the build blocks the page.
  const [buildNow, setBuildNow] = useState(false);
  // Where moved parked cars and roadblock pieces are: written by the physics while driving, read by the renderer.
  const [poses] = useState(() => new ParkedPoses());
  const [blockPoses] = useState(() => new ParkedPoses());
  // The same for street furniture knocked over or broken, and the debris of what broke.
  const [knockPoses] = useState(() => new ParkedPoses());
  const [breakPoses] = useState(() => new ParkedPoses());
  // And what can be knocked over in the parking decks, and the cars in their stalls.
  const [deckPropPoses] = useState(() => new ParkedPoses());
  const [stallPoses] = useState(() => new ParkedPoses());
  const [roofPoses] = useState(() => new ParkedPoses());
  const [debris] = useState(() => new DebrisStore());
  const [session] = useState(() => new DriveSession());
  // What Settings shows, and what's drawn: changes are drawn when Settings closes, since most of them build the city again.
  const [graphics, setGraphics] = useState<Graphics>(initialGraphics);
  const [drawn, setDrawn] = useState(graphics);
  const [showStats, setShowStats] = useState(loadShowStats);
  const statsOn = DEBUG || showStats;
  const pickStats = (on: boolean) => {
    saveShowStats(on);
    setShowStats(on);
  };
  // Steady lights instead of flashing ones, where the device asks for reduced motion.
  const [reduceFlashing] = useState(reducedMotion);
  const [dark, setDark] = useState(loadDark);
  const pickDark = (on: boolean) => {
    saveDark(on);
    setDark(on);
  };
  const [time, setTime] = useState<TimeSetting>(loadTime);
  const pickTime = (t: TimeSetting) => {
    saveTime(t);
    setTime(t);
  };
  const settings = useMemo(() => settingsOf(drawn), [drawn]);
  // Performance factor: 1 = full resolution for the tier, lower when FPS drops (`AdaptiveResolution` changes it without redrawing the app).
  const [resolution] = useState<HeldFactor>(() => ({ factor: 1 }));
  const dpr = dprFor(settings.dpr, resolution.factor, window.devicePixelRatio || 1);
  const pickGraphics = (g: Graphics) => {
    saveGraphics(g);
    setGraphics(g);
  };
  /** The debug map view's switch: drawn at once. */
  const pickPreset = (q: Quality) => {
    const g = presetGraphics(q);
    pickGraphics(g);
    resolution.factor = 1;
    setDrawn(g);
  };

  // Frame times and the latest stats, written every frame, read twice a second for the overlay.
  const frames = useRef<{ times: number[]; calls: number; triangles: number }>({ times: [], calls: 0, triangles: 0 });
  const onFrame = useCallback((calls: number, triangles: number) => {
    const f = frames.current;
    const now = performance.now();
    f.times.push(now);
    while (f.times.length && now - f.times[0] > 1000) f.times.shift();
    f.calls = calls;
    f.triangles = triangles;
  }, []);
  useEffect(() => {
    if (!statsOn) return;
    const timer = window.setInterval(() => {
      const f = frames.current;
      if (f.calls === 0) return;
      const now = performance.now();
      const recent = f.times.filter((t) => now - t <= 1000);
      // With on-demand rendering the frame rate means nothing while nothing moves: say so.
      const idle = !ALWAYS_RENDER && (f.times.length === 0 || now - f.times[f.times.length - 1] > 1500);
      setPerf({ fps: recent.length, calls: f.calls, triangles: f.triangles, idle });
    }, 500);
    return () => window.clearInterval(timer);
  }, [statsOn]);

  useEffect(() => {
    if (attempt === 0) return;
    let stale = false;
    loadMap((done, bytes) => {
      if (!stale) setDownloaded(downloadShare(done, bytes));
    })
      .then(({ map, source }) => {
        if (stale) return;
        // Kamote Mode: nothing in the way of the parking decks' entrances.
        showHills(map.hills, HILLS_SHARE);
        setState({ status: 'ready', map: clearEntrances(map), source });
        if (source === 'sample') console.warn('Sample data. Run `npm run pipeline` for the real map.');
        // The loading screen first: the build keeps the page too busy to paint for a while.
        void backdropReady(LOADING_MAP).then(() => afterPaint(() => setBuildNow(true)));
      })
      .catch((err: Error) => {
        if (stale) return;
        console.error(err);
        setState({ status: 'error', message: err.message });
      });
    return () => {
      stale = true;
    };
  }, [attempt]);
  const tryLoading = useCallback(() => {
    setDownloaded(0);
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  }, []);

  const ready = state.status === 'ready';
  const map = state.status === 'ready' ? state.map : null;
  const cityReady = ready && built !== null;
  const needsMap = attempt === 0 || state.status === 'error';

  // Screens: the menu (or the debug map view), and driving with its loading screen, tablet and big map.
  const [screen, setScreen] = useState<Screen>(MAP_VIEW ? 'map' : 'menu');
  const [panel, setPanel] = useState<Panel>(null);
  // A page (Settings, How it's built) fading out.
  const [panelOut, setPanelOut] = useState(false);
  const closePanel = useCallback(() => setPanelOut(true), []);
  useEffect(() => {
    if (!panelOut) return;
    const t = setTimeout(() => {
      setPanel(null);
      setPanelOut(false);
      if (drawn === graphics) return;
      resolution.factor = 1;
      setDrawn(graphics);
    }, 150);
    return () => clearTimeout(t);
  }, [panelOut, drawn, graphics, resolution]);
  // `waiting`: all loaded, the loading screen asks to continue. `leaving`: it's fading off the drive. `again`: the city was already up when PLAY was pressed.
  const [drive, setDrive] = useState({ step: STEP.engine as number, mounted: false, waiting: false, leaving: false, loaderShown: false, again: false });
  // What stopped PLAY: the browser has no WebGL, or the drive's own code didn't download.
  const [noWebgl, setNoWebgl] = useState(false);
  const [driveFailed, setDriveFailed] = useState(false);
  // The tablet: up (the game is paused), on its lock and home screens, or straight on an app (the HUD's icons, and How To Play the first time).
  const [tablet, setTablet] = useState<'home' | AppId | null>(null);
  // A drive it started, with its loading screen up; `covered` once that hides the game. `n` counts them, so the two loading screens take turns.
  const [trip, setTrip] = useState<(Trip & { n: number; covered: boolean }) | null>(null);
  const trips = useRef(0);
  const [bigMap, setBigMap] = useState(false);
  // The X on a run's strip was pressed: the game waits while a popup asks.
  const [askEnd, setAskEnd] = useState(false);
  // The GPU dropped the page's WebGL context (a driver reset, or the phone reclaiming memory from a background tab):
  // three.js restores it when the browser allows, and until then a card says so instead of a frozen picture.
  const [gpuLost, setGpuLost] = useState(false);
  // The modes and the progress kept between visits (game/session.ts). The game is read through small snapshots, so
  // the run's clock ticking doesn't re-render the whole app.
  // Kamote Mode's violations show as toasts when they count (a cop saw it, a run, the cops alerted); with ?debug, all of them.
  const [game] = useState(() => Object.assign(new GameSession(), { allToasts: DEBUG }));
  const runPhase = useSyncExternalStore(game.subscribe, () => game.run?.phase ?? null);
  const chasePhase = useSyncExternalStore(game.subscribe, () => game.chase?.phase ?? null);
  const playerCar = useSyncExternalStore(game.subscribe, () => game.save.car);
  const nitro = nitroFor(DRIVE_CAR ?? playerCar, NITRO_LINK);
  // A wreck is shown in slow motion before its result.
  const wreck = useSyncExternalStore(game.subscribe, () => game.crash?.hit ?? false);
  const chaseEnded = chasePhase !== null && chasePhase !== 'chasing';
  const chaseOver = chaseEnded && !wreck;
  const [welcomeDue, setWelcomeDue] = useState(false);
  const driving = screen === 'drive';
  const loading = driving && drive.step < STEP.done;
  // A run's intro is its trip's loading screen: it holds the car (game.holding) but keeps the physics running, so the car settles at the pickup under it.
  const runCard = runPhase === 'intro' || runPhase === 'done' || runPhase === 'failed';
  const holdPhysics = loading || drive.waiting || gpuLost || bigMap || askEnd || tablet !== null || trip?.covered === false || (runCard && runPhase !== 'intro') || chaseOver;
  // ?chase: a chase a moment after the car is on the road (once).
  const autoChase = useRef(AUTO_CHASE);
  useEffect(() => {
    if (!autoChase.current || !driving || holdPhysics) return;
    const t = setTimeout(() => {
      if (session.car.placed && game.startChase(autoChase.current)) autoChase.current = 0;
    }, 1500);
    return () => clearTimeout(t);
  }, [driving, holdPhysics, game, session]);

  const start = useMemo(() => (map ? (spotFromLink(map, START_AT) ?? curbStart(map)) : null), [map]);
  useEffect(() => {
    if (map) game.setMap(map);
    game.setTeleport((pose) => session.requestTeleport(pose));
  }, [map, game, session]);
  const viewData = useMemo(() => (map ? mapViewData(map) : null), [map]);
  const streetAt = useMemo(() => (map ? streetNameLookup(map) : null), [map]);
  const roadblocks = useMemo(() => (map ? roadblocksFor(map, ROAD_Y) : null), [map]);
  const props = useMemo(() => (map?.dressing ? propLists(map.dressing) : null), [map]);
  const moved = useMemo(() => (props ? { knock: knockPoses, broke: breakPoses, knockOf: props.knockOf, breakOf: props.breakOf } : undefined), [props, knockPoses, breakPoses]);
  // What the drive shares with the renderer, made once (a new object on every render would re-render the drive's physics on every pause and map toggle).
  const driveRoadblocks = useMemo(() => (roadblocks ? { loose: roadblocks.loose, poses: blockPoses } : undefined), [roadblocks, blockPoses]);
  const driveProps = useMemo(() => (props ? { knock: props.knock, broke: props.broke, knockPoses, breakPoses, debris } : undefined), [props, knockPoses, breakPoses, debris]);
  // Kamote Mode's parking decks: the cars in their stalls, and what can be knocked over there.
  const decks = useMemo(() => (map ? decksOf(map) : []), [map]);
  // The cars under the decks (lit by the parking's lights), and the ones on the open top decks.
  const deckCars = useMemo(() => stallCars(decks.flatMap((d) => d.cars.filter((c) => c.y < levelY(d.top) - 0.01))), [decks]);
  const roofCars = useMemo(() => stallCars(decks.flatMap((d) => d.cars.filter((c) => c.y >= levelY(d.top) - 0.01))), [decks]);
  const driveStalls = useMemo(
    () => [
      { cars: deckCars, poses: stallPoses },
      { cars: roofCars, poses: roofPoses },
    ].filter((s) => s.cars.length > 0),
    [deckCars, roofCars, stallPoses, roofPoses],
  );
  const driveDeckProps = useMemo(() => (decks.length ? { items: decks.flatMap((d) => d.props).map(propItem), poses: deckPropPoses } : undefined), [decks, deckPropPoses]);

  const startDriving = useCallback(() => {
    // A focused button would be pressed again by the space bar (the handbrake).
    (document.activeElement as HTMLElement | null)?.blur();
    const webgl = supportsWebgl();
    setNoWebgl(!webgl);
    if (!webgl) return;
    Object.assign(session.car, { placed: false, speed: 0 });
    session.releaseTouch();
    setPanel(null);
    setTablet(null);
    setBigMap(false);
    setDriveFailed(false);
    setDrive({ step: STEP.engine, mounted: false, waiting: false, leaving: false, loaderShown: true, again: cityReady });
    setScreen('drive');
    if (needsMap) tryLoading();
  }, [session, cityReady, needsMap, tryLoading]);

  // Once the city is up: the loading screen painted first, then the physics engine's chunk,
  // then the collisions (built when Drive mounts), then the car.
  useEffect(() => {
    if (!driving || drive.step !== STEP.engine || !cityReady) return;
    let stale = false;
    void backdropReady(LOADING_MAP)
      .then(() => new Promise<void>((r) => afterPaint(r)))
      .then(() => Promise.all([loadDrive(), loadTablet(), loadResults(), loadHud(), loadBigMap()]))
      .then(() => {
        if (stale) return;
        setDrive((d) => ({ ...d, step: STEP.solid }));
        afterPaint(() => setDrive((d) => ({ ...d, mounted: true })));
      })
      .catch((err: unknown) => {
        if (stale) return;
        console.error(err);
        setDriveFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [driving, drive.step, cityReady]);

  const leaveDriving = useCallback(() => {
    session.releaseTouch();
    game.abandon();
    game.endChase();
    game.park(false);
    setTrip(null);
    setTablet(null);
    setWelcomeDue(false);
    setBigMap(false);
    setPanel(null);
    setDriveFailed(false);
    setDrive((d) => ({ ...d, mounted: false, loaderShown: false, waiting: false, leaving: false }));
    setScreen(MAP_VIEW ? 'map' : 'menu');
  }, [session, game]);

  // Back to the main menu from the tablet: a loading screen covers the drive, which is put away under it.
  const [toMenu, setToMenu] = useState<'in' | 'out' | null>(null);
  const goToMenu = useCallback(() => setToMenu('in'), []);
  useEffect(() => {
    if (toMenu !== 'in') return;
    let stale = false;
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    void wait(BACK.cover)
      .then(() => {
        if (!stale) leaveDriving();
        return Promise.all([wait(BACK.run), backdropReady(window.matchMedia(PORTRAIT_QUERY).matches ? BACKDROP_PORTRAIT : BACKDROP)]);
      })
      .then(() => {
        if (!stale) setToMenu('out');
      });
    return () => {
      stale = true;
    };
  }, [toMenu, leaveDriving]);
  useEffect(() => {
    if (toMenu !== 'out') return;
    const t = setTimeout(() => setToMenu(null), BACK.fade);
    return () => clearTimeout(t);
  }, [toMenu]);

  // The car is placed once its first frame has run. The loading screen then waits for a key, a
  // click or a tap, which an upright phone gets once it's turned; the game keeps drawing under it, so its first
  // slow frames aren't seen. On the very first drive the tablet is picked up once the car has landed.
  useEffect(() => {
    if (!driving || drive.step !== STEP.solid || !drive.mounted) return;
    let frame = 0;
    const watch = () => {
      if (session.car.placed) {
        // LalaDrop's routes, worked out here so its first opening doesn't wait for them.
        for (const r of game.runs) game.plan(r.id);
        setDrive((d) => ({ ...d, step: STEP.done, waiting: !MAP_VIEW, loaderShown: !MAP_VIEW }));
        if (!game.save.seenWelcome) setWelcomeDue(true);
        return;
      }
      frame = requestAnimationFrame(watch);
    };
    frame = requestAnimationFrame(watch);
    return () => cancelAnimationFrame(frame);
  }, [driving, drive.step, drive.mounted, session, game]);

  // The first time: the tablet on How To Play, after the car has had WELCOME_AFTER of running physics to land and settle.
  useEffect(() => {
    if (!welcomeDue || !driving || loading || drive.waiting) return;
    let frame = 0;
    let ran = 0;
    let last = performance.now();
    const watch = (now: number) => {
      ran += Math.min(0.1, (now - last) / 1000);
      last = now;
      if (ran >= WELCOME_AFTER) {
        setWelcomeDue(false);
        setTablet('guide');
        return;
      }
      frame = requestAnimationFrame(watch);
    };
    frame = requestAnimationFrame(watch);
    return () => cancelAnimationFrame(frame);
  }, [welcomeDue, driving, loading, drive.waiting]);

  // A phone or tablet has to be sideways before it can continue: the page wider than tall, or, with rotation
  // lock on, the device felt to be turned (the loading screen is then drawn turned too).
  const upright = useUpright();
  const held = useHeldSideways(TOUCH && (drive.waiting || drive.leaving));
  const mustTurn = TOUCH && upright && !held;
  // Still upright after a while: rotation lock where the turn can't be felt. A way on is offered then.
  const [stuck, setStuck] = useState(false);
  const turning = drive.waiting && mustTurn;
  useEffect(() => {
    if (!turning) return;
    const t = setTimeout(() => setStuck(true), TURN_HELP);
    return () => {
      clearTimeout(t);
      setStuck(false);
    };
  }, [turning]);
  const startPlaying = useCallback(() => {
    if (mustTurn && !stuck) return;
    // Started while the page is upright, the drive is drawn turned: the loading screen goes at once instead of fading over it.
    setDrive((d) => (d.waiting ? { ...d, waiting: false, leaving: !mustTurn, loaderShown: !mustTurn } : d));
  }, [mustTurn, stuck]);
  useEffect(() => {
    if (!drive.leaving) return;
    const t = setTimeout(() => setDrive((d) => ({ ...d, leaving: false, loaderShown: false })), LOAD_FADE);
    return () => clearTimeout(t);
  }, [drive.leaving]);

  // Graphics changed in the tablet's Settings are drawn once it's down: the car goes back where it was on the new canvas.
  const closeTablet = useCallback(() => {
    setTablet(null);
    if (!game.save.seenWelcome) game.updateSave((v) => ({ ...v, seenWelcome: true }));
    if (drawn === graphics) return;
    const { x, y, heading, height } = session.car;
    session.requestTeleport({ p: [x, y], heading, z: height });
    resolution.factor = 1;
    setDrawn(graphics);
  }, [game, session, drawn, graphics, resolution]);

  // A trip from the tablet: its loading screen covers the game (which stands still meanwhile), the car is moved
  // under it (held still), and once the game draws evenly there the screen leaves and the game comes back. The
  // leaving only sets classes: a render of the whole app would cost a frame right as the game shows again.
  const startTrip = useCallback((t: Trip) => setTrip({ ...t, n: trips.current++, covered: false }), []);
  const tripId = trip?.n;
  const tripRun = trip?.run;
  const app = useRef<HTMLDivElement>(null);
  const tripScreen = useRef<HTMLDivElement>(null);
  const onSteady = useRef<() => void>(() => undefined);
  const tripSteady = useCallback(() => onSteady.current(), []);
  useEffect(() => {
    if (tripId === undefined) return;
    const [root, started] = [app.current, performance.now()];
    const timers: ReturnType<typeof setTimeout>[] = [];
    const after = (ms: number, fn: () => void) => void timers.push(setTimeout(fn, ms));
    let left = false;
    const leave = () => {
      if (left) return;
      left = true;
      tripScreen.current?.classList.add('leaving');
      after(TRIP.arrive, () => root?.classList.add('arriving'));
      after(TRIP.done, () => {
        game.park(false);
        setTrip(null);
        game.begin();
      });
    };
    onSteady.current = () => after(Math.max(0, TRIP.leave - (performance.now() - started)), leave);
    game.park(true);
    after(TRIP.covered, () => {
      if (tripRun) game.teleportStart(tripRun);
      else game.toGarage();
      setTrip((v) => v && { ...v, covered: true });
    });
    after(TRIP.latest, leave);
    return () => {
      timers.forEach(clearTimeout);
      root?.classList.remove('arriving');
      game.park(false);
    };
  }, [tripId, tripRun, game]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (screen === 'map' && e.code === 'Enter' && cityReady) return startDriving();
      if (!driving) {
        if (e.code === 'Escape') closePanel();
        return;
      }
      const shortcut = e.ctrlKey || e.metaKey || e.altKey || e.repeat;
      // The loading screen, the tablet and the results handle their own keys.
      if (tablet || trip || askEnd || runCard || chaseEnded || loading || drive.waiting || toMenu) return;
      if (e.code === 'Escape') {
        if (bigMap) setBigMap(false);
        else setTablet('home');
      } else if (e.code === 'KeyM') setBigMap((m) => !m);
      else if (APP_KEYS[e.code] && !shortcut) {
        setBigMap(false);
        setTablet(APP_KEYS[e.code]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [screen, driving, loading, drive.waiting, toMenu, tablet, trip, askEnd, runCard, chaseEnded, bigMap, closePanel, cityReady, startDriving]);

  // Leaving the tab (another app, the home screen) while driving pauses the game, so the tablet is up
  // when you come back instead of catching up on the time away.
  useEffect(() => {
    if (!driving || loading || drive.waiting) return;
    const away = () => {
      if (document.hidden && !askEnd) setTablet((t) => t ?? 'home');
    };
    document.addEventListener('visibilitychange', away);
    return () => document.removeEventListener('visibilitychange', away);
  }, [driving, loading, drive.waiting, askEnd]);

  // The city and everything standing in it, made once per map, quality and build: pausing,
  // opening the map or a menu re-renders the app, and none of this needs to follow.
  const mapView = screen === 'map';
  const world = useMemo(
    () => (
      <>
        {map && buildNow && <City map={map} onBuilt={onBuilt} propsDistance={settings.propsDistance} treeDistance={settings.treeDistance} treeModels={settings.treeModels} detail={settings.works} showEdgeOutline={mapView} />}
        {map?.terrain && buildNow && (
          <Suspense fallback={null}>
            <C5Works map={map} detail={settings.works} />
          </Suspense>
        )}
        {map && built && <Surroundings map={map} density={settings.filler} />}
        {roadblocks && built && <Roadblocks props={roadblocks.props} loose={roadblocks.loose} poses={blockPoses} far={settings.parkedFar} shadows={settings.shadowMap > 0} />}
        {map?.dressing && built && (
          <Suspense fallback={null}>
            <Dressing pieces={map.dressing} near={settings.dressingNear} mid={settings.dressingMid} far={settings.dressingFar} shadows={settings.shadowMap > 0} moved={moved} />
            <Debris store={debris} />
            <CityLights pieces={map.dressing} moved={moved} />
          </Suspense>
        )}
        {map?.parked && built && (
          <Suspense fallback={null}>
            <ParkedCars cars={map.parked} near={settings.parkedNear} far={settings.parkedFar} poses={poses} shadows={settings.shadowMap > 0} />
          </Suspense>
        )}
        {map && decks.length > 0 && built && (
          <Suspense fallback={null}>
            <ParkingDecks map={map} game={game} props={deckPropPoses} shadows={settings.shadowMap > 0} />
            <ParkedCars cars={deckCars} near={settings.parkedNear} far={settings.parkedFar} poses={stallPoses} shadows={settings.shadowMap > 0} indoor />
            <ParkedCars cars={roofCars} near={settings.parkedNear} far={settings.parkedFar} poses={roofPoses} shadows={settings.shadowMap > 0} />
          </Suspense>
        )}
      </>
    ),
    [map, buildNow, onBuilt, settings, mapView, built, roadblocks, blockPoses, moved, debris, poses, decks, deckCars, roofCars, game, deckPropPoses, stallPoses, roofPoses],
  );

  // Phones held upright: the drive is drawn turned a quarter (it's played sideways); the main menu and the loading screen stay upright.
  const sideways = useSideways(driving && (!drive.loaderShown || held) && TOUCH);
  const settingsState: SettingsState = { graphics, onGraphics: pickGraphics, dark, onDark: pickDark, stats: showStats, onStats: pickStats, time, onTime: pickTime };
  const progress = loadProgress({ downloaded, counts: map ? { buildings: map.buildings.length, roads: map.roads.length } : undefined, built: built !== null, step: drive.step, again: drive.again });
  const view = map ? initialView(map) : null;
  const stats = map?.stats ?? null;
  const estimated = map ? map.buildings.filter((b) => b.hSrc === 'estimate').length : 0;

  return (
    <div ref={app} className={`app${TOUCH ? ' touch' : ''}${drive.leaving ? ' arriving' : ''}${chaseOver ? ' stamped' : ''}${wreck ? ' wrecked' : ''}`} style={sideways} onContextMenu={noContextMenu}>
      {view && (
        <Canvas
          // A new canvas per quality: shadows and buffers are set up once, at creation.
          key={JSON.stringify(drawn)}
          camera={{ position: view.position, fov: 50, near: 0.1, far: 12000 }}
          // Driving draws every frame; otherwise only when something changes.
          frameloop={ALWAYS_RENDER || (driving && !gpuLost && tablet === null && !bigMap && !askEnd && trip?.covered !== false) ? 'always' : 'demand'}
          gl={{ reversedDepthBuffer: REVERSED_DEPTH, logarithmicDepthBuffer: !REVERSED_DEPTH, antialias: settings.msaa }}
          // PCF, not the default soft PCF: sharper and cheaper; the light is low-poly anyway.
          shadows={settings.shadowMap > 0 ? 'percentage' : false}
          dpr={dpr}
          // Measured without CSS transforms, so the sideways phone layout keeps the right shape.
          resize={{ offsetSize: true }}
          onCreated={({ gl }) => {
            gl.info.autoReset = false; // PerfProbe resets once per frame, so stats cover every pass
            // three.js already asks the browser to keep the context restorable; this just shows it and pauses the drive.
            // A canvas replaced by a new one (changed graphics settings) gives up its context too: that's no loss.
            gl.domElement.addEventListener('webglcontextlost', () => {
              if (gl.domElement.isConnected) setGpuLost(true);
            });
            gl.domElement.addEventListener('webglcontextrestored', () => setGpuLost(false));
          }}
        >
          {/* The haze is the look's own (scene/look.ts); this turns it on for every material. */}
          <fog attach="fog" args={['#000000']} />
          <DayCycle setting={FORCED_TIME ?? time} running={driving && !holdPhysics} rain={FORCED_RAIN} flashes={!reduceFlashing} />
          {/* Lower the resolution when the frame rate drops, raise it again with headroom (not during a trip: the new size would hitch as the game comes back). */}
          <AdaptiveResolution held={resolution} range={settings.dpr} active={ALWAYS_RENDER || (driving && !holdPhysics && trip === null)} />
          {trip?.covered && <WhenSteady key={trip.n} onSteady={tripSteady} />}
          <ResumeClock running={driving && !holdPhysics} />
          <Sky clouds={settings.clouds} />
          <Sun shadowMap={settings.shadowMap} shadowEvery={settings.shadowEvery} />
          {/*
            The map controls only take input in the debug map view. While driving they stay (their
            target follows the car, which the sun's shadows and the prop distances use), with their
            limits opened up so their per-frame update leaves the chase camera alone.
          */}
          <MapControls
            makeDefault
            target={view.target}
            enabled={screen === 'map'}
            enableDamping={!driving}
            maxPolarAngle={driving ? Math.PI : Math.PI / 2.15}
            minDistance={driving ? 0 : 40}
            maxDistance={6000}
            dampingFactor={0.12}
          />
          {world}
          <Suspense fallback={null}>
            {driving && drive.mounted && map && (
              <Drive
                map={map}
                parked={poses}
                stalls={driveStalls}
                deckProps={driveDeckProps}
                speedBlur={settings.speedBlur}
                fullRain={settings.clouds}
                roadblocks={driveRoadblocks}
                props={driveProps}
                start={MAP_VIEW ? undefined : start}
                session={session}
                paused={holdPhysics}
                game={game}
                traffic={MAP_VIEW ? 0 : settings.traffic}
                trafficNear={settings.trafficNear}
                copsNear={settings.copsNear}
                signalsNear={settings.dressingMid}
                car={DRIVE_CAR}
                playerCar={playerCar}
                nitro={nitro}
                lineup={COP_LINEUP}
                reduceFlashing={reduceFlashing}
                shades={settings.shadowMap > 0}
              />
            )}
          </Suspense>
          {PERF && driving && (
            <Suspense fallback={null}>
              <PerfReadout session={session} />
            </Suspense>
          )}
          <FrameProbe onFrame={onFrame} />
        </Canvas>
      )}

      {screen === 'map' && (
        <div className="hud">
          <h1>
            Drive Thru MNL <span>No Traffic Edition?</span>
          </h1>
          {state.status === 'loading' && <p>Loading map...</p>}
          {state.status === 'error' && <p className="warn">{state.message}</p>}
          {state.status === 'ready' && stats && (
            <>
              {state.source === 'sample' && (
                <p className="warn">
                  Sample data. Run <code>npm run pipeline</code> for the real map.
                </p>
              )}
              <p className="stats">
                {stats.clip ? `${fmt(stats.clip.playableBuildings)} buildings + ${fmt(stats.clip.sceneryBuildings)} scenery` : `${fmt(stats.buildings)} buildings`}, {fmt(stats.roads)} roads
                <br />
                {fmt(estimated)} of {fmt(stats.buildings)} heights estimated (no OSM height tag)
              </p>
              <ul className="legend">
                {LEGEND.map(([label, color]) => (
                  <li key={label}>
                    <i style={{ background: color }} />
                    {label}
                  </li>
                ))}
              </ul>
              <p className="hint">Map view (debug). Drag to pan, right-drag to rotate, scroll to zoom</p>
              <div className="drive">
                <button type="button" className="primary" onClick={startDriving} disabled={!cityReady}>
                  Drive here (Enter)
                </button>
              </div>
              <div className="quality" role="group" aria-label="Graphics quality">
                Quality
                {QUALITIES.map((q) => (
                  <button key={q} type="button" className={q === presetOf(graphics) ? 'on' : ''} onClick={() => pickPreset(q)}>
                    {q}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {screen === 'menu' && (
        <Menu touch={TOUCH} quality={graphicsName(graphics)} onPlay={startDriving} onSettings={() => setPanel('settings')} onAbout={() => setPanel('about')} />
      )}

      {driving && viewData && streetAt && drive.step === STEP.done && !drive.waiting && (
        <Suspense fallback={null}>
          <Hud session={session} view={viewData} streetAt={streetAt} onMap={() => setBigMap(true)} onTablet={setTablet} onEndRun={() => setAskEnd(true)} game={game} touch={TOUCH} active={!holdPhysics} reduceFlashing={reduceFlashing} debug={DEBUG} nitro={nitro !== null}>
            {TOUCH && !tablet && !trip && !bigMap && !askEnd && !runCard && !chaseEnded && <TouchControls session={session} onReset={() => session.requestReset()} nitro={nitro ? session.nitro : null} />}
          </Hud>
        </Suspense>
      )}

      {driving && drive.loaderShown && (
        <LoadScreen
          done={progress.done}
          text={progress.text}
          ready={drive.waiting || drive.leaving}
          turn={turning ? (stuck ? 'help' : 'ask') : null}
          leaving={drive.leaving}
          touch={TOUCH}
          onGo={startPlaying}
        />
      )}

      {/* Mounted once the drive has started, then only shown and hidden (opening it while driving mustn't cost frames). */}
      {driving && viewData && drive.step === STEP.done && (
        <Suspense fallback={null}>
          <BigMap view={viewData} session={session} game={game} touch={TOUCH} open={bigMap} district={map?.district} reduceFlashing={reduceFlashing} onClose={() => setBigMap(false)} />
        </Suspense>
      )}

      {driving && (runPhase === 'done' || runPhase === 'failed' || chaseOver) && (
        <Suspense fallback={null}>
          <Results game={game} onAgain={startTrip} />
        </Suspense>
      )}

      {driving && askEnd && (
        <EndRunPopup
          onEnd={() => {
            game.abandon();
            setAskEnd(false);
          }}
          onStay={() => setAskEnd(false)}
        />
      )}

      {driving && tablet && viewData && (
        <Suspense fallback={null}>
          <Tablet game={game} view={viewData} touch={TOUCH} start={tablet} settings={settingsState} onClose={closeTablet} onTrip={startTrip} onQuit={goToMenu} />
        </Suspense>
      )}
      {driving && trip && <TripLoading key={trip.n} trip={trip} look={trip.n % 2 === 0 ? 'lines' : 'wipe'} ref={tripScreen} />}

      {toMenu && <MenuLoading leaving={toMenu === 'out'} />}

      {panel === 'settings' && (
        <SettingsPage settings={settingsState} closing={panelOut} onClose={closePanel} />
      )}
      {panel === 'about' && <AboutPage closing={panelOut} onClose={closePanel} />}

      {driving && state.status === 'error' && <Popup kind="load" onGo={tryLoading} onBack={leaveDriving} />}
      {/* A browser can remember that a script didn't download, so this one starts the page over. */}
      {driving && driveFailed && <Popup kind="load" onGo={() => window.location.reload()} onBack={leaveDriving} />}
      {screen === 'menu' && noWebgl && <Popup kind="webgl" onGo={startDriving} onBack={() => setNoWebgl(false)} />}

      {gpuLost && (
        <div className="overlay gpu-lost" role="alertdialog" aria-modal="true" aria-label="Graphics reset">
          <div className="sign sheet small">
            <div className="face">
              <div className="sheet-head">
                <h2>GRAPHICS RESET</h2>
              </div>
              <p>The browser reset the graphics, which can happen after a driver hiccup or a long time in the background. It usually comes back by itself in a moment; if it doesn't, reload. Your wallet and cars are saved.</p>
              <div className="go">
                <button type="button" className="chip on" onClick={() => window.location.reload()}>
                  RELOAD
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {statsOn && perf && (DEBUG || driving) && (
        <div className={screen === 'map' ? 'perf' : 'perf debug'}>
          {perf.idle ? 'idle (draws only when something changes)' : `${perf.fps.toFixed(0)} fps`} · {perf.calls} draw calls · {fmt(perf.triangles)} tris
          {built && ` · built in ${built.ms.toFixed(0)} ms`}
        </div>
      )}

      {screen !== 'menu' && !drive.loaderShown && (
        <a className="attribution" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          ©&nbsp;OpenStreetMap contributors
        </a>
      )}
    </div>
  );
}
