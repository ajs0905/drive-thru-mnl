/**
 * The chase's director, headless: one play at a time, a warning before every strike, the
 * breather after a hit, who gets which spot, and what each level can do. The cops here go
 * straight to the spot they're given; the real driving: tests/chaseSim.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { Point } from '../../map/types';
import { aheadSlot, slotPoint, type SlotName } from '../pursuit';
import { assignSlots, Director, DIRECTOR, DRIVING, inPlace, SLOT_KEEP, type DirectorCop, type DirectorWorld, type Phase, type PlayName, type SetUps } from './director';
import { LEVELS, tacticsAt } from './levels';
import { RING } from './ring';

const DT = 1 / 30;
const NONE: SetUps = { set: () => null, busy: () => false };

function seeded(seed = 7): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/** A chase down a straight road: `n` cops that drive to their spots, the player at `speed`. */
function chase(level: number, n: number, o: { seed?: number; setUps?: SetUps; speed?: number; suvs?: number } = {}) {
  const d = new Director(seeded(o.seed));
  d.clear();
  const player = { p: [0, 0] as Point, heading: 0, speed: o.speed ?? 20, z: 0 };
  const cops: DirectorCop[] = Array.from({ length: n }, (_, i) => ({ id: i + 1, kind: 'highway-sedan' as const, suv: i < (o.suvs ?? 0), p: [-12 - i * 8, i % 2 ? 1.5 : -1.5] as Point }));
  const w: DirectorWorld = { player, level, seen: true, cops, road: { w: 12, left: -2 } };
  let time = 0;
  /** One frame; `stay`: the cops go on as they were instead of to their spots. */
  const step = (stay = false) => {
    player.p[0] += player.speed * DT;
    for (const c of cops) {
      c.p[0] += player.speed * DT;
      const part = d.part(c.id);
      if (stay) continue;
      const at = slotPoint(part.slot, player, part.fit);
      const back = part.slot === 'behind' && !part.in ? 8 + part.queue * 6 : 0;
      const [dx, dy] = [at[0] - back - c.p[0], at[1] - c.p[1]];
      const l = Math.hypot(dx, dy) || 1;
      const v = Math.min(l, 14 * DT);
      c.p[0] += (dx / l) * v;
      c.p[1] += (dy / l) * v;
    }
    d.step(w, DT, o.setUps ?? NONE);
    time += DT;
  };
  return { d, w, player, cops, step, now: () => time };
}

describe('the rhythm', () => {
  it('follows, gets in place, warns, strikes: in that order, only cops in the play ever striking, one play at a time', () => {
    for (const level of [1, 2, 3, 4]) {
      const c = chase(level, 8);
      const seen: Phase[] = [];
      for (let t = 0; t < 120; t += DT) {
        c.step();
        if (seen[seen.length - 1] !== c.d.phase) seen.push(c.d.phase);
        for (const k of c.cops) {
          const part = c.d.part(k.id);
          if (part.move || part.ahead !== 'keep') expect(c.d.phase).toBe('strike');
          if (part.move) expect(part.in).toBe(true);
        }
      }
      expect(seen).toContain('strike');
      seen.forEach((p, i) => {
        if (p === 'strike') expect(seen[i - 1]).toBe('tell');
        if (p === 'tell') expect(seen[i - 1]).toBe('form');
      });
    }
  });

  it('holds its warning for as long as the level says, shorter at higher ones', () => {
    for (let i = 1; i < LEVELS.length; i++) {
      expect(LEVELS[i].tell).toBeLessThan(LEVELS[i - 1].tell);
      expect(LEVELS[i].breather).toBeLessThan(LEVELS[i - 1].breather);
      expect(LEVELS[i].calm).toBeLessThan(LEVELS[i - 1].calm);
    }
    const c = chase(2, 5);
    let told = 0;
    for (let t = 0; t < 60 && c.d.phase !== 'strike'; t += DT) {
      c.step();
      if (c.d.phase === 'tell') told += DT;
      else if (c.d.phase === 'form') told = 0;
    }
    expect(told).toBeGreaterThan(tacticsAt(2).tell - 0.1);
  });

  it('at levels 1 and 2, after a hit nobody touches the player until they are driving again, and the breather on top', () => {
    const c = chase(2, 6);
    for (let t = 0; t < 60 && c.d.phase !== 'strike'; t += DT) c.step();
    c.d.end(1, true);
    const at = c.now();
    // Spun round: standing still for a while.
    c.player.speed = 0;
    while (c.now() - at < 2) c.step(true);
    expect(c.d.sparing).toBe(true);
    c.player.speed = 20;
    let free = 0;
    while (!free && c.now() - at < 20) {
      c.step(true);
      for (const k of c.cops) expect(c.d.part(k.id).move).toBeNull();
      if (!c.d.sparing) free = c.now();
    }
    expect(free - at).toBeGreaterThan(2 + tacticsAt(2).breather);
    // Never driving off isn't a way to be left alone.
    const still = chase(2, 6);
    for (let t = 0; t < 60 && still.d.phase !== 'strike'; t += DT) still.step();
    still.d.end(1, true);
    still.player.speed = 0;
    const hit = still.now();
    while (still.d.sparing || still.now() - hit < 1) still.step(true);
    expect(still.now() - hit).toBeLessThan(DRIVING.most + tacticsAt(2).breather + 1.5);
  });

  it('from level 3 on goes straight for a box after a hit, with no more knocks for a while', () => {
    for (const level of [3, 4, 5]) {
      const L = tacticsAt(level);
      const c = chase(level, 8, { seed: 4 });
      const knocking = () => c.d.phase === 'strike' && ['pit', 'curb', 'squeeze', 'nudge'].includes(c.d.play!.name);
      for (let t = 0; t < 200 && !knocking(); t += DT) c.step();
      expect(knocking()).toBe(true);
      c.d.end(1, true);
      const hit = c.now();
      let boxed = 0;
      while (c.now() - hit < L.spare - 0.2) {
        c.step();
        if (c.now() - hit > 0.6) expect(knocking()).toBe(false);
        expect(c.d.sparing || c.now() - hit < 0.6).toBe(true);
        if (!boxed && c.d.play?.name === 'box') boxed = c.now() - hit;
      }
      expect(boxed).toBeGreaterThan(0);
      expect(boxed).toBeLessThan(Math.max(DIRECTOR.together, L.boxIn!) + DIRECTOR.boxAgain + 0.2);
    }
  });

  it('brake checks with a warning at level 2, without one from 3, two side by side in the manhunt, and a box after it from 4', () => {
    const only = (level: number) => {
      const was = LEVELS[level - 1].plays;
      LEVELS[level - 1].plays = { check: 1 };
      try {
        const c = chase(level, 8);
        let told = 0;
        let stopping = 0;
        for (let t = 0; t < 60 && c.d.phase !== 'strike'; t += DT) {
          c.step();
          told = c.d.phase === 'tell' ? told + DT : c.d.phase === 'form' ? 0 : told;
        }
        stopping = c.cops.filter((k) => c.d.part(k.id).ahead === 'stop').length;
        while (c.d.phase === 'strike') c.step();
        for (let t = 0; t < 0.5; t += DT) c.step();
        return { told, stopping, next: c.d.play?.name ?? null };
      } finally {
        LEVELS[level - 1].plays = was;
      }
    };
    expect(only(2).told).toBeGreaterThan(1);
    expect(only(3)).toEqual({ told: expect.closeTo(0, 0), stopping: 1, next: null });
    expect(only(4)).toMatchObject({ stopping: 1, next: 'box' });
    expect(only(5)).toMatchObject({ stopping: 2, next: 'box' });
    expect(only(5).told).toBeLessThan(0.1);
  });

  it('never makes the same play twice in a row, and knows more of them at higher levels', () => {
    const plays = (level: number) => {
      const c = chase(level, 8, { setUps: { set: () => [99], busy: () => false } });
      const list: PlayName[] = [];
      let play = c.d.play;
      for (let t = 0; t < 600; t += DT) {
        c.step();
        if (c.d.play && c.d.play !== play) list.push(c.d.play.name);
        play = c.d.play;
      }
      return list;
    };
    expect(new Set(plays(1))).toEqual(new Set(['nudge']));
    const top = plays(4);
    top.forEach((p, i) => p !== 'roadblock' && p !== 'hammer' && i && expect(p).not.toBe(top[i - 1]));
    // Beside those set up ahead: these six.
    expect(new Set(top)).toEqual(new Set(['pit', 'curb', 'squeeze', 'check', 'rolling', 'box']));
    expect(new Set(plays(2))).not.toContain('box');
  });
});

describe('a play', () => {
  it('is called off when the player gets out of it before it is in place, and goes back to closing in when they brake out of the warning', () => {
    const c = chase(2, 4);
    for (let t = 0; t < 60 && c.d.phase !== 'form'; t += DT) c.step();
    for (let t = 0; t < DIRECTOR.form + 1 && c.d.phase === 'form'; t += DT) c.step(true);
    expect(c.d.phase).toBe('follow');
    for (let t = 0; t < 60 && c.d.phase !== 'tell'; t += DT) c.step();
    for (const k of c.cops) k.p = [c.player.p[0] + 70, 0];
    for (let t = 0; t < 1 && c.d.phase === 'tell'; t += DT) c.step(true);
    expect(c.d.phase).toBe('form');
  });

  it('a box or a rolling block is held for a while, slowing the player down, some ending in a full stop with a push from behind', () => {
    let [held, halted, pushed] = [0, 0, 0];
    for (let seed = 1; seed < 40; seed++) {
      const c = chase(4, 8, { seed });
      for (let t = 0; t < 60; t += DT) {
        c.step();
        const play = c.d.play;
        if (!play || c.d.phase !== 'strike' || (play.name !== 'box' && play.name !== 'rolling')) continue;
        held = Math.max(held, c.d.time);
        c.player.speed = Math.max(9, c.player.speed - 3 * DT);
        const ahead = c.cops.map((k) => c.d.part(k.id)).filter((p) => p.ahead !== 'keep');
        expect(ahead.length).toBeGreaterThan(0);
        if (ahead.some((p) => p.ahead === 'stop')) halted++;
        if (c.cops.some((k) => c.d.part(k.id).move === 'pin')) pushed++;
      }
    }
    expect(held).toBeGreaterThan(tacticsAt(4).hold[0]);
    expect(held).toBeLessThan(tacticsAt(4).hold[1] + DIRECTOR.haltFor + 0.5);
    expect(halted).toBeGreaterThan(0);
    expect(pushed).toBeGreaterThan(0);
  });

  it('pushes the player toward the nearer curb, from the open side', () => {
    for (const [left, side] of [[3, 'right'], [-3, 'left']] as const) {
      const c = chase(2, 5);
      c.w.road = { w: 12, left };
      for (let t = 0; t < 200 && c.d.play?.name !== 'curb'; t += DT) c.step();
      expect(c.d.play!.cops[0].slot).toBe(side);
    }
  });

  it('set up out of sight, goes on beside the others: the rest keep making their own', () => {
    let busy = true;
    const c = chase(4, 6, { setUps: { set: (p) => (p === 'headon' || p === 'roadblock' ? [50] : null), busy: () => busy } });
    for (let t = 0; t < 60 && !c.d.setup; t += DT) c.step();
    expect(c.d.setup).not.toBeNull();
    let struck = 0;
    for (let t = 0; t < 24; t += DT) {
      c.step();
      if (c.d.phase === 'strike') struck++;
    }
    expect(struck).toBeGreaterThan(0);
    expect(c.d.setup).not.toBeNull();
    busy = false;
    c.step();
    expect(c.d.setup).toBeNull();
  });

  it('starts nothing new with the player nearly at one set up ahead', () => {
    const c = chase(4, 6, { setUps: { set: (p) => (p === 'headon' || p === 'roadblock' ? [50] : null), busy: () => true, near: () => true } });
    for (let t = 0; t < 60 && !c.d.setup; t += DT) c.step();
    for (let t = 0; t < 2; t += DT) c.step();
    for (let t = 0; t < 22; t += DT) {
      c.step();
      expect(c.d.phase).not.toBe('form');
    }
  });

  it('a block is given up once the player has turned off and left its front cop behind', () => {
    const c = chase(4, 8);
    const front = () => c.d.play?.cops.find((k) => k.slot.startsWith('ahead'));
    for (let t = 0; t < 200 && !(front() && c.d.phase === 'form' && c.cops.find((k) => k.id === front()!.id)!.p[0] > c.player.p[0] + 1); t += DT) c.step();
    c.step();
    const play = c.d.play!;
    expect(play).not.toBeNull();
    for (const k of c.cops) k.p = [c.player.p[0] - 25, 0];
    c.step(true);
    expect(c.d.play).not.toBe(play);
  });

  it('sets no roadblock soon after a hit, and no play at all for a player nobody sees', () => {
    const asked: number[] = [];
    let now = 0;
    const c = chase(4, 6, { setUps: { set: (p) => (p === 'roadblock' || p === 'hammer' ? (asked.push(now), [50]) : null), busy: () => false } });
    for (let t = 0; t < 4; t += DT) c.step();
    c.d.end(1, true);
    const hit = (now = c.now());
    for (let t = 0; t < DIRECTOR.roadblockAfter - 0.5; t += DT) {
      c.step();
      now = c.now();
    }
    expect(asked.filter((t) => t >= hit)).toEqual([]);
    const blind = chase(4, 6);
    blind.w.seen = false;
    for (let t = 0; t < 40; t += DT) {
      blind.step();
      expect(blind.d.play).toBeNull();
    }
  });
});

describe('the pack', () => {
  it('has at most two at the rear corners with the one behind, the rest in rows further back, each with a place of its own', () => {
    for (const level of [1, 2, 3, 4, 5]) {
      const c = chase(level, 8);
      for (let t = 0; t < 30; t += DT) {
        c.step();
        const support = c.cops.map((k) => c.d.part(k.id)).filter((p) => !p.in);
        const flankers = support.filter((p) => p.slot !== 'behind' && p.fit !== 'scout' && p.fit !== 'far');
        expect(flankers.length).toBeLessThanOrEqual(2);
        expect(new Set(flankers.map((p) => p.slot)).size).toBe(flankers.length);
        const queue = support.filter((p) => p.slot === 'behind').map((p) => p.queue);
        expect(new Set(queue).size).toBe(queue.length);
      }
    }
  });

  it('has one a long way down the road drive on ahead until the player comes up, and leaves the places in front to cops that can hold them', () => {
    const c = chase(5, 8);
    for (let t = 0; t < 2; t += DT) c.step();
    const [first, second] = c.cops;
    const place = (k: (typeof c.cops)[number], along: number) => (k.p = [c.player.p[0] + along * Math.cos(c.player.heading), c.player.p[1] + along * Math.sin(c.player.heading)]);
    c.player.speed = 45;
    for (let t = 0; t < 2; t += DT) {
      place(first, 250);
      c.cops.slice(1).forEach((k, i) => place(k, -20 - i * 6));
      c.step();
    }
    const part = c.d.part(first.id);
    expect(part.in || part.fit === 'lead').toBe(true);
    expect(part.slot.startsWith('ahead')).toBe(true);
    // Nobody back there gets past at that speed: at most the one in a slingshot is sent to.
    expect(c.cops.slice(1).filter((k) => !c.d.part(k.id).in && c.d.part(k.id).slot.startsWith('ahead')).length).toBeLessThanOrEqual(1);
    expect(second.id).not.toBe(first.id);
  });

  it('keeps someone well ahead of the player from alert 3 on, whatever play is on, and never at the cost of the one right behind', () => {
    for (const level of [1, 2, 3, 4, 5]) {
      const c = chase(level, 9);
      let [van, inPlay] = [0, 0];
      for (let t = 0; t < 30; t += DT) {
        c.step();
        const far = c.cops.filter((k) => c.d.part(k.id).fit === 'far');
        expect(far.length).toBeLessThanOrEqual(LEVELS[level - 1].van ?? 0);
        if (far.length) van++;
        if (far.length && c.d.play && !far.some((k) => c.d.part(k.id).in)) inPlay++;
      }
      if (level < 3) expect(van).toBe(0);
      else expect(inPlay).toBeGreaterThan(0);
    }
    // Hardly anyone there: behind them first.
    const few = chase(4, 3);
    for (let t = 0; t < 10; t += DT) {
      few.step();
      expect(few.cops.some((k) => few.d.part(k.id).fit === 'far')).toBe(false);
    }
  });

  it('moves the next one up when a closer cop drops out', () => {
    const c = chase(4, 7);
    for (let t = 0; t < 4; t += DT) c.step();
    const back = () => c.cops.map((k) => c.d.part(k.id)).filter((p) => !p.in && p.slot === 'behind').map((p) => p.queue);
    const was = Math.max(...back());
    const lead = c.cops.find((k) => c.d.part(k.id).slot === 'behind' && c.d.part(k.id).queue === 0)!;
    c.cops.splice(c.cops.indexOf(lead), 1);
    for (let t = 0; t < 1; t += DT) c.step();
    expect(back()).toContain(0);
    expect(Math.max(...back())).toBeLessThanOrEqual(was);
  });
});

describe('the manhunt', () => {
  it("sends its rammer about every half a minute or so, and never by the plays' odds", () => {
    const at: number[] = [];
    let now = 0;
    const c = chase(5, 8, { seed: 3, setUps: { set: (p) => (p === 'headon' ? (at.push(now), [99]) : null), busy: () => false } });
    for (; now < 200; now += DT) c.step();
    expect(at.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < at.length; i++) expect(at[i] - at[i - 1]).toBeGreaterThan(tacticsAt(5).rammer! * 0.85);
    expect(tacticsAt(5).plays.headon).toBeUndefined();
  });

});

describe('the box', () => {
  /** The first box that closes in: its places as it does, and 2 s on. */
  const box = (level: number, w: Partial<DirectorWorld> = {}, n = 8) => {
    const was = LEVELS[level - 1].plays;
    LEVELS[level - 1].plays = { box: 1 };
    try {
      const c = chase(level, n, { seed: 3 });
      Object.assign(c.w, w);
      for (let t = 0; t < 60 && c.d.phase !== 'strike'; t += DT) c.step();
      const slots = () => (c.d.play?.cops ?? []).map((k) => k.slot).sort();
      const at = slots();
      for (let t = 0; t < 2; t += DT) c.step();
      return { at, later: slots() };
    } finally {
      LEVELS[level - 1].plays = was;
    }
  };

  it('leaves a side open at level 3, shuts it fast at 4, and is shut all round in the manhunt', () => {
    // The player is right of the middle (`left` -2): the side with more road is their left.
    expect(box(3)).toEqual({ at: ['ahead', 'behind', 'right'], later: ['ahead', 'behind', 'right'] });
    expect(box(4)).toEqual({ at: ['ahead', 'behind', 'right'], later: ['ahead', 'behind', 'left', 'right'] });
    const top = box(5).at;
    expect(top.filter((s) => ['left', 'right'].includes(s)).length).toBe(2);
    expect(top.length).toBe(6);
  });

  it('takes a wall for one of its sides: the third cop pins the player against it', () => {
    for (const level of [3, 4, 5]) expect(box(level, { walls: [true, false], road: { w: 9, left: 2 } })).toEqual({ at: ['ahead', 'behind', 'right'], later: ['ahead', 'behind', 'right'] });
  });

  it('starts with the cops there are, the others joining as they come', () => {
    expect(box(3, {}, 2).at).toEqual(['ahead', 'behind']);
  });
});

describe('getting in front', () => {
  const straight = { straight: 100, junction: Infinity };

  it('sends one cop at a time surging past on a straight, with nobody ahead, never at levels 1 and 2', () => {
    for (const level of [1, 2, 3, 4, 5]) {
      const c = chase(level, 6, { seed: 5 });
      Object.assign(c.w, straight);
      let slung = 0;
      for (let t = 0; t < 40; t += DT) {
        // Whoever gets ahead drops back again.
        for (const k of c.cops) if (k.p[0] - c.player.p[0] > 14) k.p[0] = c.player.p[0] - 12;
        c.step();
        const now = c.cops.filter((k) => c.d.part(k.id).sling);
        expect(now.length).toBeLessThanOrEqual(1);
        for (const k of now) expect(aheadSlot(c.d.part(k.id).slot)).toBe(true);
        slung += now.length;
      }
      if (level < 3) expect(slung).toBe(0);
      else expect(slung).toBeGreaterThan(0);
    }
    // Not into a bend.
    const bend = chase(4, 6, { seed: 5 });
    Object.assign(bend.w, { straight: 30 });
    for (let t = 0; t < 40; t += DT) {
      bend.step();
      expect(bend.cops.some((k) => bend.d.part(k.id).sling)).toBe(false);
    }
  });

  it('has the cops beside the player shut the next lane before a junction, or with something in their way', () => {
    const c = chase(3, 6);
    for (let t = 0; t < 3; t += DT) c.step();
    const fits = () => c.cops.map((k) => c.d.part(k.id)).filter((p) => p.slot === 'left' || p.slot === 'right').map((p) => p.fit);
    expect(fits().length).toBeGreaterThan(0);
    expect(fits()).not.toContain('block');
    c.w.junction = 20;
    c.step();
    expect(fits()).toContain('block');
    c.w.junction = 200;
    c.step();
    expect(fits()).not.toContain('block');
    c.d.choke();
    c.step();
    expect(fits()).toContain('block');
  });
});

describe('round a stopped player', () => {
  it('closes the ring, the ones ahead stopping in the way; from level 2 one pushes in', () => {
    for (const level of [1, 3]) {
      const c = chase(level, 6);
      c.player.speed = 0;
      for (let t = 0; t < 8; t += DT) c.step();
      expect(c.d.phase).toBe('surround');
      const parts = c.cops.map((k) => c.d.part(k.id));
      expect(new Set(parts.map((p) => p.slot)).size).toBeGreaterThan(2);
      // Level 1 only waits round them; from 2 on each has a side of the ring, and leans in there.
      expect(parts.filter((p) => p.ring).length).toBe(level < 2 ? 0 : RING.sides[level - 1]);
      expect(parts.filter((p) => p.move === 'pin').length).toBe(0);
      c.player.speed = 12;
      for (let t = 0; t < 1; t += DT) c.step(true);
      expect(c.d.phase).toBe('follow');
    }
  });

  it('makes a rolling block of cars set up ahead when the cops behind cannot, and closes the ring once it has stopped the player', () => {
    const c = chase(3, 2, { seed: 7, setUps: { set: (p) => (p === 'rolling' ? [50, 51] : null), busy: () => false } });
    Object.assign(c.w, { straight: 100, junction: Infinity });
    for (const k of c.cops) k.p[0] = c.player.p[0] - 200;
    let on = false;
    for (let t = 0; t < 60 && !on; t += DT) {
      for (const k of c.cops) k.p[0] = c.player.p[0] - 200;
      c.step();
      on = c.d.play?.ahead === true;
    }
    expect(on).toBe(true);
    expect(c.d.play!.cops.map((k) => k.slot)).toEqual(['ahead-left', 'ahead-right']);
  });

  it('at the top levels leads one in ahead while the others go on, and makes it the play once the player is on it', () => {
    let asked = false;
    const c = chase(4, 4, { seed: 7, setUps: { set: (p) => (p === 'rolling' ? ((asked = true), [50, 51]) : null), busy: () => false } });
    Object.assign(c.w, { straight: 100, junction: Infinity });
    let meanwhile = false;
    let on = false;
    let lead = 200;
    for (let t = 0; t < 40 && !on; t += DT) {
      const was = asked;
      if (was && !c.cops.some((k) => k.id === 50)) c.cops.push(...[50, 51].map((id): DirectorCop => ({ id, kind: 'highway-sedan', suv: false, p: [0, 0] })));
      if (was) lead -= 12 * DT;
      for (const k of c.cops) if (k.id >= 50) k.p = [c.player.p[0] + lead, k.id === 50 ? 1.5 : -1.5];
      c.step();
      if (was && c.d.play && !c.d.play.ahead) meanwhile = true;
      on = c.d.play?.ahead === true;
    }
    expect(meanwhile).toBe(true);
    expect(on).toBe(true);
    expect(lead).toBeLessThan(120);
  });

  it('keeps each cop on its side when the player is nudged back (then given as turned round)', () => {
    const slots = (nudged: boolean) => {
      const c = chase(5, 6);
      c.player.speed = 0;
      for (let t = 0; t < 4; t += DT) c.step();
      if (nudged) {
        c.player.heading += Math.PI;
        Object.assign(c.player, { speed: 0.5, turned: true });
      }
      c.step(true);
      return c.cops.map((k) => c.d.part(k.id).slot);
    };
    expect(slots(true)).toEqual(slots(false));
  });

  it('starts a rolling block with one cop in front: it does not wait there for the other', () => {
    const c = chase(4, 3, { seed: 3 });
    let struck = false;
    for (let t = 0; t < 200 && !struck; t += DT) {
      c.step();
      const play = c.d.play;
      if (play?.name !== 'rolling') continue;
      // The second one never gets past.
      const late = play.cops.find((k) => k.slot === 'ahead-right');
      const cop = c.cops.find((k) => k.id === late?.id);
      if (cop) cop.p = [c.player.p[0] - 9, 2];
      struck = c.d.phase === 'strike';
    }
    expect(struck).toBe(true);
  });

  it('gives each spot to the nearest cop, who keeps it unless another is much nearer', () => {
    const me = { p: [0, 0] as Point, heading: 0, speed: 0, z: 0 };
    const p = (slot: SlotName) => slotPoint(slot, me);
    const cops = [{ id: 1, p: p('left') }, { id: 2, p: p('behind') }, { id: 3, p: p('right') }, { id: 4, p: p('ahead') }, { id: 5, p: [-60, 0] as Point }];
    const at = assignSlots(cops, me, 3);
    expect([1, 2, 3, 4, 5].map((id) => at.get(id))).toEqual(['left', 'behind', 'right', 'ahead', 'ahead-left']);
    expect([...assignSlots(cops, me, 1).values()].filter((s) => s !== 'behind').sort()).toEqual(['ahead', 'left']);
    const ahead = p('ahead');
    const two = [{ id: 1, p: [ahead[0] - 10, 0] as Point, slot: 'ahead' as const }, { id: 2, p: [ahead[0] - 2, 0] as Point }];
    expect(assignSlots(two, me, 1, ['ahead']).get(1)).toBe('ahead');
    two[0].p = [ahead[0] - SLOT_KEEP - 10, 0];
    expect(assignSlots(two, me, 1, ['ahead']).get(2)).toBe('ahead');
  });

  it('knows when a cop is in its spot', () => {
    expect(inPlace('rear-left', { along: -5, left: 2 }, 20)).toBe(true);
    expect(inPlace('rear-left', { along: -5, left: -2 }, 20)).toBe(false);
    expect(inPlace('ahead', { along: 16, left: 0 }, 20)).toBe(true);
    expect(inPlace('ahead', { along: -6, left: 0 }, 20)).toBe(false);
    expect(inPlace('right', { along: 0, left: -3.6 }, 20)).toBe(true);
  });
});
