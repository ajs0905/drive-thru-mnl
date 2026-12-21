/**
 * A chase's end over the paused game: a rubber stamp slams down (BUSTED, TOTALED, or GOT AWAY),
 * shrinks away, and the result comes in. A dark panel from the left says how it ended and
 * what it cost or paid; on the right, the citation, or KamoteCam's payout receipt, is
 * filled in letter by letter before the money counts up (ticket.ts). A tap, Enter or Esc
 * skips ahead; once it's all there, the button, Enter or Esc goes back to free roam.
 */
import { useCallback, useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import type { GameSession } from '../../game/session';
import { caught, violationCount, type ChasePhase } from '../../kamote/chase';
import { VIOLATIONS, type ViolationKind } from '../../kamote/violations';
import { clock, price, sentence, serial } from '../format';
import { useResultKeys } from './keys';
import { STAMPS } from './preload';
import { STAMP, ticketAt, ticketDone } from './ticket';

export function ChaseResult({ game }: { game: GameSession }) {
  useSyncExternalStore(game.subscribe, game.getVersion);
  const [stamped, setStamped] = useState(false);
  const onStamped = useCallback(() => setStamped(true), []);
  const { chase, chaseEnd } = game;
  if (!chase || !chaseEnd || chase.phase === 'chasing') return null;
  if (!stamped) return <Stamp end={chase.phase} number={chaseEnd.number} onDone={onStamped} />;
  return <Ticket game={game} busted={caught(chase)} title={TITLES[chase.phase]} />;
}

type End = Exclude<ChasePhase, 'chasing'>;
const TITLES: Record<End, string> = { busted: 'BUSTED', totaled: 'TOTALED', escaped: 'GOT AWAY' };
const SAID: Record<End, string> = { busted: 'Busted', totaled: 'Totaled', escaped: 'You got away' };

function Stamp({ end, number, onDone }: { end: End; number: number; onDone: () => void }) {
  const [canSkip, setCanSkip] = useState(false);
  useEffect(() => {
    const [a, b] = [setTimeout(() => setCanSkip(true), STAMP.skip), setTimeout(onDone, STAMP.done)];
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [onDone]);
  // Not right away: whoever just got busted is still pressing everything.
  const skip = () => canSkip && onDone();
  useResultKeys(skip, skip);
  return (
    <div className="results stamping" role="status" aria-label={SAID[end]} onClick={skip}>
      <div className="stamp">
        <img src={end === 'escaped' ? STAMPS.away : STAMPS[end]} alt="" />
        {end !== 'escaped' && (
          <div className="stamp-no">
            {[...serial(number)].map((d, i) => (
              // Six digits that never move.
              <i key={i} style={{ backgroundImage: `url(${STAMPS.digits})`, backgroundPositionX: `${(Number(d) / 9) * 100}%` }} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** A line of the ticket: what it is, and the value on the right. */
interface Line {
  name: string;
  value: string;
}

/** `busted`: caught, one way or the other: the citation. */
function Ticket({ game, busted, title }: { game: GameSession; busted: boolean; title: string }) {
  const [t, setT] = useState(() => (matchMedia('(prefers-reduced-motion: reduce)').matches ? Infinity : 0));
  const [today] = useState(() => new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).replace(',', '').toUpperCase());
  const chase = game.chase!;
  const end = game.chaseEnd!;
  const street = end.where.replace(/, BGC$/, '');
  const time = clock(chase.time);
  const seen = (Object.entries(chase.seenViolations) as [ViolationKind, number][]).filter(([, n]) => n > 0);
  const lines = busted ? citation(street, time, seen) : payout(game, time);
  const parts = lines.flatMap((l, i) => (busted && i < 2 ? [l.value] : [l.name, l.value]));
  const done = ticketDone(parts);
  const now = ticketAt(parts, t);
  const running = t < done;
  useEffect(() => {
    if (!running) return;
    const from = performance.now();
    const timer = setInterval(() => setT(performance.now() - from), 30);
    return () => clearInterval(timer);
  }, [running]);
  const next = () => (now.button ? game.endChase() : setT(Infinity));
  useResultKeys(next, next);

  const total = busted ? (end.fine ?? 0) : (end.payout?.total ?? 0);
  const money = price(total * now.counted);
  const wallet = `Wallet now ${price(end.before + (end.after - end.before) * now.counted)}`;
  const boxes = (
    <div className="ticket-boxes">
      <div>
        ALERT LEVEL
        <b className={now.level ? 'level ready' : 'level'}>{chase.level}</b>
      </div>
      <div>
        {busted ? 'FINE' : 'PAYOUT'}
        <b className="money">
          {busted ? '' : '+'}
          {money}
        </b>
      </div>
    </div>
  );
  return (
    <div className={`results ended ${busted ? 'busted' : 'away'}${t === Infinity ? ' now' : ''}`} role="dialog" aria-modal="true" aria-label={title} onClick={() => !now.button && setT(Infinity)}>
      <div className="ended-panel" />
      <div className="ended-words">
        <span className="ended-off">
          <i />
          <span className="caps">STREAM ENDED</span>
        </span>
        <h2>{title}</h2>
        <p>
          Chase {time}, {street === 'BGC' ? 'in BGC' : `near ${street}`}
        </p>
        <b>
          {busted ? '-' : '+'}
          {money}
        </b>
        <small>{wallet}</small>
        {end.best && <small className="best">New best getaway: alert {chase.level}</small>}
      </div>
      <button type="button" className={now.button ? 'ended-go ready' : 'ended-go'} tabIndex={now.button ? 0 : -1} onClick={next}>
        Back to free roam
      </button>
      <div className="ticket-spot" style={{ '--lines': lines.length } as CSSProperties}>
        {busted ? (
          <div className="ticket">
            <i className="ticket-holes" />
            <header>
              <span>
                CITY TRAFFIC PATROL
                <b>TRAFFIC CITATION</b>
              </span>
              <em>No. {serial(end.number)}</em>
            </header>
            <Row name="Location" faint>
              <b>{now.typed[0]}</b>
            </Row>
            <Row name="Chase time" faint>
              <em>{now.typed[1]}</em>
            </Row>
            <h3>VIOLATIONS SEEN</h3>
            {lines.slice(2).map((l, i) => (
              <Row key={l.name} name={now.typed[2 + i * 2]}>
                <em>{now.typed[3 + i * 2]}</em>
              </Row>
            ))}
            {boxes}
          </div>
        ) : (
          <div className="ticket">
            <header>
              <b>
                <i />
                <span className="caps">KamoteCam</span>
              </b>
              CREATOR PAYOUT
              <em>
                <span>{today}</span>
                <span>CLIP {serial(end.number)}</span>
              </em>
            </header>
            {lines.map((l, i) => (
              <Row key={l.name} name={now.typed[i * 2]}>
                {now.typed[i * 2 + 1]}
              </Row>
            ))}
            {boxes}
            <footer>SENT TO YOUR WALLET</footer>
          </div>
        )}
      </div>
    </div>
  );
}

function Row({ name, faint, children }: { name: string; faint?: boolean; children: ReactNode }) {
  return (
    <div className="ticket-row">
      <span style={faint ? ({ color: '#6b6457' } as CSSProperties) : undefined}>{name}</span>
      {children}
    </div>
  );
}

/** The citation: where, the chase's time, then each violation the cops saw. */
function citation(street: string, time: string, seen: [ViolationKind, number][]): Line[] {
  return [{ name: 'Location', value: street }, { name: 'Chase time', value: time }, ...(seen.length ? seen.map(([k, n]) => ({ name: sentence(VIOLATIONS[k].label), value: `x${n}` })) : [{ name: 'None, just the chase', value: '' }])];
}

/** What a getaway paid for. */
function payout(game: GameSession, time: string): Line[] {
  const chase = game.chase!;
  const pay = game.chaseEnd!.payout;
  if (!pay) return [];
  const [n, down] = [violationCount(chase), chase.disabled];
  const lines: [string, number][] = [
    [`Chase time ${time}`, pay.time],
    [`Alert ${chase.level} bonus`, pay.level],
    [`${n} ${n === 1 ? 'violation' : 'violations'}`, pay.violations],
    [`${down} ${down === 1 ? 'cop' : 'cops'} disabled`, pay.disabled],
  ];
  return lines.filter(([, p], i) => i === 0 || p > 0).map(([name, p]) => ({ name, value: `+${price(p)}` }));
}
