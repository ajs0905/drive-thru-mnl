/**
 * KamoteCam, the pursuit app. Live: whether the cops are after you, Go live (a chase starts
 * with a patrol car behind you), and the parking deck hideouts on the map. Guide: the rules
 * as cards. Clips: the last chases and the records.
 */
import { useMemo, useState, type ReactNode } from 'react';
import type { GameSession } from '../../game/session';
import type { MapViewData } from '../../geometry/mapView';
import type { Point } from '../../map/types';
import { FINES, MANHUNT, PAYOUT, TOP_LEVEL } from '../../kamote/chase';
import { mostCops } from '../../kamote/units';
import { VIOLATIONS, type ViolationKind } from '../../kamote/violations';
import { clock, distance, price, sentence } from '../format';
import { AppMap } from './AppMap';
import { Arrow, Corners } from './icons';
import { useArrows } from './keys';

type Tab = 'live' | 'guide' | 'clips';
const TABS: { id: Tab; label: string }[] = [
  { id: 'live', label: 'Live' },
  { id: 'guide', label: 'Guide' },
  { id: 'clips', label: 'Clips' },
];
const LEVELS = Array.from({ length: TOP_LEVEL }, (_, i) => i + 1);

export function KamoteCam({ game, view, touch, onChase, onAbandon }: { game: GameSession; view: MapViewData; touch: boolean; onChase: () => void; onAbandon: () => void }) {
  const [tab, setTab] = useState<Tab>('live');
  const [full, setFull] = useState(false);
  return (
    <div className="kc">
      <header className="tb-bar">
        <i className="kc-dot" />
        <b>KamoteCam</b>
        <span className="tb-fill" />
        <div className="tb-seg" role="tablist">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={t.id === tab}
              onClick={() => {
                setTab(t.id);
                setFull(false);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
      </header>
      {tab === 'live' && <Live game={game} view={view} full={full} onFull={setFull} onChase={onChase} onAbandon={onAbandon} />}
      {tab === 'guide' && <Guide touch={touch} />}
      {tab === 'clips' && <Clips game={game} />}
    </div>
  );
}

function Bars({ level }: { level: number }) {
  return (
    <span className="kc-bars" aria-hidden="true">
      {LEVELS.slice(0, -1).map((n) => (
        <i key={n} className={n <= level ? 'on' : ''} />
      ))}
    </span>
  );
}

function Live({ game, view, full, onFull, onChase, onAbandon }: { game: GameSession; view: MapViewData; full: boolean; onFull: (on: boolean) => void; onChase: () => void; onAbandon: () => void }) {
  // Worked out once per opening: the car stands still while the tablet is up.
  const hideouts = useMemo(() => game.hideoutList(), [game]);
  const near = hideouts[0];
  const car = game.lastCarPosition;
  // The way to the nearest one, up to its entrance.
  const path = useMemo<Point[]>(() => (near ? [...(near.route?.points ?? []), near.p] : []), [near]);
  const points = useMemo<Point[]>(() => (full ? [...hideouts.map((h) => h.p), ...path] : path), [full, hideouts, path]);
  const chase = game.chasing ? game.chase : null;
  const markers = (list: typeof hideouts, names: boolean) => [
    ...(car ? [{ key: 'car', p: near?.route?.points[0] ?? car, children: <i className="kc-car" /> }] : []),
    ...list.map((h) => ({
      key: h.name,
      p: h.p,
      children: (
        <span className={h === near ? 'kc-p near' : 'kc-p'}>
          P{names && <em>{h.name}</em>}
        </span>
      ),
    })),
  ];
  if (full)
    return (
      <div className="kc-full">
        <AppMap view={view} look="night" w={540} h={232} left={165} points={points} path={path} color="#3d8bff" line={4} label="The parking deck hideouts" markers={markers(hideouts, true)} />
        <div className="kc-list">
          <b>HIDEOUTS</b>
          {hideouts.map((h) => (
            <div key={h.name}>
              <span className={h === near ? 'kc-p near' : 'kc-p'}>P</span>
              <span>{h.name}</span>
              <small>{distance(h.meters)}</small>
            </div>
          ))}
          <span className="tb-fill" />
          <small>Blue line: the way to the nearest one.</small>
        </div>
        <button type="button" className="tb-corner big" aria-label="Back to Live" onClick={() => onFull(false)}>
          <Corners out={false} />
        </button>
      </div>
    );
  return (
    <div className="kc-live">
      <div className="kc-side">
        <div className="kc-card">
          <div className="kc-state">
            <i className={chase || game.layLow ? 'kc-dot' : 'kc-dot ok'} />
            <b className="caps">{chase ? 'LIVE' : game.layLow ? 'COPS ALERTED' : 'ALL QUIET'}</b>
            <span className="caps">ALERT {chase?.level ?? 0}</span>
          </div>
          <small>{chase ? `The cops have been after you for ${clock(chase.time)}.` : game.layLow ? `Lay low for ${clock(Math.ceil(game.layLow.left))} more.` : 'No cops after you right now.'}</small>
          <Bars level={chase?.level ?? 0} />
        </div>
        <button type="button" className="kc-go" disabled={game.run !== null || chase !== null} onClick={onChase}>
          Go live
        </button>
        {game.run && (
          <span className="kc-why">
            <span>Finish {game.run.def.name} first, or abandon it.</span>
            <button type="button" onClick={onAbandon}>
              Abandon
            </button>
          </span>
        )}
        {!chase && <small>Starts a chase with a patrol car behind you.</small>}
      </div>
      <div className="kc-card kc-near">
        <div className="ld-map">
          {points.length > 0 && <AppMap view={view} look="night" w={252} h={120} points={points} path={path} color="#3d8bff" line={3.5} label="The way to the nearest parking deck" markers={markers(hideouts.slice(0, 1), false)} />}
          <button type="button" className="tb-corner" aria-label="View all hideouts on the map" onClick={() => onFull(true)}>
            <Corners out />
          </button>
        </div>
        {near && (
          <>
            <span className="kc-tag">NEAREST HIDEOUT</span>
            <b>{near.name}</b>
            <small>
              {distance(near.meters)}, {near.floors} floors
            </small>
          </>
        )}
      </div>
    </div>
  );
}

/** Each violation's mark: paths with their fill and line colors. */
const MARKS: Record<ViolationKind, [d: string, fill: string, line: string][]> = {
  'red-light': [
    ['M8 2.5h8v19H8z', 'none', '#fff'],
    ['M12 7a1.6 1.6 0 1 0 0.01 0z', '#e5484d', '#e5484d'],
    ['M12 12a1.6 1.6 0 1 0 0.01 0zM12 17a1.6 1.6 0 1 0 0.01 0z', '#fff', 'none'],
  ],
  counterflow: [
    ['M8 20V4M4.5 7.5 8 4l3.5 3.5', 'none', '#fff'],
    ['M16 4v16M12.5 16.5 16 20l3.5-3.5', 'none', '#e5484d'],
  ],
  speeding: [
    ['M4 17a8 8 0 1 1 16 0', 'none', '#fff'],
    ['M12 17 17 9', 'none', '#e5484d'],
  ],
  'stop-sign': [
    ['M8.3 3h7.4L21 8.3v7.4L15.7 21H8.3L3 15.7V8.3z', '#e5484d', 'none'],
    ['M7.5 12h9', 'none', '#fff'],
  ],
  property: [
    ['M9.5 4h5l3.5 14h-12z', '#ff7d22', 'none'],
    ['M4 20h16M8.6 10h6.8', 'none', '#fff'],
  ],
  ramming: [
    ['M2.5 9h8v7h-8z', '#fff', 'none'],
    ['M13.5 9h8v7h-8z', '#e5484d', 'none'],
    ['M12 5v2.5M12 17.5V20', 'none', '#fff'],
  ],
  reckless: [['M3 18l5-5 4 3 5-8M14 5h4.5v4.5', 'none', '#fff']],
};

const CARDS: { title: string; body: ReactNode }[] = [
  {
    title: 'VIOLATIONS',
    body: (
      <>
        <small>Only counts if a cop sees it. More points, faster alert.</small>
        <div className="kc-viol">
          {(Object.keys(VIOLATIONS) as ViolationKind[]).map((k) => (
            <div key={k}>
              <svg viewBox="0 0 24 24" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {MARKS[k].map(([d, fill, line]) => (
                  <path key={d} d={d} fill={fill} stroke={line} />
                ))}
              </svg>
              <span className="caps">{sentence(VIOLATIONS[k].label)}</span>
              <b className="caps">+{VIOLATIONS[k].points}</b>
            </div>
          ))}
        </div>
      </>
    ),
  },
  {
    title: 'ALERT LEVELS',
    body: (
      <>
        <div className="kc-levels">
          {LEVELS.map((n) => (
            <div key={n}>
              <b>{n === TOP_LEVEL ? 'MANHUNT' : `ALERT ${n}`}</b>
              <Bars level={n} />
              <strong>{mostCops(n)}</strong>
              <small>cops max</small>
              <strong className="fine">{price(FINES[n - 1])}</strong>
              <small>fine</small>
            </div>
          ))}
        </div>
        <small>Roadblocks start at alert 2. Alert 4 turns into a MANHUNT once you last {MANHUNT.after / 60} minutes and disable {MANHUNT.disabled} cops.</small>
      </>
    ),
  },
  {
    title: 'GETTING AWAY',
    body: (
      <div className="kc-steps">
        <div>
          <strong className="green">1</strong>
          <span className="kc-meter">
            EVADE
            <i>
              <i style={{ width: '60%', background: '#3ccf6e' }} />
            </i>
          </span>
          <span>Get out of sight. EVADE fills while no cop can see you.</span>
        </div>
        <div>
          <strong className="blue">2</strong>
          <span className="kc-meter">
            COOLDOWN
            <i>
              <i style={{ width: '35%', background: '#3d8bff' }} />
            </i>
          </span>
          <span>They search the ring on your minimap. Stay hidden until COOLDOWN fills.</span>
        </div>
        <div>
          <strong>3</strong>
          <span className="kc-meter plain">
            <span className="kc-p near">P</span>
            Parking decks
          </span>
          <span>Parking decks have hiding bays. Check the map on Live.</span>
        </div>
      </div>
    ),
  },
  {
    title: 'BUSTED',
    body: (
      <>
        <span className="kc-meter wide">
          BUSTED
          <i>
            <i style={{ width: '70%', background: '#e5484d' }} />
          </i>
        </span>
        <span>Slow down near a cop or get boxed in, and this bar fills up. Get away from the cops and it will drain back. A full bar means you're busted and will pay the fine.</span>
        <span>In a MANHUNT, look out for the armored truck. If it hits you head on, your car is totaled and you pay the same fine.</span>
      </>
    ),
  },
  {
    title: 'PAYOUT',
    body: (
      <>
        <dl className="kc-pay">
          <dt>Per minute</dt>
          <dd>{price(PAYOUT.perMinute)}</dd>
          <dt>Reach alert 2, 3 or 4</dt>
          <dd>{PAYOUT.level.slice(1, TOP_LEVEL - 1).map(price).join(' / ')}</dd>
          <dt>Reach alert 5</dt>
          <dd>{price(PAYOUT.level[TOP_LEVEL - 1])}</dd>
          <dt>Per violation seen</dt>
          <dd>{price(PAYOUT.perViolation)}</dd>
          <dt>Per cop disabled</dt>
          <dd>{price(PAYOUT.perDisabled)}</dd>
        </dl>
        <small>Paid only if you get away.</small>
      </>
    ),
  },
];

function Guide({ touch }: { touch: boolean }) {
  const [at, setAt] = useState(0);
  const step = (by: number) => setAt((at + by + CARDS.length) % CARDS.length);
  useArrows('horizontal', step);
  return (
    <div className="kc-guide">
      <div className="kc-card">
        <b>{CARDS[at].title}</b>
        {CARDS[at].body}
      </div>
      <nav className={touch ? undefined : 'keys'}>
        <button type="button" aria-label="Previous card" onClick={() => step(-1)}>
          {touch ? '‹' : <Arrow dir="left" />}
        </button>
        <span className="kc-dots">
          {CARDS.map((c, i) => (
            <button key={c.title} type="button" aria-label={sentence(c.title)} aria-current={i === at} onClick={() => setAt(i)} />
          ))}
        </span>
        <small>
          {at + 1} / {CARDS.length}
        </small>
        <button type="button" aria-label="Next card" onClick={() => step(1)}>
          {touch ? '›' : <Arrow dir="right" />}
        </button>
      </nav>
    </div>
  );
}

function Clips({ game }: { game: GameSession }) {
  const s = game.save;
  const records = [
    [s.bestGetaway ? `ALERT ${s.bestGetaway}` : 'None yet', 'best escape'],
    [clock(s.longestChase), 'longest chase'],
    [String(s.copsDisabled), 'cops disabled'],
    [price(s.chaseEarnings), 'earned'],
  ];
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;
  return (
    <div className="kc-clips">
      <div className="kc-records">
        {records.map(([v, k]) => (
          <div key={k} className="kc-card">
            <b>{v}</b>
            <small>{k}</small>
          </div>
        ))}
      </div>
      <span className="kc-head">LAST CHASES</span>
      <div className="kc-card kc-last">
        {s.chases.length === 0 && <small>No chases yet. Go live to start one.</small>}
        {s.chases.map((c, i) => (
          <div key={i}>
            <em className={c.away ? 'away' : ''}>{c.away ? 'GOT AWAY' : c.totaled ? 'TOTALED' : 'BUSTED'}</em>
            <span>
              ALERT {c.level}, {clock(c.time)}
            </span>
            <small>{c.disabled ? `${c.disabled} disabled` : count(c.violations, 'violation')}</small>
            <b className={c.away ? 'away' : ''}>
              {c.away ? '+' : '-'}
              {price(c.pesos)}
            </b>
          </div>
        ))}
      </div>
    </div>
  );
}
