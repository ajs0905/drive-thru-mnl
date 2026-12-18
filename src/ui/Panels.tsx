/** The pause menu, on a sign-style sheet (ui.css, "sheet"). */
export function PauseMenu({
  run,
  runName,
  onResume,
  onReset,
  onCheckpoint,
  onAbandon,
  onModes,
  onHelp,
  onSettings,
  onQuit,
  touch,
}: {
  /** The run in play's phase, if one is, and what it's called (for the header). */
  run: string | null;
  runName?: string;
  onResume: () => void;
  onReset: () => void;
  onCheckpoint: () => void;
  onAbandon: () => void;
  onModes: () => void;
  onHelp: () => void;
  onSettings: () => void;
  onQuit: () => void;
  touch: boolean;
}) {
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Paused">
      <div className="sign sheet">
        <div className="face">
          <div className="sheet-head">
            <h2>PAUSED</h2>
            {run && runName && <span className="note">On a run: {runName}</span>}
          </div>
          <div className="sheet-body pause-body">
            <button type="button" className="resume" onClick={onResume} autoFocus>
              <svg width="40" height="40" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M8 5.5v13l10.5-6.5z" fill="#0b6b3a" />
              </svg>
              RESUME
              {!touch && <small>ESC</small>}
            </button>
            <div className="actions">
              {run === 'running' && (
                <button type="button" className="chip" onClick={onCheckpoint}>
                  BACK TO LAST CHECKPOINT
                </button>
              )}
              {run && (
                <button type="button" className="chip" onClick={onAbandon}>
                  ABANDON RUN
                </button>
              )}
              <button type="button" className="chip" onClick={onReset}>
                RESET CAR
              </button>
              <button type="button" className="chip" onClick={onModes}>
                MODES / CARS
              </button>
              <button type="button" className="chip" onClick={onHelp}>
                HOW TO PLAY
              </button>
              <button type="button" className="chip" onClick={onSettings}>
                SETTINGS
              </button>
              <button type="button" className="chip wide" onClick={onQuit}>
                BACK TO MAIN MENU
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
