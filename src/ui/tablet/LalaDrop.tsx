/**
 * LalaDrop, the delivery app: package runs and food orders as a list, with the picked one's
 * route beside it (or over the whole screen). "Drive there" puts the car at the pickup.
 */
import { useEffect, useRef, useState } from 'react';
import { receipt } from '../../game/cargo';
import { CARGO_TYPES, type CargoType, type RunDef, type RunMode } from '../../game/events';
import type { GameSession } from '../../game/session';
import type { MapViewData } from '../../geometry/mapView';
import { clock, distance, price } from '../format';
import { AppMap } from './AppMap';
import { Arrow, Corners, TypeIcon } from './icons';
import { useArrows } from './keys';
import type { Trip } from '../trip';

const MODES: { id: RunMode; label: string; count: (n: number) => string }[] = [
  { id: 'package', label: 'Package', count: (n) => `${n} package runs` },
  { id: 'food', label: 'Food', count: (n) => `${n} food orders` },
];

/** The most a run pays: on time, nothing broken. */
function topPay(game: GameSession, r: RunDef): string {
  const plan = game.plan(r.id);
  return plan ? price(receipt(r.kind, plan.route.length, plan.target, plan.target, 100).net) : '';
}

export function LalaDrop({ game, view, touch, dark, onTrip, onCheckpoint, onAbandon }: { game: GameSession; view: MapViewData; touch: boolean; dark: boolean; onTrip: (t: Trip) => void; onCheckpoint: () => void; onAbandon: () => void }) {
  const [mode, setMode] = useState<RunMode>(() => (game.run ? CARGO_TYPES[game.run.def.type].mode : 'package'));
  const [type, setType] = useState<CargoType | 'all'>('all');
  const [picked, setPicked] = useState<Record<RunMode, string>>(() => ({ package: game.run?.def.id ?? '', food: game.run?.def.id ?? '' }));
  const [full, setFull] = useState(false);
  const runs = game.runs.filter((r) => CARGO_TYPES[r.type].mode === mode);
  const shown = runs.filter((r) => type === 'all' || r.type === type);
  const run = runs.find((r) => r.id === picked[mode]) ?? runs[0];
  // Up and down pick the one above or below in the list, which scrolls along.
  const list = useRef<HTMLDivElement>(null);
  useArrows('vertical', (by) => {
    const at = shown.findIndex((r) => r.id === run?.id);
    const next = shown[at < 0 ? 0 : Math.max(0, Math.min(shown.length - 1, at + by))];
    if (next) setPicked({ ...picked, [mode]: next.id });
  });
  const pickedId = run?.id;
  useEffect(() => {
    const box = list.current;
    const row = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!box || !row) return;
    const top = row.offsetTop - box.offsetTop;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + row.offsetHeight - box.clientHeight;
  }, [pickedId]);
  const route = run ? (game.plan(run.id)?.route ?? null) : null;
  if (!run || !route) return <p className="tb-none">No runs on this map.</p>;

  const { points } = route;
  const [from, to] = [game.place(run.from), game.place(run.to)];
  const target = clock(game.plan(run.id)?.target ?? 0);
  const toPickup = game.routeToPickup(run.id);
  const pay = topPay(game, run);
  const go = () => onTrip({ to: from?.name ?? '', meters: toPickup?.length ?? null, run: run.id });

  const map = (w: number, h: number, icon: number, dot: number, line: number, bottom = 0) => (
    <AppMap
      view={view}
      look={dark ? 'dark' : 'light'}
      w={w}
      h={h}
      bottom={bottom}
      points={points}
      path={points}
      color={dark ? '#3ccf6e' : '#1f9d55'}
      line={line}
      label={`${run.name}: ${from?.name} to ${to?.name}`}
      markers={[
        { key: 'from', p: points[0], children: <TypeIcon type={run.type} size={icon} /> },
        { key: 'to', p: points[points.length - 1], children: <i className="ld-end" style={{ width: dot, height: dot }} /> },
      ]}
    />
  );
  const actions = game.run ? (
    <div className="tb-pair">
      <button type="button" className="tb-btn" onClick={onCheckpoint}>
        Checkpoint
      </button>
      <button type="button" className="tb-btn red" onClick={onAbandon}>
        Abandon
      </button>
    </div>
  ) : (
    <button type="button" className="tb-btn green" disabled={game.locked !== null} onClick={go}>
      Drive there
    </button>
  );
  // In a chase, or while the cops are alerted: why there are no new runs.
  const why = !game.run && game.locked && (game.chasing ? 'Lose the cops first. New runs open up once you get away.' : 'The cops are alerted. Lay low until it clears, then new runs open up.');

  return (
    <>
      <header className="tb-bar">
        <b className="ld-name">LalaDrop</b>
        <div className="tb-seg" role="tablist">
          {MODES.map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={m.id === mode}
              onClick={() => {
                setMode(m.id);
                setType('all');
              }}
            >
              {m.label}
            </button>
          ))}
        </div>
        <span className="tb-note">{MODES.find((m) => m.id === mode)?.count(runs.length)}</span>
      </header>
      {full ? (
        <div className="ld-full">
          {map(540, 232, 26, 13, 4.5, 64)}
          <button type="button" className="tb-corner big" aria-label="Back to the list" onClick={() => setFull(false)}>
            <Corners out={false} />
          </button>
          <div className="ld-card">
            <TypeIcon type={run.type} size={34} />
            <span className="ld-lines">
              <span className="ld-top">
                <b>{run.name}</b>
                <b className="pay">{pay}</b>
              </span>
              <small>
                {from?.name} to {to?.name}
              </small>
              <small className="strong">
                {CARGO_TYPES[run.type].name}, {distance(route.length)}, target {target}
              </small>
              {why && <small className="tb-why">{why}</small>}
            </span>
            {actions}
          </div>
        </div>
      ) : (
        <>
          <div className="ld-types">
            <button type="button" aria-pressed={type === 'all'} onClick={() => setType('all')}>
              All
            </button>
            {runs.map((r) => (
              <button key={r.type} type="button" aria-label={CARGO_TYPES[r.type].name} aria-pressed={type === r.type} onClick={() => setType(r.type)}>
                <TypeIcon type={r.type} size={16} />
              </button>
            ))}
            {!touch && (
              <span className="tb-hint">
                <kbd>
                  <Arrow dir="up" size={8} />
                </kbd>
                <kbd>
                  <Arrow dir="down" size={8} />
                </kbd>
                to pick
              </span>
            )}
          </div>
          <div className="ld-body">
            <div ref={list} className="ld-list">
              {shown.map((r) => {
                const plan = game.plan(r.id);
                return (
                  <button key={r.id} type="button" aria-pressed={r.id === run.id} onClick={() => setPicked({ ...picked, [mode]: r.id })}>
                    <TypeIcon type={r.type} />
                    <span className="ld-lines">
                      <span className="ld-top">
                        <b>{r.name}</b>
                        <b className="pay">{topPay(game, r)}</b>
                      </span>
                      <small>
                        {game.place(r.from)?.name} to {game.place(r.to)?.name}
                      </small>
                      {plan && (
                        <small className="strong">
                          {distance(plan.route.length)}, target {clock(plan.target)}
                        </small>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="ld-detail">
              <div className="ld-map">
                {map(240, 68, 18, 10, 3.5)}
                <button type="button" className="tb-corner" aria-label="View the full map" onClick={() => setFull(true)}>
                  <Corners out />
                </button>
              </div>
              <span className="ld-top">
                <b className="ld-title">{run.name}</b>
                <b className="pay">{pay}</b>
              </span>
              <span className="ld-what">
                {CARGO_TYPES[run.type].name} from <b>{from?.name}</b> to <b>{to?.name}</b>.
              </span>
              <small>
                {distance(route.length)}, target {target}
                {toPickup && !game.run && `, pickup ${distance(toPickup.length)} away`}
              </small>
              <span className="tb-fill" />
              {actions}
              {why && <span className="tb-why">{why}</span>}
            </div>
          </div>
        </>
      )}
    </>
  );
}
