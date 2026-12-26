import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DriveInput } from '../car/controls';
import type { PlayerCarId } from '../car/playerCars';
import { CAR_OPTIONS, torqueShare, type CarOptions } from './car';
import { modelCar, type Drivable } from './drivable';
import { rapierWorld } from './engines/rapier';
import { COP_HANDLING, PLAYER_HANDLING, axles, inertiaOf, type Handling } from './handling';
import { combine, lateralShare } from './tire';
import { add, dot, rotate, v3 } from './vec';
import type { PhysWorld } from './world';

beforeAll(async () => {
  await RAPIER.init();
});

const DT = 1 / 60;
type Version = 'rapier';
function world(v: Version): PhysWorld {
  void v;
  const w = rapierWorld(RAPIER);
  w.addFixed({ center: v3(0, -0.5, 0), half: v3(3000, 0.5, 3000), friction: 0.9 });
  return w;
}
const car = (w: PhysWorld, v: Version, h: Handling, speed = 0, z = 0, yaw = 0): Drivable => {
  void v;
  const c = modelCar(w, h, v3(0, 0, z), yaw);
  if (speed) c.reset(v3(0, 0, z), yaw, speed);
  return c;
};
const input = (throttle = 0, brake = 0, steer = 0, handbrake = false): DriveInput => ({ throttle, brake, steer, handbrake });
const along = (c: Drivable) => dot(c.body.linvel(), rotate(c.body.rotation(), v3(0, 0, 1)));
function drive(w: PhysWorld, c: Drivable, seconds: number, i: (t: number) => DriveInput, opts: CarOptions = CAR_OPTIONS, each?: (t: number) => void) {
  for (let t = 0; t < seconds; t += DT) {
    c.update(i(t), DT, opts);
    w.step(DT);
    each?.(t);
  }
}

describe('the tire', () => {
  const c = PLAYER_HANDLING['hot-hatch'].tires.front;
  it('grips most at its peak slip angle, then less as it slides', () => {
    expect(lateralShare(c, 0)).toBe(0);
    expect(lateralShare(c, c.peak)).toBeCloseTo(1);
    expect(lateralShare(c, c.peak * 0.5)).toBeLessThan(1);
    expect(lateralShare(c, c.peak * 4)).toBeLessThan(1);
    expect(lateralShare(c, Math.PI / 2)).toBeCloseTo(c.slide, 1);
  });
  it('shares one grip budget between drive and cornering, and slides past it', () => {
    expect(combine(1000, 0, 800, 0.8)).toEqual({ along: 0, across: 800, slipping: false });
    const both = combine(1000, 800, 800, 0.8);
    expect(Math.hypot(both.along, both.across)).toBeCloseTo(1000);
    const spinning = combine(1000, 1500, 800, 0.8);
    expect(spinning.slipping).toBe(true);
    expect(spinning.along).toBeCloseTo(800);
    expect(Math.abs(spinning.across)).toBeLessThan(800);
  });
});

describe('the engine', () => {
  it('pulls hardest at its peak torque', () => {
    const e = PLAYER_HANDLING.supercar.engine;
    expect(torqueShare(e, e.peak)).toBe(1);
    expect(torqueShare(e, e.idle)).toBeLessThan(1);
    expect(torqueShare(e, e.red)).toBeLessThan(1);
  });
});

describe('the handling', () => {
  it('puts more weight on the front of the front-wheel-drive Hot Hatch', () => {
    expect(PLAYER_HANDLING['hot-hatch'].drive.layout).toBe('fwd');
    expect(axles(PLAYER_HANDLING['hot-hatch']).frontShare).toBeGreaterThan(0.5);
    expect(axles(PLAYER_HANDLING.supercar).frontShare).toBeLessThan(0.5);
  });
});

describe('the car model', () => {
  const v: Version = 'rapier';
  it('stands on its wheels at rest, where it was put', () => {
    const w = world(v);
    const c = car(w, v, PLAYER_HANDLING['hot-hatch']);
    drive(w, c, 2, () => input());
    expect(Math.abs(c.body.position().y)).toBeLessThan(0.03);
    expect(Math.hypot(c.body.position().x, c.body.position().z)).toBeLessThan(0.05);
    expect(c.wheels().every((x) => x.contact)).toBe(true);
    w.dispose();
  });

  it.each(Object.keys(PLAYER_HANDLING))('drives %s to its top speed, in order of the three', (id) => {
    const h = (PLAYER_HANDLING as Record<string, Handling>)[id];
    const w = world(v);
    const c = car(w, v, h);
    let top = 0;
    drive(w, c, 40, () => input(1), CAR_OPTIONS, () => (top = Math.max(top, along(c))));
    expect(top).toBeGreaterThan(h.engine.top * 0.9);
    expect(top).toBeLessThan(h.engine.top * 1.03);
    w.dispose();
  });

  it('brakes from 100 km/h to a stop in under 45 m (held on, the brake then backs up, as in the game)', () => {
    const w = world(v);
    const c = car(w, v, PLAYER_HANDLING['hot-hatch'], 100 / 3.6);
    const z0 = c.body.position().z;
    let stopped: number | null = null;
    drive(w, c, 6, () => input(0, 1), CAR_OPTIONS, () => {
      if (stopped === null && along(c) < 0.3) stopped = c.body.position().z - z0;
    });
    expect(stopped).not.toBeNull();
    expect(stopped!).toBeLessThan(45);
    expect(along(c)).toBeLessThan(-2);
    w.dispose();
  });

  it('holds a handbrake drift without spinning out, and straightens up after', () => {
    const w = world(v);
    const c = car(w, v, PLAYER_HANDLING['compact-coupe'], 70 / 3.6);
    let peak = 0;
    drive(w, c, 5, (t) => (t < 0.6 ? input(0, 0, 1, true) : t < 2.5 ? input(0.7, 0, 0.5) : input(0.4, 0, 0)), CAR_OPTIONS, () => (peak = Math.max(peak, Math.abs(c.telemetry().slip))));
    expect(peak).toBeGreaterThan(0.3);
    expect(peak).toBeLessThan(1.2);
    expect(Math.abs(c.telemetry().slip)).toBeLessThan(0.2);
    w.dispose();
  });

  it('carries its mass at the height and place the handling gives, on every car', () => {
    const w = world(v);
    (Object.values({ ...PLAYER_HANDLING, ...COP_HANDLING }) as Handling[]).forEach((h, i) => {
      const body = w.addCar({ handling: h, mass: h.mass, inertia: inertiaOf(h), com: v3(0, h.cgHeight, h.cgZ) }, v3(i * 10, 0, 0), 0);
      const com = body.com();
      expect(com.x).toBeCloseTo(i * 10, 2);
      expect(com.y).toBeCloseTo(h.cgHeight, 2);
      expect(com.z).toBeCloseTo(h.cgZ, 2);
    });
    w.dispose();
  });

  /** One car alone on a flat road, from `kmh`: its biggest slide (degrees), when it last slid (s), its biggest lean (degrees) and its speed at the end over the start. */
  function look(id: PlayerCarId, kmh: number, seconds: number, i: (t: number) => DriveInput) {
    const w = world('rapier');
    const c = car(w, 'rapier', PLAYER_HANDLING[id], kmh / 3.6);
    // Into its gear.
    drive(w, c, 0.7, () => input(0.5));
    const from = along(c);
    const out = { slide: 0, until: 0, lean: 0, kept: 0 };
    drive(w, c, seconds, i, CAR_OPTIONS, (t) => {
      const v = c.body.linvel();
      const r = c.body.rotation();
      const left = rotate(r, v3(1, 0, 0));
      const slide = Math.abs((Math.atan2(dot(v, left), Math.max(1, along(c))) * 180) / Math.PI);
      out.slide = Math.max(out.slide, slide);
      if (slide > 4) out.until = t;
      out.lean = Math.max(out.lean, Math.abs((Math.asin(left.y) * 180) / Math.PI));
    });
    out.kept = along(c) / from;
    return out;
  }

  it('slides each car its own way on a tap of the handbrake: the supercars a little, MNL 06 the most and the longest', () => {
    const tap = (id: PlayerCarId) => look(id, 100, 5, (t) => (t < 0.25 ? input(1, 0, 1, true) : t < 0.8 ? input(1, 0, 1) : input(1)));
    const [playful, quick, planted] = [tap('sports-coupe'), tap('supercar'), tap('hypercar')];
    for (const s of [quick, planted]) {
      expect(s.slide).toBeLessThan(playful.slide * 0.65);
      expect(s.until).toBeLessThan(playful.until * 0.8);
      expect(s.kept).toBeGreaterThan(playful.kept);
    }
    expect(playful.slide).toBeLessThan(45);
  });

  it("steps MNL 09's tail out on the gas in a corner, never into a drift, and holds MNL 10 and the supercars", () => {
    const corner = (id: PlayerCarId) => look(id, 55, 4, () => input(1, 0, 1));
    const tail = corner('muscle-car').slide;
    expect(tail).toBeGreaterThan(6);
    expect(tail).toBeLessThan(12);
    for (const id of ['compact-coupe', 'supercar', 'hypercar'] as const) expect(corner(id).slide).toBeLessThan(tail - 1.5);
    // And MNL 10 pulls on through it where the Hot Hatch slows down.
    expect(corner('compact-coupe').kept).toBeGreaterThan(corner('hot-hatch').kept + 0.1);
  });

  it('leans the van and the jeepney the most, and keeps them on their wheels whipped left and right', () => {
    const whip = (id: PlayerCarId) => look(id, 85, 4, (t) => input(1, 0, Math.floor(t / 0.6) % 2 ? 1 : -1)).lean;
    for (const id of ['fb-van', 'jeepney'] as const) {
      expect(whip(id)).toBeGreaterThan(whip('hypercar') * 2.5);
      expect(whip(id)).toBeLessThan(8);
    }
  });

  it('slides on the handbrake without gliding: every car loses speed, and is straight again half a second after letting go', () => {
    for (const id of Object.keys(PLAYER_HANDLING) as PlayerCarId[]) {
      const w = world('rapier');
      const c = car(w, 'rapier', PLAYER_HANDLING[id], 110 / 3.6);
      drive(w, c, 0.5, () => input(0.5));
      const from = along(c);
      let slide = 0;
      drive(w, c, 1, () => input(0, 0, 1, true), CAR_OPTIONS, () => (slide = Math.max(slide, Math.abs(c.telemetry().slip))));
      const v = c.body.linvel();
      expect(slide).toBeGreaterThan(0.3);
      expect(slide).toBeLessThan(0.8);
      expect((from - Math.hypot(v.x, v.z)) * 3.6).toBeGreaterThan(30);
      drive(w, c, 0.5, () => input(0.6));
      expect(Math.abs(c.telemetry().slip)).toBeLessThan(0.13);
      drive(w, c, 0.3, () => input(0.6));
      expect(Math.abs(c.telemetry().yaw)).toBeLessThan(0.3);
      w.dispose();
    }
  });

  it('never spins on the brakes, steered as hard as it goes, and brakes first when it slides backwards', () => {
    for (const id of Object.keys(PLAYER_HANDLING) as PlayerCarId[]) for (const kmh of [70, 100]) {
      const w = world(v);
      const c = car(w, v, PLAYER_HANDLING[id], kmh / 3.6);
      drive(w, c, 0.5, () => input(1, 0, 1));
      let slide = 0;
      drive(w, c, 5, () => input(0, along(c) > 3 ? 1 : 0, 1), CAR_OPTIONS, () => { if (along(c) > 5) slide = Math.max(slide, Math.abs(c.telemetry().slip)); });
      expect(slide).toBeLessThan(0.45);
      w.dispose();
    }
    const w = world(v);
    const c = car(w, v, PLAYER_HANDLING.supercar, -15);
    drive(w, c, 1, () => input(0, 1));
    expect(along(c)).toBeGreaterThan(-9);
    w.dispose();
  });

  it('only slows on the handbrake under 40 km/h, with no drift', () => {
    const w = world(v);
    const c = car(w, v, PLAYER_HANDLING['compact-coupe'], 30 / 3.6);
    let drifting = false;
    drive(w, c, 1.5, () => input(0, 0, 1, true), CAR_OPTIONS, () => (drifting ||= c.telemetry().drifting));
    expect(drifting).toBe(false);
    expect(along(c)).toBeLessThan(30 / 3.6 - 3);
    w.dispose();
  });

  it('stops in a head-on with a Patrol Sedan instead of bouncing back, and stays the right way up', () => {
    const w = world(v);
    const s = 60 / 3.6;
    const p = car(w, v, PLAYER_HANDLING['hot-hatch'], s);
    const k = modelCar(w, COP_HANDLING['patrol-sedan']!, v3(0, 0, 40), Math.PI);
    k.reset(v3(0, 0, 40), Math.PI, s);
    let tilt = 0;
    for (let t = 0; t < 4; t += DT) {
      p.update(input(), DT);
      k.update(input(), DT);
      w.step(DT);
      tilt = Math.max(tilt, Math.acos(Math.min(1, rotate(p.body.rotation(), v3(0, 1, 0)).y)));
    }
    expect(Math.abs(along(p))).toBeLessThan(3);
    expect(tilt).toBeLessThan(0.2);
    w.dispose();
  });

  it('lifts its wheels onto a curb even at 140 km/h, instead of drawing them inside it', () => {
    const w = world(v);
    const curbs = [20, 24, 28].map((z) => ({ z, half: v3(1.6, 0.075, 0.25) }));
    for (const c of curbs) w.addFixed({ center: v3(0.6, 0.075, c.z), half: c.half, friction: 0.8 });
    const c = car(w, v, PLAYER_HANDLING['hot-hatch'], 140 / 3.6);
    const h = c.handling;
    let worst = 0;
    drive(w, c, 1.2, () => input(0.5), CAR_OPTIONS, () => {
      const p = c.body.position();
      const q = c.body.rotation();
      c.wheels().forEach((wv, i) => {
        const at = add(p, rotate(q, v3(h.wheels[i].x, wv.centerY, h.wheels[i].z)));
        for (const b of curbs) {
          if (Math.abs(at.x - 0.6) > 1.6) continue;
          const d = Math.max(0, Math.abs(at.z - b.z) - 0.25);
          if (d >= h.wheelRadius) continue;
          worst = Math.max(worst, 0.15 - (at.y - Math.sqrt(h.wheelRadius ** 2 - d * d)));
        }
      });
    });
    expect(worst).toBeLessThan(0.08);
    w.dispose();
  });

  it('feels even ground with a ray a wheel and a line a side at any speed, and the tires\' whole shape once there is something on it', () => {
    const w = world(v);
    w.addFixed({ center: v3(0.6, 0.075, 60), half: v3(1.6, 0.075, 0.25), friction: 0.8 });
    const c = car(w, v, PLAYER_HANDLING.hypercar, 190 / 3.6);
    const rays = { n: 0 };
    const body = c.body as unknown as { castDown: (...a: unknown[]) => unknown; clear: (...a: unknown[]) => unknown };
    for (const k of ['castDown', 'clear'] as const) {
      const cast = body[k].bind(body);
      body[k] = (...a) => (rays.n++, cast(...a));
    }
    const steps: { z: number; n: number }[] = [];
    drive(w, c, 2, () => input(1), CAR_OPTIONS, () => {
      steps.push({ z: c.body.position().z, n: rays.n });
      rays.n = 0;
    });
    // (The first quarter of a second it's still finding out.)
    const even = steps.filter((s, i) => i > 20 && (s.z < 55 || s.z > 98));
    expect(even.length).toBeGreaterThan(40);
    expect(Math.max(...even.map((s) => s.n))).toBeLessThanOrEqual(6);
    expect(Math.max(...steps.filter((s) => s.z > 55 && s.z < 65).map((s) => s.n))).toBeGreaterThan(30);
    w.dispose();
  });

  it('keeps props on the ground and out from under the car', () => {
    const w = world(v);
    const c = car(w, v, PLAYER_HANDLING['hot-hatch'], 100 / 3.6);
    const half = v3(0.9, 0.4, 0.4);
    const planter = w.addLoose({ center: v3(0.4, 0.401, 20), half, mass: 180, ccd: true, asleep: true });
    let lowest = Infinity;
    drive(w, c, 2, () => input(0.5), CAR_OPTIONS, () => (lowest = Math.min(lowest, planter.position().y)));
    expect(lowest).toBeGreaterThan(0.35);
    expect(c.body.position().y).toBeLessThan(0.5);
    w.dispose();
  });
});
