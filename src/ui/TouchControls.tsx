/**
 * On-screen controls for touch screens, laid out for a phone held sideways: steering on the
 * left with look back over it, brake and gas on the right with the handbrake over the brake,
 * nitro over the gas on a car that has it, and reset under the buttons at the top right (the tablet and its apps, which are the HUD's). Each button holds its control while a finger is on it (several at once), writing to the drive
 * session the car reads every physics step.
 */
import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react';
import type { DriveKeys } from '../car/controls';
import type { DriveSession } from '../scene/driveSession';
import { Bottle, Chevron, Handbrake, LookBack, Reset } from './icons';

/** What the controls write to: the drive's session, or the test track's (lab/session.ts). */
export type TouchTarget = Pick<DriveSession, 'setTouch' | 'releaseTouch'>;

export function TouchControls({
  session,
  onReset,
  nitro = null,
}: {
  session: TouchTarget;
  /** Puts the car back on the road. */
  onReset: () => void;
  /** The car's nitro, if it has any: the NITRO button, over the gas. */
  nitro?: DriveSession['nitro'] | null;
}) {
  // Let go of everything when the controls go away (pause, big map, leaving).
  useEffect(() => {
    const release = () => session.releaseTouch();
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('blur', release);
      release();
    };
  }, [session]);

  return (
    <div className="touch-controls" onContextMenu={(e) => e.preventDefault()}>
      <div className="steer">
        <Hold session={session} control="left" label="Steer left" className="round">
          <Chevron dir="left" />
        </Hold>
        <Hold session={session} control="right" label="Steer right" className="round">
          <Chevron dir="right" />
        </Hold>
        <Hold session={session} control="lookBack" label="Look back" className="round look">
          <LookBack size={24} />
          BACK
        </Hold>
      </div>
      <div className="pedals">
        <Hold session={session} control="down" label="Brake" className="brake">
          <Lines n={3} />
          BRAKE
        </Hold>
        <GasPads session={session} nitro={nitro} />
        <Hold session={session} control="handbrake" label="Handbrake" className="round hand">
          <Handbrake size={26} />
        </Hold>
      </div>
      <button type="button" className={nitro ? 'pad round reset nitro-on' : 'pad round reset'} aria-label="Reset the car" onClick={onReset}>
        <Reset size={15} />
        RESET
      </button>
    </div>
  );
}

/** A button that holds one control while pressed. */
function Hold({ session, control, label, className, children }: { session: TouchTarget; control: keyof DriveKeys; label: string; className: string; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`pad ${className}`}
      aria-label={label}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.classList.add('down');
        session.setTouch(control, true);
      }}
      onPointerUp={(e) => {
        e.currentTarget.classList.remove('down');
        session.setTouch(control, false);
      }}
      onPointerCancel={(e) => {
        e.currentTarget.classList.remove('down');
        session.setTouch(control, false);
      }}
    >
      {children}
    </button>
  );
}

/**
 * The gas, and NITRO over it on a car that has it. They work as one: the thumb slides up from
 * GAS onto NITRO and back without lifting, and on NITRO the gas stays down.
 */
function GasPads({ session, nitro }: { session: TouchTarget; nitro: DriveSession['nitro'] | null }) {
  const gas = useRef<HTMLButtonElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const ring = useRef<SVGCircleElement>(null);
  /** The fingers down, and whether each is on NITRO. */
  const fingers = useRef(new Map<number, boolean>());

  // The tank round the button, written straight into it.
  useEffect(() => {
    if (!nitro) return;
    const was = { frame: 0, tank: -1, state: '' };
    const tick = () => {
      was.frame = requestAnimationFrame(tick);
      const tank = Math.round(nitro.tank * 100);
      if (tank !== was.tank) ring.current?.setAttribute('stroke-dasharray', `${(was.tank = tank)} 200`);
      const state = nitro.burning ? 'burning' : nitro.ready ? '' : 'low';
      if (state !== was.state && button.current) button.current.dataset.state = was.state = state;
    };
    was.frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(was.frame);
  }, [nitro]);

  const press = () => {
    const held = [...fingers.current.values()];
    const boost = held.includes(true);
    session.setTouch('up', held.length > 0);
    session.setTouch('nitro', boost);
    gas.current?.classList.toggle('down', held.includes(false));
    button.current?.classList.toggle('down', boost);
  };
  const move = (e: PointerEvent, start = false) => {
    if (!start && !fingers.current.has(e.pointerId)) return;
    const [g, n] = [gas.current, button.current].map((el) => el?.getBoundingClientRect());
    // Up to the button's edge is still the gas; sliding off to the side keeps what it was.
    const on = n && e.clientY < n.bottom && e.clientY > n.top - SLIDE && e.clientX > n.left - SLIDE ? true : g && e.clientY > g.top ? false : (fingers.current.get(e.pointerId) ?? false);
    if (!start && fingers.current.get(e.pointerId) === on) return;
    fingers.current.set(e.pointerId, on);
    press();
  };
  const release = (e: PointerEvent) => {
    if (fingers.current.delete(e.pointerId)) press();
  };
  const hold = {
    onPointerDown: (e: PointerEvent) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      move(e, true);
    },
    onPointerMove: (e: PointerEvent) => move(e),
    onPointerUp: release,
    onPointerCancel: release,
  };
  return (
    <>
      <button ref={gas} type="button" className="pad gas" aria-label="Gas" {...hold}>
        <Lines n={5} />
        GAS
      </button>
      {nitro && (
        <button ref={button} type="button" className="pad round nitro" aria-label="Nitro" {...hold}>
          <svg viewBox="0 0 74 74" fill="none" strokeWidth={5} aria-hidden="true">
            <circle cx="37" cy="37" r="34.5" stroke="rgba(255, 255, 255, 0.4)" />
            <circle ref={ring} className="tank" cx="37" cy="37" r="34.5" pathLength={100} strokeDasharray="100 200" transform="rotate(-90 37 37)" />
          </svg>
          <Bottle />
          NITRO
        </button>
      )}
    </>
  );
}
/** How far past NITRO's edge a thumb still holds it (px). */
const SLIDE = 26;

/** The grip lines on a pedal. */
function Lines({ n }: { n: number }) {
  return (
    <span className="lines" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}
