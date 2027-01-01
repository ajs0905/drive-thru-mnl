/**
 * Trees and street fixtures (gates, parking booms, bollards, concrete blocks) as props.
 * Sizes are typical real ones; per-tree variation comes from the tree's size factor and
 * a hash of its position, so every build looks the same.
 */
import { idUnit } from '../map/hash';
import type { Fixture, Tree } from '../map/types';
import type { Prop } from './props';
import { BROADLEAF_MODELS } from './treeShapes';

/** Simple trees (Low tier): a trunk and one 20-face crown, 38 triangles. */
export function treeProps(t: Tree): Prop[] {
  const [x, y] = t.p;
  const s = t.s;
  const tone = idUnit(`${x},${y}`);
  const rot = tone * Math.PI * 2;
  if (t.shape === 'palm') {
    return [
      { kind: 'palmTrunk', x, y, base: 0, size: [0.32 * s, 8 * s, 0.32 * s], rot, tone },
      { kind: 'crown', x, y, base: 7.5 * s, size: [5 * s, 1.4 * s, 5 * s], rot, tone },
    ];
  }
  return [
    { kind: 'trunk', x, y, base: 0, size: [0.4 * s, 3.2 * s, 0.4 * s], rot, tone },
    { kind: 'canopy', x, y, base: 2.3 * s, size: [5.2 * s, 4.2 * s, 5.2 * s], rot, tone },
  ];
}

/**
 * Detailed trees (Medium and High): one tree model per tree. Broadleaf trees pick one of
 * the three variants from the same position hash as their color and turn, scrambled so
 * variant and color don't go together. Palms lean up to 7 degrees; every tree's width
 * varies by up to 10%.
 */
export function treeModelProps(t: Tree): Prop[] {
  const [x, y] = t.p;
  const s = t.s;
  const tone = idUnit(`${x},${y}`);
  const rot = tone * Math.PI * 2;
  const spread = (Math.floor(tone * 7919) % 1000) / 1000;
  const w = s * (0.9 + 0.2 * spread);
  if (t.shape === 'palm') {
    const lean = ((Math.floor(tone * 104729) % 1000) / 1000) * 0.12;
    return [{ kind: 'palm', x, y, base: 0, size: [w, s, w], rot, tone, lean }];
  }
  const kind = BROADLEAF_MODELS[Math.floor(tone * 997) % BROADLEAF_MODELS.length];
  return [{ kind, x, y, base: 0, size: [w, s, w], rot, tone }];
}

export function fixtureProps(f: Fixture): Prop[] {
  const [x, y] = f.p;
  const tone = idUnit(`${f.kind}${x},${y}`);
  const ux = Math.cos(f.rot);
  const uy = Math.sin(f.rot);
  const at = (d: number): [number, number] => [x + ux * d, y + uy * d];
  const span = f.span ?? 0;
  switch (f.kind) {
    case 'gate': {
      // Two gate pillars either side of the opening; the gate itself stands open.
      const [ax, ay] = at(-(span / 2 + 0.25));
      const [bx, by] = at(span / 2 + 0.25);
      return [
        { kind: 'pillar', x: ax, y: ay, base: 0, size: [0.5, 2.4, 0.5], rot: f.rot, tone },
        { kind: 'pillar', x: bx, y: by, base: 0, size: [0.5, 2.4, 0.5], rot: f.rot, tone },
      ];
    }
    case 'boom': {
      // Post on one side, arm down across the lane (parking entrances).
      const [px, py] = at(-(span / 2 + 0.3));
      const [cx, cy] = at(-0.15);
      return [
        { kind: 'post', x: px, y: py, base: 0, size: [0.35, 1.1, 0.35], rot: f.rot, tone },
        { kind: 'boom', x: cx, y: cy, base: 0.9, size: [span + 0.3, 0.1, 0.1], rot: f.rot, tone },
      ];
    }
    case 'bollard':
      return [{ kind: 'bollard', x, y, base: f.y ?? 0, size: [0.24, 0.95, 0.24], rot: 0, tone }];
    case 'pier': {
      const base = f.y ?? 0;
      // Down into the ground a little, for a slope.
      return [
        { kind: 'pier', x, y, base: base - 0.15, size: [0.42, 1.57, 0.42], rot: f.rot, tone },
        { kind: 'pierCap', x, y, base: base + 1.42, size: [0.52, 0.1, 0.52], rot: f.rot, tone },
      ];
    }
    case 'block':
      return [{ kind: 'block', x, y, base: 0, size: [1.5, 0.8, 0.6], rot: f.rot, tone }];
  }
}
