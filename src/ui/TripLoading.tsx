/**
 * The loading screen of a trip from the tablet. Two take turns: speed lines that run on
 * over the game as it comes back, and a yellow wipe that a green one clears away.
 */
import type { Ref } from 'react';
import { distance } from './format';
import { placeSize, type Trip } from './trip';
import './trip.css';

/** The speed lines: top (% of the height), length and thickness (px), color, seconds across, and how far in each starts. */
const LINES: [top: number, w: number, h: number, color: string, time: number, at: number][] = [
  [38, 137, 2, '#5b6673', 0.86, 0.11],
  [6, 162, 3, '#ffffff', 0.69, 0.64],
  [44, 104, 2, '#3a424e', 0.69, 1.11],
  [42, 129, 2, '#3a424e', 0.75, 0.75],
  [59, 82, 3, '#5b6673', 0.88, 0.21],
  [74, 131, 2, '#ffd23f', 1.1, 0.01],
  [47, 206, 3, '#ffd23f', 0.68, 0.51],
  [46, 170, 4, '#3a424e', 0.7, 0.31],
  [9, 80, 2, '#5b6673', 0.96, 0.34],
  [83, 225, 4, '#3a424e', 0.64, 0.81],
  [13, 165, 2, '#5b6673', 0.73, 0.43],
  [91, 142, 2, '#3a424e', 0.62, 0.07],
  [37, 131, 2, '#ffffff', 0.77, 0.21],
  [72, 66, 2, '#3a424e', 1, 1.08],
  [46, 232, 3, '#ffffff', 0.76, 0.39],
  [26, 226, 4, '#ffd23f', 0.99, 0.09],
  [96, 109, 4, '#3a424e', 0.64, 0.46],
  [27, 144, 2, '#3a424e', 0.58, 0.2],
];
const TRACKS: typeof LINES = [
  [11, 120, 6, '#e5b20c', 1, 0],
  [18, 60, 4, '#f2c21f', 0.7, 0.3],
  [69, 180, 8, '#e5b20c', 1.3, 0.6],
  [77, 80, 5, '#f2c21f', 0.8, 0.1],
  [88, 140, 6, '#e5b20c', 1.1, 0.9],
  [6, 90, 4, '#f2c21f', 0.9, 0.5],
  [94, 60, 4, '#e5b20c', 0.6, 0.2],
];

function Lines({ lines }: { lines: typeof LINES }) {
  return lines.map(([top, w, h, color, time, at]) => (
    <i key={`${top}/${w}`} style={{ top: `${top}%`, width: `calc(${w} * var(--s))`, height: `calc(${h} * var(--s))`, background: color, animationDuration: `${time}s`, animationDelay: `${-at}s` }} />
  ));
}

export function TripLoading({ trip, look, ref }: { trip: Trip; look: 'lines' | 'wipe'; /** For `leaving`, the class that clears it away (App.tsx). */ ref: Ref<HTMLDivElement> }) {
  const text = (
    <div className="trip-text">
      <span className="trip-to">DRIVING TO</span>
      <b style={{ fontSize: `min(calc(${placeSize(trip.to)} * var(--s)), calc((100cqw - 96px) / ${(trip.to.length * 0.66).toFixed(2)}))` }}>{trip.to}</b>
      {look === 'lines' && <i className="trip-bar" />}
      <span className="trip-by">
        {trip.meters !== null && `${distance(trip.meters).toUpperCase()} BY ROAD`}
        {trip.run && <span className={trip.meters === null ? undefined : 'trip-app'}>LALADROP</span>}
      </span>
    </div>
  );
  return look === 'lines' ? (
    <div ref={ref} className="trip lines" role="status">
      <div className="trip-back" />
      <div className="trip-lines">
        <Lines lines={LINES} />
      </div>
      {text}
    </div>
  ) : (
    <div ref={ref} className="trip wipe" role="status">
      <div className="trip-back">
        <div className="trip-lines">
          <Lines lines={TRACKS} />
        </div>
        <b className="trip-ghost" aria-hidden="true">
          DRIVING
        </b>
      </div>
      {text}
      <div className="trip-green" />
    </div>
  );
}
