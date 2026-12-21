/**
 * What the game remembers between visits, in the browser's localStorage under one key.
 *
 * Whatever is stored is read back through `parseSave`, which keeps only fields of the
 * right type and range and fills in the rest with defaults: a save edited by hand, left
 * over from an older version, or cut short can't crash the game or give it impossible
 * values, and nothing in it can reach an object's prototype (`__proto__` and the like are
 * dropped, every object is built fresh from known fields). It isn't protection against cheating (there's no server, and anything in the
 * browser can be changed); it keeps the game working whatever it finds.
 */

import { TOP_LEVEL } from '../kamote/chase';
import { CAR_IDS, CARS, STARTER_CAR } from './cars';

export const SAVE_KEY = 'drive-thru-mnl.save';

export interface Best {
  /** Fastest delivery (s) and best take-home pay (PHP) for a run. */
  time: number;
  net: number;
}

/** How a chase ended, for KamoteCam's clips: got away or busted, the alert level, how long (s), violations seen, cops disabled, and the payout or the fine (PHP). */
export interface ChaseRecord {
  away: boolean;
  level: number;
  time: number;
  violations: number;
  disabled: number;
  pesos: number;
  /** Not busted but wrecked by the alert 5 rammer. */
  totaled?: true;
}

/** The chases kept, newest first. */
export const LAST_CHASES = 4;

export interface Save {
  v: 1;
  /** The tablet's been put down once after the first drive opened it on How To Play. */
  seenWelcome: boolean;
  /** Pesos in the wallet (centavos kept, never negative). */
  pesos: number;
  /** Cars bought (the starter always), and the one driven. Saves from before the Hot Hatch had the Sedan: it's gone from the lineup, so they drive the starter. */
  cars: string[];
  car: string;
  /** Per run id. */
  best: Record<string, Best>;
  /** Runs delivered. */
  runs: number;
  /** Kamote Mode: times busted (the citation numbers), times got away, and the highest alert level got away from (0: none yet). */
  busted: number;
  escaped: number;
  bestGetaway: number;
  /** The last chases, and over all of them: the longest (s), cops disabled, pesos earned. */
  chases: ChaseRecord[];
  longestChase: number;
  copsDisabled: number;
  chaseEarnings: number;
}

export const NEW_SAVE: Save = { v: 1, seenWelcome: false, pesos: 0, cars: [STARTER_CAR], car: STARTER_CAR, best: {}, runs: 0, busted: 0, escaped: 0, bestGetaway: 0, chases: [], longestChase: 0, copsDisabled: 0, chaseEarnings: 0 };

/** The most a wallet holds: a sanity cap, far past anything the runs pay. */
export const MAX_PESOS = 10_000_000;

const finite = (n: unknown, lo: number, hi: number): n is number => typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi;
/** A run id as the game makes them (lowercase words and dashes). Anything else, `__proto__` and `constructor` included, is dropped. */
const RUN_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED = new Set(['__proto__', 'constructor', 'prototype']);

function parseChase(o: unknown): ChaseRecord[] {
  const c = o as Partial<ChaseRecord> | null;
  if (!c || typeof c !== 'object') return [];
  if (!finite(c.level, 1, TOP_LEVEL) || !finite(c.time, 0, 86400) || !finite(c.violations, 0, 1e5) || !finite(c.disabled, 0, 1e5) || !finite(c.pesos, 0, MAX_PESOS)) return [];
  return [{ away: c.away === true, level: Math.floor(c.level), time: c.time, violations: Math.floor(c.violations), disabled: Math.floor(c.disabled), pesos: c.pesos, ...(c.totaled === true && { totaled: true }) }];
}

/** A save from whatever was stored (JSON text or nothing): valid fields kept, the rest defaults. */
export function parseSave(text: string | null): Save {
  let raw: unknown;
  try {
    raw = text ? JSON.parse(text) : null;
  } catch {
    raw = null;
  }
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const cars = [STARTER_CAR, ...(Array.isArray(o.cars) ? o.cars.filter((c): c is string => typeof c === 'string' && CAR_IDS.has(c) && c !== STARTER_CAR) : [])];
  const best: Record<string, Best> = {};
  if (o.best && typeof o.best === 'object' && !Array.isArray(o.best)) {
    for (const [id, b] of Object.entries(o.best as Record<string, unknown>)) {
      const x = b as Partial<Best> | null;
      if (id.length > 63 || !RUN_ID.test(id) || RESERVED.has(id) || !x || typeof x !== 'object') continue;
      if (finite(x.time, 0.1, 86400) && finite(x.net, -MAX_PESOS, MAX_PESOS)) best[id] = { time: x.time, net: Math.round(x.net * 100) / 100 };
    }
  }
  return {
    v: 1,
    seenWelcome: o.seenWelcome === true,
    pesos: finite(o.pesos, 0, MAX_PESOS) ? Math.round(o.pesos * 100) / 100 : 0,
    cars: [...new Set(cars)],
    car: typeof o.car === 'string' && cars.includes(o.car) ? o.car : STARTER_CAR,
    best,
    runs: finite(o.runs, 0, 1e7) ? Math.floor(o.runs) : 0,
    busted: finite(o.busted, 0, 1e7) ? Math.floor(o.busted) : 0,
    escaped: finite(o.escaped, 0, 1e7) ? Math.floor(o.escaped) : 0,
    bestGetaway: finite(o.bestGetaway, 0, TOP_LEVEL) ? Math.floor(o.bestGetaway) : 0,
    chases: Array.isArray(o.chases) ? o.chases.slice(0, LAST_CHASES).flatMap(parseChase) : [],
    longestChase: finite(o.longestChase, 0, 86400) ? o.longestChase : 0,
    copsDisabled: finite(o.copsDisabled, 0, 1e7) ? Math.floor(o.copsDisabled) : 0,
    chaseEarnings: finite(o.chaseEarnings, 0, MAX_PESOS) ? o.chaseEarnings : 0,
  };
}

/** Kamote Mode: a chase that just ended, kept for the clips and the records. */
export function recordChase(save: Save, c: ChaseRecord): Save {
  return {
    ...save,
    chases: [c, ...save.chases].slice(0, LAST_CHASES),
    longestChase: Math.max(save.longestChase, c.time),
    copsDisabled: save.copsDisabled + c.disabled,
    chaseEarnings: Math.min(MAX_PESOS, save.chaseEarnings + (c.away ? c.pesos : 0)),
  };
}

/** Kamote Mode: a fine paid (the wallet can't go below zero) after a bust. */
export function payFine(save: Save, fine: number): Save {
  const pesos = Math.round(Math.max(0, save.pesos - fine) * 100) / 100;
  return { ...save, pesos, busted: save.busted + 1 };
}

/** Kamote Mode: a getaway's payout (up to the cap), and the best alert level got away from. */
export function creditGetaway(save: Save, payout: number, level: number): Save {
  const pesos = Math.round(Math.min(MAX_PESOS, save.pesos + Math.max(0, payout)) * 100) / 100;
  return { ...save, pesos, escaped: save.escaped + 1, bestGetaway: Math.max(save.bestGetaway, Math.min(TOP_LEVEL, level)) };
}

/** Adds a run's pay (which can't take the wallet below zero or past the cap) and keeps its best. */
export function creditRun(save: Save, runId: string, net: number, time: number): Save {
  const prev = save.best[runId];
  const best = { time: prev ? Math.min(prev.time, time) : time, net: prev ? Math.max(prev.net, net) : net };
  const pesos = Math.round(Math.min(MAX_PESOS, Math.max(0, save.pesos + net)) * 100) / 100;
  return { ...save, pesos, best: { ...save.best, [runId]: best }, runs: save.runs + 1 };
}

/** Buys a car if it's ready, not owned and affordable; otherwise the save as it was. */
export function buyCar(save: Save, id: string): Save {
  const car = CARS.find((c) => c.id === id);
  if (!car || !car.ready || save.cars.includes(id) || save.pesos < car.price) return save;
  return { ...save, pesos: Math.round((save.pesos - car.price) * 100) / 100, cars: [...save.cars, id], car: id };
}

/** The bits of `Storage` used here, so tests can pass a plain object. */
export interface SaveStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** The browser's storage, or nothing where it's unavailable (private modes, sandboxed frames). */
export function browserStorage(): SaveStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSave(storage: SaveStorage | null = browserStorage()): Save {
  try {
    return parseSave(storage?.getItem(SAVE_KEY) ?? null);
  } catch {
    return { ...NEW_SAVE };
  }
}

export function writeSave(save: Save, storage: SaveStorage | null = browserStorage()) {
  try {
    storage?.setItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    // Full or unavailable: progress just isn't kept.
  }
}
