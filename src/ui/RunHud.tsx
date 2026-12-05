/**
 * The run on the HUD: a banner under the street sign (where to drive, the clock against
 * the target, the cargo's condition, the distance left), the countdown's big numbers,
 * and short flashes ("GO!", "CHECKPOINT"). Kamote Mode's chase too: a blue tint at the
 * screen's edges while a cop sees the player, a highway sign banner (in pursuit, or out of
 * sight and how long until they're lost), and the BUSTED bar under it. Re-renders only
 * when the game session says something changed (a few times a second while a run or a
 * chase is on).
 */
import { useSyncExternalStore } from 'react';
import type { GameSession } from '../game/session';
import { CHASE } from '../kamote/chase';
import { clock, distance } from './format';

export function RunHud({ game }: { game: GameSession }) {
  useSyncExternalStore(game.subscribe, game.getVersion);
  const run = game.run;
  const gps = game.gps;
  const left = gps ? Math.max(0, gps.route.length - gps.s) : null;
  const chase = game.chase?.phase === 'chasing' ? game.chase : null;
  return (
    <>
      {chase && <div className={chase.seen ? 'chase-tint seen' : 'chase-tint'} aria-hidden="true" />}
      {chase && (
        <div className="sign chase-banner" role="status">
          <div className="face">
            <b>{chase.seen ? 'IN PURSUIT' : 'OUT OF SIGHT'}</b>
            <small>{chase.seen ? clock(chase.time) : `LOSING THEM ${Math.ceil(CHASE.lostTime - chase.unseen)}s`}</small>
            {chase.bust > 0 && (
              <span className="bust" aria-label={`Busted ${Math.round(chase.bust * 100)}%`}>
                <span>BUSTED</span>
                <i>
                  <i style={{ width: `${chase.bust * 100}%` }} />
                </i>
              </span>
            )}
          </div>
        </div>
      )}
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
        <div className="violation-toasts" aria-live="polite">
          {game.toasts.map((t) => (
            <div key={t.key} className="violation-toast">
              {t.text}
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
