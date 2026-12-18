/** The counts How it's built shows before the map is downloaded are the shipped map's. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { MAP_COUNTS } from '../src/ui/drive';

it('matches public/data/bgc.json', () => {
  const map = JSON.parse(readFileSync('public/data/bgc.json', 'utf8')) as { buildings: unknown[]; roads: unknown[] };
  expect(MAP_COUNTS).toEqual({ buildings: map.buildings.length, roads: map.roads.length });
});
