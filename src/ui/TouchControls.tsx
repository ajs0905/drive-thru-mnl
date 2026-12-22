/**
 * On-screen controls for touch screens, laid out for a phone held sideways: steering on the
 * left, reset, brake and gas on the right, look back above the gas and the handbrake over
 * that and the speedometer. The
 * tablet and its apps are the HUD's, at the top right. Each button holds its control while a finger is on it (several at once), writing to the drive
 * session the car reads every physics step.
 */
import { useEffect, type ReactNode } from 'react';
import type { DriveKeys } from '../car/controls';
import type { DriveSession } from '../scene/driveSession';
import { Chevron, Handbrake, LookBack, Reset } from './icons';

/** What the controls write to: the drive's session, or the test track's (lab/session.ts). */
export type TouchTarget = Pick<DriveSession, 'setTouch' | 'releaseTouch'>;

export function TouchControls({ session, onReset }: { session: TouchTarget; /** Puts the car back on the road. */ onReset: () => void }) {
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
      </div>
      <div className="pedals">
        <button type="button" className="pad round small" aria-label="Reset the car" onClick={onReset}>
          <Reset />
          RESET
        </button>
        <Hold session={session} control="down" label="Brake" className="brake">
          <Lines n={3} />
          BRAKE
        </Hold>
        <Hold session={session} control="up" label="Gas" className="gas">
          <Lines n={5} />
          GAS
        </Hold>
        <Hold session={session} control="lookBack" label="Look back" className="round small look">
          <LookBack />
          BACK
        </Hold>
        <Hold session={session} control="handbrake" label="Handbrake" className="round small hand">
          <Handbrake size={26} />
        </Hold>
      </div>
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
