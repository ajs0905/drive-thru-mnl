/** Everything off about a map's streets (pipeline/roads/audit.ts), counted and listed: `npm run roads:audit [-- map.json out.json] [--quick]` (only the shapes and the paint). */
import { readFileSync, writeFileSync } from 'node:fs';
import { auditRoads } from '../pipeline/roads/audit';
import { auditLife } from '../pipeline/roads/auditLife';
import type { MapData } from '../src/map/types';

const quick = process.argv.includes('--quick');
const [input = 'public/data/bgc.json', output] = process.argv.slice(2).filter((a) => a !== '--quick');
const map = JSON.parse(readFileSync(input, 'utf8')) as MapData;
const list = [...auditRoads(map), ...(quick ? [] : auditLife(map))];
const by = new Map<string, typeof list>();
for (const f of list) by.set(f.check, [...(by.get(f.check) ?? []), f]);
console.log(`${list.length} things in ${by.size} kinds`);
for (const [k, l] of [...by].sort((a, b) => b[1].length - a[1].length)) console.log(`${String(l.length).padStart(5)}  ${k}   e.g. ${l.slice(0, 3).map((f) => `${f.at.join(', ')} (${f.note})`).join(' | ')}`);
if (output) writeFileSync(output, JSON.stringify(list));
