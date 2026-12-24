/**
 * `npm run bench:chase`: the cops' driving in headless chases (tools/chaseSim.ts), a line
 * per alert level and player's car, each averaged over a few seeded chases. Numbers move a
 * little with every change: compare a change against the same command before it. A sixth
 * word `old` puts every car on the old physics (the new car model is the default).
 */
import { readFileSync } from 'node:fs';
import { PLAYER_CARS, type PlayerCarId } from '../src/car/playerCars';
import type { MapData } from '../src/map/types';
import { runChase, type ChaseStats } from './chaseSim';
import { loadRapier } from './rapierNode';

const [levels = '1,2,3,4,5', cars = 'hot-hatch,supercar', seeds = '2', seconds = '140', street = 'street', physics = 'new'] = process.argv.slice(2);
const PACE: Record<PlayerCarId, number> = { 'hot-hatch': 24, jeepney: 20, 'fb-van': 21, 'compact-coupe': 28, 'sports-coupe': 29, 'muscle-car': 31, supercar: 34, hypercar: 36 };
const map = JSON.parse(readFileSync('public/data/bgc.json', 'utf8')) as MapData;
const rapier = await loadRapier();
const show = (s: ChaseStats) =>
  `lasted ${s.lasted.toFixed(0)} s (${(s.busted * 100).toFixed(0)}% busted)  cops ${s.cops.toFixed(1)}  gap ${s.gap.toFixed(0)} m  near ${(s.near1 * 100).toFixed(0)}/${(s.near3 * 100).toFixed(0)}%  cop on cop ${(s.copOnCop * 100).toFixed(1)}%  wall ${(s.onWall * 100).toFixed(1)}% (${s.wallCrashes.toFixed(1)}/min)  stuck ${(s.stuck * 100).toFixed(1)}% (${s.longestStuck.toFixed(0)} s)  wrecked ${s.wrecked.toFixed(1)}  dropped ${s.dropped.toFixed(1)}  hits ${s.hits.toFixed(1)}/min (${s.again.toFixed(1)} too soon, ${(s.several * 100).toFixed(1)}% several at once)  knocks ${s.knocks.toFixed(1)}/min  totaled ${s.totaled.toFixed(2)}/min  standing ${(s.standing * 100).toFixed(1)}%  leaving ${(s.leaving * 100).toFixed(1)}%  spinning ${(s.spinning * 100).toFixed(1)}%  swerving ${(s.swerving * 100).toFixed(1)}%  into cars ${s.carHits.toFixed(1)} props ${s.propHits.toFixed(1)}/min  player ${(s.speed * 3.6).toFixed(0)} km/h  ${s.ms.toFixed(2)} ms, traffic ${s.trafficMs.toFixed(2)} (${s.hitCars.toFixed(1)} hit), engine ${s.engineMs.toFixed(2)}`;
for (const level of levels.split(',').map(Number)) {
  for (const car of cars.split(',') as PlayerCarId[]) {
    const all = Array.from({ length: Number(seeds) }, (_, i) => runChase(rapier, map, { level, car: PLAYER_CARS[car], seconds: Number(seconds), seed: `${i}`, pace: PACE[car], street: street === 'street', oldPhysics: physics === 'old' }));
    // Each chase counts by how long it was, but for how it ended.
    const total = all.reduce((n, s) => n + s.counted, 0) || 1;
    const mean = Object.fromEntries(Object.keys(all[0]).map((k) => [k, all.reduce((n, s) => n + s[k as keyof ChaseStats] * (k === 'lasted' || k === 'busted' ? 1 / all.length : s.counted / total), 0)])) as unknown as ChaseStats;
    console.log(`level ${level}, ${car.padEnd(9)} ${show(mean)}`);
  }
}
