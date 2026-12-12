/**
 * The run on the HUD: a banner under the street sign (where to drive, the clock against
 * the target, the cargo's condition, the distance left), the countdown's big numbers,
 * and short flashes ("GO!", "CHECKPOINT"). Kamote Mode too:
 *
 * - In a chase: a blue tint at the screen's edges while a cop sees the player; the alert
 *   level and units by the minimap, with four bars (the levels passed full, the current
 *   one filling with the heat), flashing at a level up, the count popping when it
 *   changes; one bar at the bottom, BUSTED while a cop sees the player, EVADE while
 *   losing them, COOLDOWN while they search; the ALERT LEVEL panel at a
 *   level up (the new level's bar pulsing, then staying); AMBUSH AHEAD when an ambusher
 *   comes in; UNIT DISABLED when a cop car is taken out (in the same spot, AMBUSH AHEAD first).
 * - COPS ALERTED after a run with violations, with its LAY LOW bar.
 * - The violations that count, as toasts (a cop saw it, during a run, while alerted).
 *
 * Re-renders only when the game session says something changed (a few times a second
 * while a run or a chase is on).
 */
import { useSyncExternalStore } from 'react';
import type { GameSession } from '../game/session';
import { heatFill, TOP_LEVEL } from '../kamote/chase';
import { clock, distance } from './format';

/** Seconds of COPS ALERTED that the hint under it shows for. */
const LAY_LOW_HINT = 6;
const LEVELS = Array.from({ length: TOP_LEVEL }, (_, i) => i + 1);

/** The red warning triangle beside AMBUSH AHEAD. */
function Warning() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3 L22 20 L2 20 Z" fill="#ff3b30" stroke="#ff3b30" strokeWidth="2" strokeLinejoin="round" />
      <path d="M12 9 L12 14" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="12" cy="17" r="1.4" fill="#fff" />
    </svg>
  );
}

export function RunHud({ game }: { game: GameSession }) {
  useSyncExternalStore(game.subscribe, game.getVersion);
  const run = game.run;
  const gps = game.gps;
  const left = gps ? Math.max(0, gps.route.length - gps.s) : null;
  const chase = game.chasing ? game.chase : null;
  const units = chase ? game.units.active.length : 0;
  // The bottom bar: BUSTED while a cop sees the player, EVADE while losing them, COOLDOWN while they search.
  const bar = !chase ? { kind: '', label: '', fill: 0 } : chase.seen ? { kind: 'busted', label: 'BUSTED', fill: chase.bust } : chase.cooling ? { kind: 'cooldown', label: 'COOLDOWN', fill: chase.cooldown } : { kind: 'evade', label: 'EVADE', fill: chase.evade };
  const alertUp = chase && game.alertUp;
  const layLow = chase ? null : game.layLow;
  return (
    <>
      {chase && <div className={chase.seen ? 'chase-tint seen' : 'chase-tint'} aria-hidden="true" />}
      {chase && (
        <div className={alertUp ? 'heat flash' : 'heat'} role="status" aria-label={`Alert level ${chase.level}, ${units} ${units === 1 ? 'unit' : 'units'}`}>
          <div className="heat-text">
            <b>ALERT {chase.level}</b>
            <small>
              <em key={units} className={game.unitsChange > 0 ? 'up' : game.unitsChange < 0 ? 'down' : ''}>
                {units}
              </em>{' '}
              {units === 1 ? 'UNIT' : 'UNITS'}
            </small>
          </div>
          <div className="heat-bars">
            {LEVELS.map((n) => (
              <i key={n}>
                <i style={{ width: `${n < chase.level ? 100 : n === chase.level ? heatFill(chase) * 100 : 0}%` }} />
              </i>
            ))}
          </div>
        </div>
      )}
      {chase && (
        <div className={`chase-bar ${bar.kind}`} role="status" aria-label={`${bar.label} ${Math.round(bar.fill * 100)}%`}>
          <span>{bar.label}</span>
          <i>
            <i style={{ width: `${bar.fill * 100}%` }} />
          </i>
        </div>
      )}
      {alertUp && (
        <div className="alert-up" key={alertUp.level} role="alert">
          <div className="face">
            <div className="row">
              <span className="what">ALERT LEVEL</span>
              <b>{alertUp.level}</b>
              <span className="bars" aria-hidden="true">
                {LEVELS.map((n) => (
                  <i key={n} className={n === alertUp.level ? 'new' : n < alertUp.level ? 'on' : ''} />
                ))}
              </span>
            </div>
            <span className="note">MORE COPS RESPONDING!</span>
          </div>
        </div>
      )}
      {chase && chase.seen && game.clock < game.ambushUntil ? (
        <div className="ambush" role="alert">
          <Warning />
          AMBUSH AHEAD: WATCH OUT!
          <Warning />
        </div>
      ) : (
        chase &&
        game.clock < game.disabledUntil && (
          <div className="ambush unit-down" role="status">
            UNIT DISABLED
          </div>
        )
      )}
      {layLow && (
        <div className="lay-low" role="status">
          <div className="face">
            <div className="top">
              <b>COPS ALERTED</b>
              <small>near {layLow.near}</small>
            </div>
            <div className="bar">
              <span>LAY LOW</span>
              <i>
                <i style={{ width: `${(layLow.left / layLow.total) * 100}%` }} />
              </i>
              <span>{clock(Math.ceil(layLow.left))}</span>
            </div>
          </div>
        </div>
      )}
      {layLow && layLow.total - layLow.left < LAY_LOW_HINT && <div className="lay-low-hint">DO NOT VIOLATE ANY TRAFFIC RULES!</div>}
      {run?.phase === 'to-pickup' && (
        <div className="run-banner">
          <span className="tag pickup">PICKUP</span>
          <span className="where">{game.place(run.def.from)?.name}</span>
          {left !== null && <b>{distance(left)}</b>}
        </div>
      )}
      {(run?.phase === 'running' || run?.phase === 'countdown') && (
        <div className="run-banner">
          <span className="tag dropoff">{run.def.kind === 'vault' ? 'VAULT' : 'CARGO'}</span>
          <span className="where">{game.place(run.def.to)?.name}</span>
          <b className={run.time > run.target ? 'late' : ''}>
            {clock(run.time)} <small>/ {clock(run.target)}</small>
          </b>
          <span className="integrity" aria-label={`Cargo ${Math.round(run.integrity)}%`}>
            <i style={{ width: `${run.integrity}%` }} className={run.integrity < 35 ? 'low' : ''} />
          </span>
          {left !== null && <b>{distance(left)}</b>}
        </div>
      )}
      {run?.phase === 'countdown' && (
        <div className="run-flash count" key={Math.ceil(run.countdown)}>
          {Math.ceil(run.countdown)}
        </div>
      )}
      {game.toasts.length > 0 && (
        <div className={chase || layLow ? 'violation-toasts low' : 'violation-toasts'} aria-live="polite">
          {game.toasts.map((t) => (
            <div key={t.key} className="violation-toast">
              {t.text}
              {t.note && <small>{t.note}</small>}
            </div>
          ))}
        </div>
      )}
      {game.flash && run?.phase !== 'countdown' && (
        <div className="run-flash" key={game.flash.text + game.flash.until}>
          {game.flash.text}
        </div>
      )}
    </>
  );
}
