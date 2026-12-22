/**
 * The Showroom: one car at a time, big, with its bars worked out from its tuning
 * (car/ratings.ts). Drive or buy it, or turn it round (CarViewer.tsx). Parts and the
 * garage are locked until a later version.
 */
import { lazy, Suspense, useRef, useState } from 'react';
import { ratings } from '../../car/ratings';
import { CARS, type CarDef } from '../../game/cars';
import type { GameSession } from '../../game/session';
import { handlingFor } from '../../physics/handling';
import { price } from '../format';
import type { Trip } from '../trip';
import { Padlock } from './icons';
import { useArrows } from './keys';

const CarViewer = lazy(() => import('./CarViewer'));

/** The Parts page (PartsPage.tsx) is ready for v0.4: until it can sell real parts, its button is locked. */
const PARTS_OPEN: boolean = false;
/** There's no garage to go to yet. The trip there works (session.ts toGarage), but its button is locked too. */
const GARAGE_OPEN: boolean = false;
/** What a locked button says when it's pressed. */
const SOON = {
  parts: { name: 'PARTS', text: 'Engine, brakes, paint, rims and body kits for your cars arrive in a later update.' },
  garage: { name: 'GARAGE', text: 'A garage in the city for your cars arrives in a later update.' },
};
const PartsPage = PARTS_OPEN ? lazy(() => import('./PartsPage')) : null;

const picture = (c: CarDef) => `${import.meta.env.BASE_URL}models/cars/${c.id}-showroom.png`;

export function Showroom({ game, onTrip }: { game: GameSession; onTrip: (t: Trip) => void }) {
  const [at, setAt] = useState(() => Math.max(0, CARS.findIndex((c) => c.id === game.save.car)));
  // The car sliding out, which way, and a count that restarts the slide on a quick second tap.
  const [slide, setSlide] = useState<{ from: CarDef; by: number; n: number } | null>(null);
  const [view, setView] = useState<'cars' | 'viewer' | 'parts'>('cars');
  const [soon, setSoon] = useState<keyof typeof SOON | null>(null);
  const slides = useRef(0);
  const car = CARS[at];
  const owned = game.save.cars.includes(car.id);
  const driving = game.save.car === car.id;
  const short = car.price - game.save.pesos;
  const step = (by: number) => {
    setSlide({ from: car, by, n: ++slides.current });
    setAt((at + by + CARS.length) % CARS.length);
  };
  useArrows('horizontal', (by) => {
    if (view === 'cars' && !soon) step(by);
  });
  // No garage during a run or a chase, or while the cops are alerted.
  const busy = !GARAGE_OPEN ? null : game.run ? `Finish ${game.run.def.name} first.` : game.locked;

  if (view === 'viewer')
    return (
      <Suspense fallback={<div className="sr" />}>
        <CarViewer car={car} onClose={() => setView('cars')} />
      </Suspense>
    );
  if (view === 'parts' && PartsPage)
    return (
      <Suspense fallback={<div className="sr" />}>
        <PartsPage car={car} owned={owned} onClose={() => setView('cars')} />
      </Suspense>
    );
  return (
    <div className="sr">
      <header className="tb-bar">
        <b>Showroom</b>
        <span className="tb-fill" />
        <span className="sr-wallet">{price(game.save.pesos)}</span>
      </header>
      <div className="sr-body">
        <div className="sr-left">
          <div className="sr-head">
            <span>
              <b>{car.name}</b>
              <small>{driving ? 'Your car right now' : owned ? 'In your garage' : short > 0 ? `Need ${price(short)} more` : price(car.price)}</small>
            </span>
            <button type="button" className="sr-view" onClick={() => setView('viewer')}>
              <svg className="by-caps" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#2fbf6a" strokeWidth="2.4" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 12a8 4 0 1 0 16 0a8 4 0 1 0-16 0M17 5l3 3-4 1" />
              </svg>
              View car
            </button>
            <span className="sr-dots" aria-hidden="true">
              {CARS.map((c) => (
                <i key={c.id} className={c === car ? 'on' : ''} />
              ))}
            </span>
          </div>
          <div className="sr-stage">
            <button type="button" aria-label="Previous car" onClick={() => step(-1)}>
              ‹
            </button>
            <div>
              {slide && <img key={`out${slide.n}`} className={slide.by > 0 ? 'out left' : 'out right'} src={picture(slide.from)} alt="" draggable={false} />}
              <img key={`in${slide?.n ?? 0}`} className={slide ? (slide.by > 0 ? 'in right' : 'in left') : ''} src={picture(car)} alt={car.name} draggable={false} />
            </div>
            <button type="button" aria-label="Next car" onClick={() => step(1)}>
              ›
            </button>
          </div>
        </div>
        <div className="sr-stats">
          {ratings(handlingFor(car.id)).map((r) => (
            <div key={r.name}>
              <span>
                {r.name}
                <b>{r.value}</b>
              </span>
              <span className="sr-bar">
                {Array.from({ length: 10 }, (_, i) => (
                  <i key={i} className={i < r.value ? 'on' : ''} />
                ))}
              </span>
            </div>
          ))}
        </div>
      </div>
      <footer>
        {driving ? (
          <span className="sr-note">Driving</span>
        ) : owned ? (
          <button type="button" className="sr-btn go" onClick={() => game.updateSave((v) => ({ ...v, car: car.id }))}>
            <span className="caps">Drive</span>
          </button>
        ) : (
          <button type="button" className={short > 0 ? 'sr-btn' : 'sr-btn go'} disabled={short > 0 || !car.ready} onClick={() => game.buy(car.id)}>
            <span className="caps">Buy {price(car.price)}</span>
          </button>
        )}
        <span className="sr-note">{busy}</span>
        <button type="button" className={PARTS_OPEN ? 'sr-btn' : 'sr-btn locked'} aria-label={PARTS_OPEN ? 'Parts' : 'Parts (locked)'} onClick={() => (PARTS_OPEN ? setView('parts') : setSoon('parts'))}>
          {!PARTS_OPEN && <Padlock />}
          <span className="caps">Parts</span>
        </button>
        <button type="button" className={GARAGE_OPEN ? 'sr-btn garage' : 'sr-btn locked'} aria-label={GARAGE_OPEN ? 'Go to garage' : 'Go to garage (locked)'} disabled={busy !== null} onClick={() => (GARAGE_OPEN ? onTrip({ to: 'Garage', meters: game.garageDistance }) : setSoon('garage'))}>
          {!GARAGE_OPEN && <Padlock />}
          <span className="caps">Go to garage</span>
        </button>
      </footer>
      {soon && (
        <div className="tb-scrim">
          <div className="sr-soon" role="dialog" aria-label="Coming soon">
            <span>
              <Padlock size={9} />
              <i className="caps">{SOON[soon].name}</i>
            </span>
            <b>COMING SOON</b>
            <p>{SOON[soon].text}</p>
            <button type="button" onClick={() => setSoon(null)}>
              OK
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
