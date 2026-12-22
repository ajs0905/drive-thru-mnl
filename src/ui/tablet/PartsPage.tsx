/**
 * The Showroom's Parts page, kept for v0.4: not reachable yet (PARTS_OPEN in Showroom.tsx),
 * so the build leaves it out. The layout and how a part changes the bars are the design's;
 * the prices and steps are samples, and nothing is bought or fitted.
 */
import { useState } from 'react';
import { handlingFor } from '../../physics/handling';
import { ratings } from '../../car/ratings';
import type { CarDef } from '../../game/cars';
import { price } from '../format';

/** Added to acceleration, top speed, handling, brakes and nitro. */
type Boost = [number, number, number, number, number];
interface Category {
  id: string;
  name: string;
  note: string;
  items: { name: string; price: number; boost?: Boost; swatch?: string }[];
}

const STAGES = ['Street', 'Sport', 'Race'];
const stages = (id: string, name: string, note: string, prices: number[], boosts: Boost[]): Category => ({ id, name, note, items: [{ name: 'Stock', price: 0 }, ...STAGES.map((s, i) => ({ name: s, price: prices[i], boost: boosts[i] }))] });
const looks = (id: string, name: string, note: string, items: Category['items']): Category => ({ id, name, note, items });

const CATEGORIES: Category[] = [
  stages('engine', 'Engine', 'More power off the line and up top.', [6000, 14000, 28000], [[1, 0, 0, 0, 0], [2, 1, 0, 0, 0], [3, 1, 0, 0, 0]]),
  stages('nos', 'NOS', 'A nitro bar you fill by driving and burn for a burst.', [5000, 11000, 22000], [[0, 0, 0, 0, 3], [0, 0, 0, 0, 6], [0, 0, 0, 0, 9]]),
  stages('gearbox', 'Gearbox', 'Quicker shifts and a longer top gear.', [4000, 9000, 18000], [[0, 1, 0, 0, 0], [1, 1, 0, 0, 0], [1, 2, 0, 0, 0]]),
  stages('suspension', 'Suspension', 'Lower and stiffer, so it leans less in corners.', [3500, 8000, 16000], [[0, 0, 1, 0, 0], [0, 0, 2, 0, 0], [0, 0, 3, 0, 0]]),
  stages('brakes', 'Brakes', 'Stops shorter and holds up at speed.', [3000, 7000, 14000], [[0, 0, 0, 1, 0], [0, 0, 0, 2, 0], [0, 0, 0, 3, 0]]),
  looks('paint', 'Paint', 'Looks only.', (['#1f4f8f', '#c2561b', '#a8141c', '#eef1f4', '#1b1d22', '#9aa3ad', '#1f7a4c', '#e0b21a'] as const).map((swatch, i) => ({ name: ['Navy', 'Rust', 'Red', 'White', 'Black', 'Silver', 'Green', 'Yellow'][i], price: 1500, swatch }))),
  looks('rims', 'Rims', 'Looks only.', [{ name: 'Stock', price: 0 }, { name: 'Rims 2', price: 3000 }, { name: 'Rims 3', price: 4000 }, { name: 'Rims 4', price: 5000 }]),
  looks('kit', 'Body kit', 'Looks only.', [{ name: 'Stock', price: 0 }, { name: 'Kit 2', price: 8000 }, { name: 'Kit 3', price: 12000 }]),
  looks('spoiler', 'Spoiler', 'Looks only.', [{ name: 'No spoiler', price: 0 }, { name: 'Spoiler 1', price: 4500 }, { name: 'Spoiler 2', price: 6500 }]),
];

export default function PartsPage({ car, owned, onClose }: { car: CarDef; owned: boolean; onClose: () => void }) {
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [picked, setPicked] = useState(0);
  const part = category.items[picked];
  const bars = [...ratings(handlingFor(car.id)), { name: 'Nitro', value: 0 }];
  return (
    <div className="sr parts">
      <header className="tb-bar">
        <button type="button" className="sr-back" aria-label="Back to the car" onClick={onClose}>
          ‹
        </button>
        <b>Parts</b>
        <span className="sr-wallet">{car.name}</span>
      </header>
      <nav className="sr-cats">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={c === category}
            onClick={() => {
              setCategory(c);
              setPicked(0);
            }}
          >
            {c.name}
          </button>
        ))}
      </nav>
      <div className="sr-body">
        <div className="sr-left">
          <img className="sr-part" src={`${import.meta.env.BASE_URL}models/cars/${car.id}-showroom.png`} alt={car.name} draggable={false} />
          <div className="sr-items">
            {category.items.map((p, i) => (
              <button key={p.name} type="button" aria-label={p.name} aria-pressed={i === picked} onClick={() => setPicked(i)} style={p.swatch ? { background: p.swatch } : undefined}>
                {!p.swatch && (
                  <>
                    <b>{p.name}</b>
                    <small>{p.price ? price(p.price) : 'On the car'}</small>
                  </>
                )}
              </button>
            ))}
          </div>
        </div>
        <div className="sr-stats">
          {bars.map((r, k) => {
            const add = Math.min(10 - r.value, part.boost?.[k] ?? 0);
            return (
              <div key={r.name}>
                <span>
                  {r.name}
                  {add > 0 && <em>+{add}</em>}
                  <b>{r.value + add}</b>
                </span>
                <span className="sr-bar">
                  {Array.from({ length: 10 }, (_, i) => (
                    <i key={i} className={i < r.value ? 'on' : i < r.value + add ? 'add' : ''} />
                  ))}
                </span>
              </div>
            );
          })}
        </div>
      </div>
      <footer>
        <span className="sr-note">{category.note}</span>
        {part.price > 0 && (
          <button type="button" className="sr-btn go" disabled>
            {owned ? `Buy ${price(part.price)}` : 'Buy the car first'}
          </button>
        )}
      </footer>
    </div>
  );
}
