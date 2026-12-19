/** A cargo run's end, on a dark band across the paused game: delivered, with the pay and the numbers, or why it failed. */
import { useSyncExternalStore } from 'react';
import { LATE_FAIL } from '../../game/cargo';
import type { GameSession } from '../../game/session';
import { clock, distance, pesos } from '../format';
import type { Trip } from '../trip';
import { useResultKeys } from './keys';

export function RunResult({ game, onAgain }: { game: GameSession; onAgain: (trip: Trip) => void }) {
  useSyncExternalStore(game.subscribe, game.getVersion);
  const run = game.run;
  const close = () => game.closeResult();
  // Not while the cops are alerted.
  const locked = game.locked !== null;
  const again = () => {
    if (!run || locked) return;
    onAgain({ to: game.place(run.def.from)?.name ?? '', meters: null, run: run.def.id });
    game.closeResult();
  };
  const receipt = run?.result?.receipt;
  useResultKeys(receipt || locked ? close : again, close);
  if (!run?.result) return null;
  const best = receipt && Math.abs((game.save.best[run.def.id]?.time ?? Infinity) - run.time) < 1e-6;
  return (
    <div className="results" role="dialog" aria-modal="true" aria-label={receipt ? 'Delivered' : 'Delivery failed'}>
      <div className={receipt ? 'band' : 'band failed'}>
        <div className="band-words">
          <span className="band-run">
            {run.def.name}
            {best && <i>NEW BEST</i>}
          </span>
          <h2>{receipt ? 'DELIVERED' : 'DELIVERY FAILED'}</h2>
          {receipt ? (
            <b className="band-pay">+{pesos(receipt.net)}</b>
          ) : (
            <p>{run.result.reason === 'destroyed' ? `The ${run.def.cargo.toLowerCase()} didn't make it. Cargo hit 0%.` : `Over ${clock(run.target * LATE_FAIL)}, twice the time to beat. The client gave up.`}</p>
          )}
        </div>
        {receipt && (
          <dl>
            <dt>Time</dt>
            <dd>
              {clock(run.time)} / {clock(run.target)}
            </dd>
            <dt>Cargo</dt>
            <dd>{Math.round(run.integrity)}%</dd>
            <dt>Distance</dt>
            <dd>{distance(run.meters)}</dd>
            <dt>Wallet</dt>
            <dd>{pesos(game.save.pesos)}</dd>
          </dl>
        )}
        <div className="band-buttons">
          {receipt ? (
            <>
              <button type="button" className="yellow" onClick={close}>
                Continue
              </button>
              <button type="button" className="dark" disabled={locked} onClick={again}>
                Run it again
              </button>
            </>
          ) : (
            <>
              <button type="button" disabled={locked} onClick={again}>
                Try again
              </button>
              <button type="button" className="dark" onClick={close}>
                Free roam
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
