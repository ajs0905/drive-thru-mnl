/**
 * The test track (`?lab`): a dev page to try the new car physics before it goes into the
 * game (Rapier with our car model). Pick a car, 60 or 120 Hz, the drive layout, a setup,
 * drift mode (kept for later) and a few sliders; drive with the keyboard or the touch controls; jump round the track; call a
 * cop in for a head-on, a PIT or a lean in. Its own lazy chunk: the game never loads it.
 */
import { Canvas } from '@react-three/fiber';
import { Suspense, useEffect, useRef, useState } from 'react';
import { KEY_BINDINGS } from '../car/controls';
import { CARS as CARS_FOR_SALE } from '../game/cars';
import { CAR_OPTIONS, type CarOptions, type Setup, type Tweaks } from '../physics/car';
import type { DriveLayout } from '../physics/handling';
import { TouchControls } from '../ui/TouchControls';
import { LabScene } from './LabScene';
import { DEFAULT_SETTINGS, LabSession, type CopKind, type CopMove, type LabSettings } from './session';
import type { Spot } from './track';
import './lab.css';

const TOUCH = window.matchMedia?.('(pointer: coarse)').matches ?? false;

const CARS: [string, string][] = [
  ...CARS_FOR_SALE.map((c): [string, string] => [c.id, c.name]),
  ['patrol-sedan', 'Patrol Sedan'],
  ['heavy-suv', 'Heavy SUV'],
];
const LAYOUTS: ['car' | DriveLayout, string][] = [
  ['car', 'As it comes'],
  ['fwd', 'Front'],
  ['rwd', 'Rear'],
  ['awd', 'All'],
];
const SETUPS: [Setup, string][] = [
  ['grip', 'Grip'],
  ['balanced', 'Balanced'],
  ['drift', 'Drift'],
];
const SLIDERS: [keyof Tweaks, string][] = [
  ['grip', 'Grip'],
  ['power', 'Power'],
  ['steer', 'Steering'],
  ['driftHelp', 'Drift help'],
  ['assists', 'Assists'],
];

interface Engines {
  R: typeof import('@dimforge/rapier3d-compat').default;
}

async function loadRapier() {
  const R = (await import('@dimforge/rapier3d-compat')).default;
  await R.init();
  return R;
}

function Seg<T extends string | number>({ value, options, onChange, disabled }: { value: T; options: [T, string][]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div className={`lab-seg${disabled ? ' off' : ''}`}>
      {options.map(([v, label]) => (
        <button key={String(v)} type="button" className={v === value ? 'on' : ''} disabled={disabled} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export default function Lab() {
  const [settings, setSettings] = useState<LabSettings>(DEFAULT_SETTINGS);
  const [options, setOptions] = useState<CarOptions>({ ...CAR_OPTIONS });
  const [engines, setEngines] = useState<Engines | null>(null);
  const [session, setSession] = useState<LabSession | null>(null);
  const [panel, setPanel] = useState(!TOUCH);
  const [upright, setUpright] = useState(false);
  const [, tick] = useState(0);
  const last = useRef<Spot>({ name: 'Start', p: { x: 0, y: 0, z: 0 }, yaw: 0 });
  const [resetTrack, setResetTrack] = useState(0);

  // The physics engine.
  useEffect(() => {
    let alive = true;
    loadRapier().then((R) => alive && setEngines({ R }));
    return () => {
      alive = false;
    };
  }, []);

  // A new run whenever the car, rate, layout or cop changes: the car starts where it was.
  useEffect(() => {
    if (!engines) return;
    const s = new LabSession(settings, engines, last.current);
    setSession(s);
    return () => {
      const p = s.player.body.position();
      const q = s.player.body.rotation();
      last.current = { name: 'Here', p: { x: p.x, y: 0, z: p.z }, yaw: Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)) };
      setSession(null);
      s.dispose();
    };
  }, [engines, settings, resetTrack]);

  // The sliders and switches apply at once.
  useEffect(() => {
    session?.setOptions(options);
  }, [session, options]);

  // Keyboard.
  useEffect(() => {
    if (!session) return;
    const down = (e: KeyboardEvent) => {
      const k = KEY_BINDINGS[e.code];
      if (k) {
        session.keys[k] = true;
        e.preventDefault();
      }
      if (e.code === 'KeyR' && !e.repeat) session.resetCar();
    };
    const up = (e: KeyboardEvent) => {
      const k = KEY_BINDINGS[e.code];
      if (k) session.keys[k] = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [session]);

  // The readouts, a few times a second; an upright phone is asked to turn.
  useEffect(() => {
    const id = setInterval(() => {
      tick((n) => n + 1);
      setUpright(TOUCH && window.innerHeight > window.innerWidth);
    }, 120);
    return () => clearInterval(id);
  }, []);

  const set = (patch: Partial<LabSettings>) => setSettings((s) => ({ ...s, ...patch }));
  const loading = !engines ? 'Loading the physics' : '';
  const live = session && !session.ended ? session : null;
  const t = live?.player.telemetry();
  const r = live?.readouts;
  const wheels = live?.player.wheels() ?? [];
  const deg = t ? Math.round((Math.abs(t.slip) * 180) / Math.PI) : 0;

  return (
    <div className={`app lab${TOUCH ? ' touch' : ''}`} onContextMenu={(e) => e.preventDefault()}>
      <Canvas dpr={[1, 1.5]} camera={{ fov: 50, near: 0.1, far: 1500, position: [0, 3, -7] }}>
        <Suspense fallback={null}>{session && <LabScene key={session.id} session={session} />}</Suspense>
      </Canvas>

      {t && r && (
        <div className="lab-read">
          <div className="lab-speed">
            <b>{Math.round(Math.abs(t.speed) * 3.6)}</b> km/h <span>{t.gear < 0 ? 'R' : t.gear === 0 ? 'N' : t.gear}</span>
          </div>
          <div className="lab-rpm">
            <i style={{ width: `${Math.min(100, (t.rpm / (session!.player.handling.engine.red || 1)) * 100)}%` }} />
          </div>
          <div>
            Slide {deg}°{t.drifting && <em> DRIFT</em>}
          </div>
          <div>
            Side {(Math.abs(t.accel.left) / 9.81).toFixed(2)} g, peak {r.peakG.toFixed(2)} g
          </div>
          <div>0 to 100: {r.zeroTo100 ? `${r.zeroTo100.toFixed(1)} s` : '-'}</div>
          <div>100 to 0: {r.brake100 ? `${r.brake100.toFixed(1)} m` : '-'}</div>
          <div>Top: {Math.round(r.top)} km/h</div>
          <div className="lab-wheels">
            {wheels.map((w, i) => (
              <i key={i} className={!w.contact ? 'air' : w.use > 1.2 ? 'slide' : w.use > 0.85 ? 'edge' : ''} style={{ height: `${Math.min(100, (w.load / 7000) * 100)}%` }} />
            ))}
          </div>
          <div className="lab-dim">Physics {r.physicsMs.toFixed(2)} ms</div>
        </div>
      )}

      <button type="button" className="lab-toggle" onClick={() => setPanel((p) => !p)}>
        {panel ? 'Close' : 'Setup'}
      </button>

      {panel && (
        <div className="lab-panel">
          <h2>Test track</h2>
          <label>Car</label>
          <Seg value={settings.car} options={CARS} onChange={(car) => set({ car })} />
          <label>Physics rate</label>
          <Seg value={settings.hz} options={[[60, '60 Hz'], [120, '120 Hz']]} onChange={(hz) => set({ hz })} />
          <label>Drive</label>
          <Seg value={settings.layout} options={LAYOUTS} onChange={(layout) => set({ layout })} />
          <label>Setup</label>
          <Seg value={options.setup} options={SETUPS} onChange={(setup) => setOptions((o) => ({ ...o, setup }))} />
          <label>Drift mode (for later)</label>
          <Seg value={options.driftMode ? 'on' : 'off'} options={[['off', 'Off: drifts lose speed'], ['on', 'On: the gas keeps it']]} onChange={(m) => setOptions((o) => ({ ...o, driftMode: m === 'on' }))} />
          {SLIDERS.map(([k, label]) => (
            <div key={k} className="lab-slider">
              <span>{label}</span>
              <input type="range" min={0.5} max={1.5} step={0.05} value={options.tweaks[k]} onChange={(e) => setOptions((o) => ({ ...o, tweaks: { ...o.tweaks, [k]: Number(e.target.value) } }))} />
              <b>{options.tweaks[k].toFixed(2)}</b>
            </div>
          ))}
          <label>Go to</label>
          <div className="lab-seg multi">
            {session?.track.spots.map((s) => (
              <button key={s.name} type="button" onClick={() => session.jumpTo(s)}>
                {s.name}
              </button>
            ))}
          </div>
          <label>Cop</label>
          <Seg value={settings.cop} options={[['patrol-sedan', 'Patrol Sedan'], ['heavy-suv', 'Heavy SUV']] as [CopKind, string][]} onChange={(cop) => set({ cop })} />
          <div className="lab-seg multi">
            {([['headon', 'Head-on'], ['pit', 'PIT'], ['lean', 'Lean in']] as [CopMove, string][]).map(([m, label]) => (
              <button key={m} type="button" onClick={() => session?.callCop(m)}>
                {label}
              </button>
            ))}
          </div>
          <div className="lab-seg multi">
            <button type="button" onClick={() => session?.resetCar()}>
              Reset car
            </button>
            <button type="button" onClick={() => setResetTrack((n) => n + 1)}>
              Reset track
            </button>
            <button type="button" onClick={() => session?.clearReadouts()}>
              Clear readouts
            </button>
          </div>
          <p className="lab-dim">W A S D or the arrows to drive, Space for the handbrake, R to reset, L to look back.</p>
        </div>
      )}

      {TOUCH && session && !panel && <TouchControls session={session} onReset={() => session.resetCar()} />}
      {loading && <div className="lab-cover">{loading}</div>}
      {upright && <div className="lab-cover">Turn your phone sideways</div>}
    </div>
  );
}
