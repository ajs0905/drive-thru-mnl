/**
 * What's going on, on the HUD, at the middle of the top: one bar, the street's sign hanging
 * under it, then the notes.
 *
 * - On a cargo run the bar has the drop-off, the violations against how many alert the cops,
 *   the clock against the time to beat, the cargo, and a button to end the run. What a crash cost pops under it ("-12% CARGO").
 * - In a chase it has its time, the alert level, how many cops are after the player, and how
 *   it's going: BUSTED while a cop sees the player, EVADE while losing them, COOLDOWN while they search.
 * - Notes drop in and go: COPS ALERTED after a run with violations (with the time left
 *   to lay low), a new alert level, an ambush ahead, a disabled cop car, and the violations
 *   that count (what each adds to the alert level, or the time it adds to laying low).
 *
 * And a faint red tint while a cop sees the player, the countdown, GO! and CHECKPOINT over the road.
 *
 * Re-renders only when the game session says something changed (a few times a second while
 * a run or a chase is on).
 */
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import type { RunState } from '../game/run';
import type { GameSession } from '../game/session';
import { heatFill, TOP_LEVEL, type ChaseState } from '../kamote/chase';
import { LAY_LOW } from '../kamote/layLow';
import { clock, sentence } from './format';
import { Close, CopCar } from './icons';
import { preloadResults } from './results/preload';
import { TypeIcon } from './tablet/icons';
import './hud.css';

/** Seconds of COPS ALERTED that the rule under it shows for, and the most notes at once. */
const LAY_LOW_HINT = 6;
const MOST_NOTES = 2;
/** The alert level's bars: one for each level but the last. The manhunt isn't there until it starts. */
const LEVELS = Array.from({ length: TOP_LEVEL - 1 }, (_, i) => i + 1);

type Color = 'orange' | 'red' | 'green';

function Note({ color, tag, role = 'status', children }: { color: Color; tag: string; role?: 'status' | 'alert'; children?: ReactNode }) {
  return (
    <div className="note" role={role}>
      <span>
        <b className={color}>{tag}</b>
        {children}
      </span>
    </div>
  );
}

/** How a chase is going. */
function barOf(chase: ChaseState): { kind: string; label: string; fill: number } {
  if (chase.seen) return { kind: 'busted', label: 'BUSTED', fill: chase.bust };
  if (chase.cooling) return { kind: 'cooldown', label: 'COOLDOWN', fill: chase.cooldown };
  return { kind: 'evade', label: 'EVADE', fill: chase.evade };
}

/** A chase's bar. It stays as it was under the stamp when the chase ends. */
function ChaseBar({ game, chase }: { game: GameSession; chase: ChaseState }) {
  // The result's pictures and font, so the stamp comes down whole.
  useEffect(preloadResults, []);
  const units = game.units.active.length;
  const now = barOf(chase);
  return (
    <div className={`bar chase ${now.kind}`} role="status" aria-label={`${chase.level === TOP_LEVEL ? 'Manhunt' : `Alert level ${chase.level}`}, ${units} ${units === 1 ? 'unit' : 'units'}, ${now.label} ${Math.round(now.fill * 100)}%`}>
      <span className="bar-tag">
        <b>LIVE</b>
        <b>{clock(chase.time)}</b>
      </span>
      {chase.level === TOP_LEVEL ? (
        // In place of the level and its bars.
        <span className="bar-alert manhunt">
          <b>MANHUNT</b>
        </span>
      ) : (
        <span className="bar-alert">
          <b>{`ALERT ${chase.level}`}</b>
          {/* The levels reached are full; the next one fills with the heat toward it. */}
          <span className="bar-levels">
            {LEVELS.map((n) => (
              <i key={n}>
                <i style={{ transform: `scaleX(${n <= chase.level ? 1 : n === chase.level + 1 ? heatFill(chase).toFixed(3) : 0})` }} />
              </i>
            ))}
          </span>
        </span>
      )}
      <span className="bar-cops">
        <CopCar />
        <b>
          <em key={units} className={game.unitsChange > 0 ? 'up' : game.unitsChange < 0 ? 'down' : ''}>
            {units}
          </em>
        </b>
      </span>
      <span className="bar-now">
        <b>{now.label}</b>
      </span>
      <i className="bar-fill">
        <i style={{ transform: `scaleX(${now.fill.toFixed(3)})` }} />
      </i>
    </div>
  );
}

/** A run's bar. Its X asks whether to end the run (a popup, App.tsx). */
function RunBar({ game, run, onEnd }: { game: GameSession; run: RunState; onEnd: () => void }) {
  const broke = game.runViolations;
  return (
    <>
      <div className="bar run">
        <span className="bar-tag">
          <TypeIcon type={run.def.type} size={16} />
        </span>
        <span className="bar-place">
          <b>{game.place(run.def.to)?.name}</b>
          <small className={broke >= LAY_LOW.from ? 'low' : ''}>Violations {broke < LAY_LOW.from ? `${broke}/${LAY_LOW.from}` : broke}</small>
        </span>
        <span className={run.time > run.target ? 'bar-time low' : 'bar-time'}>
          <b>{clock(run.time)}</b>
          <small>/ {clock(run.target)}</small>
        </span>
        <span className={run.integrity < 35 ? 'bar-cargo low' : 'bar-cargo'} aria-label={`Cargo ${Math.round(run.integrity)}%`}>
          <b>{Math.round(run.integrity)}%</b>
        </span>
        {/* Never focused: the space bar (the handbrake) would press it again. */}
        <button type="button" className="bar-end" aria-label="End the run" title="End the run" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={onEnd}>
          <Close color="#4b5866" />
        </button>
        <i className={run.integrity < 35 ? 'bar-fill low' : 'bar-fill'}>
          <i style={{ transform: `scaleX(${(run.integrity / 100).toFixed(3)})` }} />
        </i>
      </div>
      {game.cargoHit && (
        <b className="cargo-hit" key={game.cargoHit.key}>
          -{game.cargoHit.lost}% CARGO
        </b>
      )}
    </>
  );
}

export function RunHud({ game, onEndRun, signShown, children }: { game: GameSession; onEndRun: () => void; signShown: boolean; /** The street's sign. */ children: ReactNode }) {
  useSyncExternalStore(game.subscribe, game.getVersion);
  const run = game.run;
  const chase = game.chase;
  const layLow = chase ? null : game.layLow;
  const going = run && (run.phase === 'countdown' || run.phase === 'running') ? run : null;
  const notes: ReactNode[] = [];
  if (game.chasing && chase) {
    if (game.alertUp)
      notes.push(
        <Note key={`level${game.alertUp.level}`} color={game.alertUp.level === TOP_LEVEL ? 'red' : 'orange'} tag={game.alertUp.level === TOP_LEVEL ? 'MANHUNT' : `ALERT LEVEL ${game.alertUp.level}`} role="alert">
          {game.alertUp.level === TOP_LEVEL ? 'Every unit is after you' : 'More cops responding'}
        </Note>,
      );
    if (chase.seen && game.clock < game.ambushUntil)
      notes.push(
        // Level 5's wrecks the car head on: what to do about it, not just that it's there.
        <Note key="ambush" color="red" tag={chase.level === TOP_LEVEL ? 'RAMMER AHEAD' : 'AMBUSH AHEAD'} role="alert">
          {chase.level === TOP_LEVEL ? 'Swerve or get totaled' : 'Watch out'}
        </Note>,
      );
    if (game.clock < game.disabledUntil)
      notes.push(
        <Note key="disabled" color="green" tag="UNIT DISABLED" />,
      );
  }
  if (!chase || game.chasing)
    for (const t of [...game.toasts].reverse())
      notes.push(
        <Note key={t.key} color="red" tag={t.note ?? (game.chasing ? `+${t.points}` : 'VIOLATION')}>
          {sentence(t.text)}
        </Note>,
      );
  const count = run?.phase === 'countdown' ? Math.ceil(run.countdown) : 0;
  return (
    <>
      {chase && <div className={game.chasing && chase.seen ? 'chase-tint seen' : 'chase-tint'} aria-hidden="true" />}
      <div className={chase || going ? 'hud-top with-bar' : 'hud-top'}>
        {chase ? <ChaseBar game={game} chase={chase} /> : going && <RunBar game={game} run={going} onEnd={onEndRun} />}
        <div className="hang">
          {children}
          <div className={signShown ? 'notes under-sign' : 'notes'}>
            {layLow && (
              <div className="note" role="status">
                <span>
                  <b className="orange">COPS ALERTED</b>
                  Lay low near {layLow.near}
                </span>
                {layLow.total - layLow.left < LAY_LOW_HINT && <small>Don't break any traffic rules till it clears</small>}
                <i>
                  <i style={{ transform: `scaleX(${(layLow.left / layLow.total).toFixed(3)})` }} />
                </i>
              </div>
            )}
            {notes.slice(0, MOST_NOTES)}
          </div>
        </div>
      </div>
      {count > 0 ? (
        <div className="flash count" key={count}>
          <b>{count}</b>
        </div>
      ) : (
        game.flash && (
          <div className={game.flash.text === 'GO!' ? 'flash go' : 'flash'} key={game.flash.text + game.flash.until}>
            <b>{game.flash.text}</b>
          </div>
        )
      )}
    </>
  );
}
