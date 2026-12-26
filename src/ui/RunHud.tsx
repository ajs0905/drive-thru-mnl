/**
 * What's going on, on the HUD. In the middle of the top, under the street's sign:
 *
 * - A cargo run's strip: the drop-off, the clock against the time to beat, the cargo, the
 *   violations against how many alert the cops, and a button to end the run. What a crash cost pops under it ("-12% CARGO").
 * - Notes that drop in and go: COPS ALERTED after a run with violations (with the time left
 *   to lay low), a new alert level, an ambush ahead, a disabled cop car, and the violations
 *   that count (what each adds to the alert level, or the time it adds to laying low).
 *
 * In a chase, the LIVE card (its time, the alert level, how many cops are after the player) by the
 * minimap on a phone and at the top left on a computer; one bar at the bottom, BUSTED while
 * a cop sees the player, EVADE while losing them, COOLDOWN while they search; and a faint
 * red tint while a cop sees the player. And the countdown, GO! and CHECKPOINT over the road.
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
/** The LIVE card's bars: one for each alert level but the last. The manhunt isn't on the card until it starts. */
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

/** The bottom bar of a chase. */
function barOf(chase: ChaseState): { kind: string; label: string; fill: number } {
  if (chase.seen) return { kind: 'busted', label: 'BUSTED', fill: chase.bust };
  if (chase.cooling) return { kind: 'cooldown', label: 'COOLDOWN', fill: chase.cooldown };
  return { kind: 'evade', label: 'EVADE', fill: chase.evade };
}

/** The LIVE card and the bar. They stay as they were under the stamp when the chase ends. */
function ChaseHud({ game, chase }: { game: GameSession; chase: ChaseState }) {
  // The result's pictures and font, so the stamp comes down whole.
  useEffect(preloadResults, []);
  const units = game.units.active.length;
  const bar = barOf(chase);
  return (
    <>
      <div className={game.chasing && chase.seen ? 'chase-tint seen' : 'chase-tint'} aria-hidden="true" />
      <div className="live" role="status" aria-label={`${chase.level === TOP_LEVEL ? 'Manhunt' : `Alert level ${chase.level}`}, ${units} ${units === 1 ? 'unit' : 'units'}`}>
        <div className="live-top">
          <i />
          <b className="caps">LIVE</b>
          <span className="caps">{clock(chase.time)}</span>
        </div>
        {chase.level === TOP_LEVEL ? (
          // In place of the level and its bars.
          <b className="live-manhunt">MANHUNT</b>
        ) : (
          <>
            <b>{`ALERT ${chase.level}`}</b>
            {/* The levels reached are full; the next one fills with the heat toward it. */}
            <div className="live-bars">
              {LEVELS.map((n) => (
                <i key={n}>
                  <i style={{ transform: `scaleX(${n <= chase.level ? 1 : n === chase.level + 1 ? heatFill(chase).toFixed(3) : 0})` }} />
                </i>
              ))}
            </div>
          </>
        )}
        <div className="live-cops">
          <CopCar />
          <em key={units} className={game.unitsChange > 0 ? 'up' : game.unitsChange < 0 ? 'down' : ''}>
            {units}
          </em>
        </div>
      </div>
      <div className={`chase-bar ${bar.kind}`} role="status" aria-label={`${bar.label} ${Math.round(bar.fill * 100)}%`}>
        <b>{bar.label}</b>
        <i>
          <i style={{ transform: `scaleX(${bar.fill.toFixed(3)})` }} />
        </i>
      </div>
    </>
  );
}

/** A run's strip. Its X asks whether to end the run (a popup, App.tsx). */
function RunStrip({ game, run, onEnd }: { game: GameSession; run: RunState; onEnd: () => void }) {
  return (
    <>
      <div className="strip">
        <span className="strip-tag">
          <TypeIcon type={run.def.type} size={16} />
          <b className="caps strip-word">DROP-OFF</b>
        </span>
        <b className="strip-place">{game.place(run.def.to)?.name}</b>
        <span className={run.time > run.target ? 'strip-time late' : 'strip-time'}>
          <b>{clock(run.time)}</b> / {clock(run.target)}
        </span>
        <span className={run.integrity < 35 ? 'strip-cargo low' : 'strip-cargo'} aria-label={`Cargo ${Math.round(run.integrity)}%`}>
          <i>
            <i style={{ transform: `scaleX(${(run.integrity / 100).toFixed(3)})` }} />
          </i>
          <b>{Math.round(run.integrity)}%</b>
        </span>
        <span className={game.runViolations >= LAY_LOW.from ? 'strip-broke low' : 'strip-broke'}>
          Violations{' '}
          <b key={game.runViolations}>{game.runViolations < LAY_LOW.from ? `${game.runViolations}/${LAY_LOW.from}` : game.runViolations}</b>
        </span>
        {/* Never focused: the space bar (the handbrake) would press it again. */}
        <button type="button" className="strip-end" aria-label="End the run" title="End the run" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={onEnd}>
          <Close color="#4b5866" />
        </button>
      </div>
      {game.cargoHit && (
        <b className="cargo-hit" key={game.cargoHit.key}>
          -{game.cargoHit.lost}% CARGO
        </b>
      )}
    </>
  );
}

export function RunHud({ game, onEndRun }: { game: GameSession; onEndRun: () => void }) {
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
      {chase && <ChaseHud game={game} chase={chase} />}
      <div className="hud-top">
        {going && <RunStrip game={game} run={going} onEnd={onEndRun} />}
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
