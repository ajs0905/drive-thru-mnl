/** The tablet's home screen: widgets for the wallet, the car, the delivery and the cops, then the apps. */
import { playerCarById } from '../../car/playerCars';
import { CARS } from '../../game/cars';
import type { GameSession } from '../../game/session';
import { clock, price } from '../format';
import { AppIcon, ResetIcon, type AppId } from './icons';

const GRID: { app: AppId; name: string }[] = [
  { app: 'settings', name: 'Settings' },
  { app: 'guide', name: 'How To Play' },
  { app: 'about', name: 'About' },
];
const DOCK: { app: AppId; name: string }[] = [
  { app: 'laladrop', name: 'LalaDrop' },
  { app: 'kamotecam', name: 'KamoteCam' },
  { app: 'showroom', name: 'Showroom' },
];

export function Home({ game, touch, onReset, onOpen, onCheckpoint, onAbandon }: { game: GameSession; touch: boolean; /** Puts the car back on the road. */ onReset: () => void; onOpen: (app: AppId) => void; onCheckpoint: () => void; onAbandon: () => void }) {
  const { save, run } = game;
  const car = CARS.find((c) => c.id === save.car) ?? CARS[0];
  const times = Object.values(save.best).map((b) => b.time);
  const level = game.chasing ? (game.chase?.level ?? 0) : 0;
  const icons = (list: typeof GRID) =>
    list.map(({ app, name }) => (
      <button key={app} type="button" onClick={() => onOpen(app)}>
        <AppIcon app={app} />
        {name}
      </button>
    ));
  return (
    <div className="hm">
      <div className="hm-widgets">
        <div>
          <em>WALLET</em>
          <span className="tb-fill" />
          <b>{price(save.pesos)}</b>
          <small>{times.length ? `Best run ${clock(Math.min(...times))}` : 'No runs yet'}</small>
        </div>
        <div>
          <em>DRIVING</em>
          <img src={`${import.meta.env.BASE_URL}${car.picture}`} alt="" draggable={false} />
          <b className="car">{playerCarById(car.id) ? car.name : ''}</b>
        </div>
        <div className="run">
          <em className="green">LALADROP</em>
          <b>{run ? run.def.name : 'No delivery yet'}</b>
          <small>{run ? `${clock(run.time)} of ${clock(run.target)}` : `${game.runs.length} runs open near you.`}</small>
          <span className="tb-fill" />
          {run ? (
            <span className="hm-pair">
              <button type="button" className="tb-btn" onClick={onCheckpoint}>
                Checkpoint
              </button>
              <button type="button" className="tb-btn red" onClick={onAbandon}>
                Abandon
              </button>
            </span>
          ) : (
            <button type="button" className="tb-btn green" onClick={() => onOpen('laladrop')}>
              Find a run
            </button>
          )}
        </div>
        <div>
          <em className="red">KAMOTECAM</em>
          <span className="tb-fill" />
          <b>ALERT {level}</b>
          <small>{save.bestGetaway ? `Best escape: ${save.bestGetaway}` : 'No escapes yet'}</small>
        </div>
      </div>
      <div className="hm-grid">
        {icons(GRID)}
        {/* A keyboard has R for it. */}
        {touch && (
          <button type="button" onClick={onReset}>
            <ResetIcon />
            Reset Car
          </button>
        )}
      </div>
      <div className="hm-dock">{icons(DOCK)}</div>
    </div>
  );
}
