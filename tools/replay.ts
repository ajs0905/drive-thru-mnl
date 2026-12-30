/**
 * Golden replays: `npm run replay` records them, the tests play them back.
 *
 * Each one is a cargo run driven headless by the autopilot (sim/autopilot.ts) in the real
 * physics with the map's collision, from the pickup's curb spot to the drop-off, recorded
 * as the keys held at each step plus where the car ended. tests/replay.test.ts plays them
 * again and fails if the car ends anywhere else (the runs on the starter, and one short run
 * on every other car): a change to the car's tuning, the physics
 * setup, the collision meshes or the map shows up there. When the change is meant, record
 * them again (and say why in the commit).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { NO_KEYS } from '../src/car/controls';
import { PLAYER_CARS, PLAYER_CAR_IDS, STARTER, type PlayerCarId } from '../src/car/playerCars';
import { GameSession } from '../src/game/session';
import type { MapData } from '../src/map/types';
import { drive, newPilot } from '../src/sim/autopilot';
import { createSim, startAt, stepSim } from '../src/sim/headless';
import { mapId, Recorder } from '../src/sim/replay';
import { loadRapier } from './rapierNode';

/** The runs recorded: short ones the autopilot drives clean (it doesn't steer around things). */
const GOLDEN_RUNS = ['morning-parcels', 'fresh-produce', 'gallery-pieces'];
/** The run every other car is recorded on. */
const EACH_CAR = 'gallery-pieces';

const RAPIER = await loadRapier();
const map = JSON.parse(readFileSync('public/data/bgc.json', 'utf8')) as MapData;
const game = new GameSession(null);
game.setMap(map);
mkdirSync('tests/replays', { recursive: true });
const jobs: [string, PlayerCarId][] = [...GOLDEN_RUNS.map((id): [string, PlayerCarId] => [id, STARTER]), ...PLAYER_CAR_IDS.filter((c) => c !== STARTER).map((c): [string, PlayerCarId] => [EACH_CAR, c])];
for (const [id, which] of jobs) {
  const name = which === STARTER ? id : `${id}-${which}`;
  const spec = PLAYER_CARS[which];
  const def = game.runs.find((r) => r.id === id);
  const plan = def && game.plan(id);
  const from = def && game.place(def.from);
  if (!def || !plan || !from) throw new Error(`no run ${id}`);
  const start = startAt(from.p, from.heading, spec);
  const car = createSim(RAPIER, map, start, spec);
  const rec = new Recorder(mapId(map), start);
  const to = game.place(def.to)!;
  const pilot = newPilot(plan.route, to);
  const keys = { ...NO_KEYS };
  // Up to three times the target, then a few seconds standing still at the end.
  for (let i = 0; i < plan.target * 3 * 60 && !pilot.done; i++) {
    drive(pilot, [car.x, car.y], car.heading, car.speed, keys);
    rec.step(keys);
    stepSim(RAPIER, car, keys);
  }
  if (!pilot.done) throw new Error(`${name}: the autopilot didn't finish`);
  // Standing at the drop-off a moment, so a playback can deliver (the run wants 0.8 s stopped).
  for (let i = 0; i < 90; i++) {
    drive(pilot, [car.x, car.y], car.heading, car.speed, keys);
    rec.step(keys);
    stepSim(RAPIER, car, keys);
  }
  const p = car.body.translation();
  const replay = { ...rec.finish({ x: p.x, y: p.y, z: p.z, speed: car.speed }), ...(which === STARTER ? {} : { car: which }) };
  writeFileSync(`tests/replays/${name}.json`, JSON.stringify(replay) + '\n');
  console.log(`${name}: ${car.state.impacts} bumps, ${rec.steps} steps (${(rec.steps / 60).toFixed(1)} s), ${replay.keys.split(',').length} key runs, ended ${Math.hypot(car.x - game.place(def.to)!.p[0], car.y - game.place(def.to)!.p[1]).toFixed(1)} m from the drop-off`);
}
