/**
 * Size budgets for the production build's chunks, gzipped (what a player downloads).
 * Vite's own "chunks larger than 500 kB" warning is a general rule of thumb for websites;
 * a 3D game's chunks are past it by design (three.js and React in the main chunk, the
 * Rapier physics engine, its WebAssembly packed into the JavaScript, in the Drive chunk).
 * What matters is that they don't grow by accident, so each has a budget a few percent
 * over its size when the budget was set. Raise a budget on purpose, with a reason, when
 * something worth the bytes goes in.
 */
import { gzipSync } from 'node:zlib';

export interface Budget {
  /** The chunk's name before Vite's hash (`index` for `index-C3AgT3qL.js`). */
  name: string;
  ext: 'js' | 'css';
  /** Gzipped kB (1000 bytes) allowed. */
  kb: number;
  why: string;
}

/**
 * Set 2026-11-17 at main 406.8 kB, Drive 862.0 kB, CSS 7.0 kB as this check measures them (Node's gzip; Vite's
 * build report counts a little more: 410.5 and 874.8 kB). Any other chunk gets `OTHER_KB`.
 *
 * Main raised 2026-12-12 from 430 to 470 kB at 443.1 kB: Kamote Mode's cop logic, chase, violations and parking
 * deck layouts run in the game session, which is in the main chunk. Moving them into the drive's chunk is v0.3 work.
 *
 * Drive raised 2026-12-29 from 70 to 74 kB at 70.6 kB: the cops' new driving (boxing a stopped player in, cutting off
 * one who breaks out) runs with the cops' cars, on top of the car effects before it. To 80 kB on 2026-12-30 at 76.4 kB:
 * cop cars drawn in three goes (scene/copModel.ts), about 3 kB for a fifth fewer draws in a manhunt.
 *
 * Main raised 2026-12-30 from 470 to 545 kB at 522.4 kB, Drive from 74 to 80 kB at 74.1 kB: the streets the road
 * generator lays, and C5 rebuilt after the real one (geometry/c5Works.ts alone is 33 kB). Both are drawn behind the menu, so
 * they're needed right away; what cars hit of them is in the drive.
 *
 * CSS back down 2026-12-19 from 11 to 9.5 kB at 8.4 kB: the old sign-style HUD, sheets and tickets are gone, and the
 * results' styles are in their own chunk.
 */
export const BUDGETS: Budget[] = [
  { name: 'index', ext: 'js', kb: 545, why: 'three.js, React, React Three Fiber, drei, the menus, map building, the streets and C5, and the game session, Kamote Mode included' },
  { name: 'Drive', ext: 'js', kb: 80, why: 'the drive: the car, traffic, props and Kamote Mode\'s scene (Rapier is its own chunk since the test track shares it)' },
  { name: 'rapier', ext: 'js', kb: 860, why: 'Rapier, loaded with the drive (its compat build packs the WebAssembly into the JavaScript); its own chunk because the test track (?lab) loads it too' },
  { name: 'index', ext: 'css', kb: 9.5, why: 'all the UI styles' },
];
export const OTHER_KB = 25;

export interface Chunk {
  file: string;
  /** Gzipped bytes. */
  gzip: number;
}

/** The chunk's name without its hash (8 characters, dashes included) and extension (`Drive-BpmFMAtp.js` -> `Drive`), and its extension. */
export function chunkName(file: string): { name: string; ext: string } {
  const base = file.split(/[\\/]/).pop() ?? file;
  const m = /^(.*)-[A-Za-z0-9_-]{8}\.(js|css)$/.exec(base) ?? /^(.*)\.(js|css)$/.exec(base);
  return m ? { name: m[1], ext: m[2] } : { name: base, ext: '' };
}

export function gzipSize(bytes: Uint8Array): number {
  return gzipSync(bytes).length;
}

export interface Row {
  file: string;
  kb: number;
  budget: number;
  over: boolean;
}

/** Each chunk against its budget (or `OTHER_KB`). */
export function checkBudgets(chunks: Chunk[], budgets: Budget[] = BUDGETS, other = OTHER_KB): Row[] {
  return chunks.map((c) => {
    const { name, ext } = chunkName(c.file);
    const budget = budgets.find((b) => b.name === name && b.ext === ext)?.kb ?? other;
    const kb = c.gzip / 1000;
    return { file: c.file, kb, budget, over: kb > budget };
  });
}
