/**
 * Steps the game session (game/session.ts) once per frame while driving, with what the
 * car reported to the drive session, and holds the car still during a run's countdown.
 * Paused (menus, the big map, a run's intro or result), the game's clock stops too.
 */
import { roadLevel } from '../car/roadLevel';
import { useFrame } from '@react-three/fiber';
import { useMemo } from 'react';
import type { CarState, CopSighting, GameSession } from '../game/session';
import type { DriveSession } from './driveSession';

/** The car's reported height is its body's (three.js y); the road under it is about this much lower (m). */
const BODY_ABOVE_ROAD = 0.6;

export function RunDriver({ game, session, paused }: { game: GameSession; session: DriveSession; paused: boolean }) {
  const car = useMemo<CarState>(() => ({ p: [0, 0], heading: 0, height: 0, speed: 0, accel: 0, drifting: false, impacts: 0, impact: 0, crashing: false, damage: 0 }), []);
  useFrame((_, dt) => step(game, session, car, paused, dt));
  return null;
}

/** One frame: the car's report into the game's terms, the game stepped, the hold set. */
function step(game: GameSession, session: DriveSession, car: CarState, paused: boolean, dt: number) {
  session.setHold(game.holding);
  const c = session.car;
  if (paused || !c.placed) return;
  session.pace = game.stepCrash(Math.min(dt, 0.1));
  session.crash = game.crash;
  car.p[0] = c.x;
  car.p[1] = c.y;
  car.heading = c.heading;
  car.height = roadLevel(c.height, BODY_ABOVE_ROAD);
  car.speed = c.speed;
  car.accel = c.accel;
  car.drifting = c.drifting;
  car.impacts = c.impacts;
  car.impact = c.impact;
  car.crashing = c.crashing;
  car.damage = c.damage;
  car.copHits = c.copHits;
  car.carHits = c.carHits;
  car.looksBack = session.looksBack;
  car.disabled = session.takeDisabled();
  sightings(session, car);
  // A long gap (a slow frame) isn't time to count against the run.
  game.tick(car, Math.min(dt, 0.1) * session.pace);
  session.setHold(game.holding);
  session.lightsOff = game.hiding;
  session.bigHits = game.chasing;
}

/** The cop cars on the road, into the car's report (the same objects each frame). */
function sightings(session: DriveSession, car: CarState) {
  const list = (car.cops ??= []);
  let i = 0;
  for (const [id, c] of session.cops) {
    const s: CopSighting = (list[i] ??= { id: 0, p: [0, 0], seen: false, distance: Infinity });
    s.id = id;
    s.p[0] = c.x;
    s.p[1] = c.y;
    s.seen = c.seen;
    s.distance = c.distance;
    s.onScreen = c.onScreen;
    i++;
  }
  list.length = i;
}
