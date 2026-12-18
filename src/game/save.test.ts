import { describe, expect, it } from 'vitest';
import { buyCar, creditGetaway, creditRun, loadSave, MAX_PESOS, NEW_SAVE, parseSave, payFine, recordChase, SAVE_KEY, writeSave, type ChaseRecord, type Save, type SaveStorage } from './save';
import { CARS } from './cars';

const memory = (): SaveStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

describe('save', () => {
  it('starts fresh with nothing stored, broken JSON or the wrong shape', () => {
    for (const text of [null, '', '{', 'null', '42', '"x"', '[]']) expect(parseSave(text)).toEqual(NEW_SAVE);
  });

  it('keeps valid fields and drops wrong types', () => {
    expect(parseSave('{"seenWelcome":true}').seenWelcome).toBe(true);
    expect(parseSave('{"seenWelcome":"yes"}').seenWelcome).toBe(false);
  });

  it('round-trips through storage, and copes with storage that throws', () => {
    const s = memory();
    writeSave({ ...NEW_SAVE, seenWelcome: true }, s);
    expect(JSON.parse(s.data.get(SAVE_KEY)!)).toEqual({ ...NEW_SAVE, seenWelcome: true });
    expect(loadSave(s).seenWelcome).toBe(true);
    const broken: SaveStorage = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('full');
      },
    };
    expect(loadSave(broken)).toEqual(NEW_SAVE);
    expect(() => writeSave(NEW_SAVE, broken)).not.toThrow();
    expect(loadSave(null)).toEqual(NEW_SAVE);
  });

  it('clamps the wallet, drops unknown cars and bad best times, and always owns the starter', () => {
    const s = parseSave(JSON.stringify({ pesos: -50, cars: ['supercar', 'hovercraft', 7], car: 'hovercraft', best: { a: { time: 61.5, net: 812.345 }, b: { time: -1, net: 5 }, c: 'x' }, runs: 2.7 }));
    expect(s.pesos).toBe(0);
    expect(s.cars).toEqual(['hot-hatch', 'supercar']);
    expect(s.car).toBe('hot-hatch');
    expect(s.best).toEqual({ a: { time: 61.5, net: 812.35 } });
    expect(s.runs).toBe(2);
    expect(parseSave(JSON.stringify({ pesos: 1e12 })).pesos).toBe(0);
    expect(parseSave(JSON.stringify({ pesos: 'lots' })).pesos).toBe(0);
  });

  it('shrugs off hostile saves: prototype keys, NaN and huge numbers, nested junk, wrong types everywhere', () => {
    const hostile = [
      '{"__proto__":{"pesos":5},"best":{"__proto__":{"time":5,"net":1},"constructor":{"time":5,"net":1},"morning-parcels":{"time":40,"net":300}}}',
      '{"pesos":-5,"runs":-1,"cars":"supercar","car":{"toString":1},"best":[1,2,3],"seenWelcome":"yes"}',
      '{"pesos":1e400,"runs":1e400,"best":{"a":{"time":"NaN","net":null},"b":null,"c":[1]}}',
      '{"pesos":"NaN","cars":[null,{},["supercar"],"hot-hatch","supercar","supercar","not-a-car"]}',
      '[1,2,3]',
      '"just a string"',
      'null',
      '{"best":{"' + 'x'.repeat(5000) + '":{"time":5,"net":1}}}',
    ];
    for (const text of hostile) {
      const s = parseSave(text);
      expect(Object.getPrototypeOf(s)).toBe(Object.prototype);
      expect(Object.getPrototypeOf(s.best)).toBe(Object.prototype);
      expect(Object.keys(s.best).every((k) => /^[a-z0-9-]+$/.test(k) && k.length < 64)).toBe(true);
      expect(Number.isFinite(s.pesos) && s.pesos >= 0 && s.pesos <= MAX_PESOS).toBe(true);
      expect(Number.isInteger(s.runs) && s.runs >= 0).toBe(true);
      expect(s.cars[0]).toBe('hot-hatch');
      expect(s.cars.includes(s.car)).toBe(true);
      expect(typeof s.seenWelcome).toBe('boolean');
    }
    // Nothing leaked onto Object.prototype either.
    expect(({} as Record<string, unknown>).pesos).toBeUndefined();
    expect(({} as Record<string, unknown>).time).toBeUndefined();
    // And what was valid survived.
    expect(parseSave(hostile[0]).best['morning-parcels']).toEqual({ time: 40, net: 300 });
    expect(parseSave(hostile[3]).cars).toEqual(['hot-hatch', 'supercar']);
  });

  it('credits runs, keeps the best time and pay, and never goes below zero', () => {
    let s = creditRun(NEW_SAVE, 'r', 500.5, 90);
    s = creditRun(s, 'r', 300, 80);
    expect(s.pesos).toBeCloseTo(800.5);
    expect(s.best.r).toEqual({ time: 80, net: 500.5 });
    expect(s.runs).toBe(2);
    expect(creditRun(NEW_SAVE, 'r', -100, 50).pesos).toBe(0);
    expect(creditRun({ ...NEW_SAVE, pesos: MAX_PESOS }, 'r', 100, 50).pesos).toBe(MAX_PESOS);
  });

  it('moves a save from before the new lineup (the Sedan) to the Hot Hatch, keeping the rest', () => {
    const s = parseSave(JSON.stringify({ seenWelcome: true, pesos: 1234.5, cars: ['sedan'], car: 'sedan', runs: 3 }));
    expect(s.cars).toEqual(['hot-hatch']);
    expect(s.car).toBe('hot-hatch');
    expect(s.pesos).toBe(1234.5);
    expect(s.runs).toBe(3);
  });

  it('buys a car only when it is ready, not owned and affordable', () => {
    const ready = CARS.find((c) => c.id !== 'hot-hatch' && c.ready);
    const locked = CARS.find((c) => !c.ready);
    const rich = { ...NEW_SAVE, pesos: 1e6 };
    if (locked) expect(buyCar(rich, locked.id)).toBe(rich);
    expect(buyCar(rich, 'nope')).toBe(rich);
    expect(buyCar(rich, 'hot-hatch')).toBe(rich);
    expect(buyCar(rich, 'sedan')).toBe(rich);
    if (ready) {
      expect(buyCar({ ...NEW_SAVE, pesos: ready.price - 1 }, ready.id).cars).toEqual(['hot-hatch']);
      const bought = buyCar(rich, ready.id);
      expect(bought.cars).toContain(ready.id);
      expect(bought.pesos).toBe(1e6 - ready.price);
    }
  });
});

describe("Kamote Mode's fines and payouts", () => {
  it('pays a fine down to an empty wallet at most, and counts the busts', () => {
    const s = payFine({ ...NEW_SAVE, pesos: 2000 }, 3500);
    expect(s.pesos).toBe(0);
    expect(s.busted).toBe(1);
    expect(payFine({ ...NEW_SAVE, pesos: 12340 }, 6500).pesos).toBe(5840);
  });

  it('credits a getaway and keeps the best level got away from', () => {
    let s = creditGetaway(NEW_SAVE, 3050, 3);
    expect(s.pesos).toBe(3050);
    s = creditGetaway(s, 500, 1);
    expect([s.escaped, s.bestGetaway]).toEqual([2, 3]);
  });

  it('reads the counts back, and drops impossible ones', () => {
    expect(parseSave(JSON.stringify({ busted: 4, escaped: 2, bestGetaway: 3 }))).toMatchObject({ busted: 4, escaped: 2, bestGetaway: 3 });
    expect(parseSave(JSON.stringify({ busted: -1, escaped: 'x', bestGetaway: 9 }))).toMatchObject({ busted: 0, escaped: 0, bestGetaway: 0 });
  });

  it('keeps the last four chases, newest first, and the records over all of them', () => {
    const chase = (n: number, away = true): ChaseRecord => ({ away, level: 2, time: n * 10, violations: n, disabled: 1, pesos: 100 });
    let s: Save = NEW_SAVE;
    for (let n = 1; n <= 5; n++) s = recordChase(s, chase(n, n !== 3));
    expect(s.chases.map((c) => c.violations)).toEqual([5, 4, 3, 2]);
    expect([s.longestChase, s.copsDisabled, s.chaseEarnings]).toEqual([50, 5, 400]);
    expect(parseSave(JSON.stringify(s))).toEqual(s);
    expect(parseSave(JSON.stringify({ chases: [{ level: 9 }, null, chase(1)], longestChase: -2 }))).toMatchObject({ chases: [chase(1)], longestChase: 0 });
  });
});
