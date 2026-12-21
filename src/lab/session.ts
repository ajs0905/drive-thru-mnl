/**
 * One run of the test track: the world (Rapier with our car model), the player's car, a cop that can
 * be called in (head-on, PIT, lean in), a loop of traffic, parked cars and props, the fixed
 * step (60 or 120 Hz), the readouts (0 to 100, braking from 100, top speed, peak grip) and
 * the controls (keyboard and touch). Changing the car, the rate or the drive layout builds
 * a new one (lab/Lab.tsx). No React or three.js here: the scene reads it.
 */
import type RAPIER from '@dimforge/rapier3d-compat';
import { inputFromKeys, NO_KEYS, type DriveInput, type DriveKeys } from '../car/controls';
import { CAR_OPTIONS, type CarOptions } from '../physics/car';
import { modelCar, type Drivable } from '../physics/drivable';
import { rapierWorld } from '../physics/engines/rapier';
import { COP_HANDLING, handlingFor, TRAFFIC_HANDLING, type DriveLayout, type Handling } from '../physics/handling';
import { add, clamp, cross, dot, rotate, scale, sub, v3, type Vec3 } from '../physics/vec';
import type { Body, PhysWorld } from '../physics/world';
import { buildTrack, PARKED, PARKED_HALF, type LooseItem, type Spot, type Track } from './track';

export type CopKind = 'patrol-sedan' | 'heavy-suv';
export type CopMove = 'headon' | 'pit' | 'lean';

export interface LabSettings {
  car: string;
  hz: 60 | 120;
  /** The drive layout: as the car comes, or swapped. */
  layout: 'car' | DriveLayout;
  cop: CopKind;
}

export const DEFAULT_SETTINGS: LabSettings = { car: 'hot-hatch', hz: 60, layout: 'car', cop: 'patrol-sedan' };

/** The readouts the test track keeps (km/h, s, m, g). */
export interface Readouts {
  zeroTo100: number | null;
  brake100: number | null;
  top: number;
  peakG: number;
  /** Physics time per frame (ms, averaged). */
  physicsMs: number;
}

const TRAFFIC_SPEED = 35 / 3.6;
/** Where the cop waits when it's not called in. */
const COP_PARK = v3(-250, 0, -80);

/** Steering and pedals to drive at `speed` toward a point (simple: the angle to it, and the speed difference). */
export function aim(car: Drivable, target: Vec3, speed: number, gain = 1.6): DriveInput {
  const q = car.body.rotation();
  const fwd = rotate(q, v3(0, 0, 1));
  const to = sub(target, car.body.position());
  const ang = Math.atan2(dot(cross(fwd, to), v3(0, 1, 0)), dot(fwd, to));
  const along = dot(car.body.linvel(), fwd);
  const e = speed - along;
  return { throttle: e > 0 ? clamp(e * 0.5 + 0.2, 0, 1) : 0, brake: e < -1 ? clamp(-e * 0.2, 0, 1) : 0, steer: clamp(ang * gain, -1, 1), handbrake: false };
}

let runs = 0;

export class LabSession {
  /** A new number for every run (the scene is rebuilt for each). */
  readonly id = ++runs;
  readonly settings: LabSettings;
  readonly track: Track;
  readonly world: PhysWorld;
  readonly player: Drivable;
  readonly traffic: { car: Drivable; next: number }[] = [];
  readonly cop: Drivable;
  readonly loose: { item: LooseItem; body: Body; hit?: { steps: number; dir: number; into: number } }[] = [];
  /** Live options (the setup and sliders): read every step. */
  options: CarOptions = { ...CAR_OPTIONS };
  readonly keys: DriveKeys = { ...NO_KEYS };
  readonly touch: DriveKeys = { ...NO_KEYS };
  readonly readouts: Readouts = { zeroTo100: null, brake100: null, top: 0, peakG: 0, physicsMs: 0 };
  input: DriveInput = inputFromKeys(NO_KEYS);
  time = 0;
  /** Replaced by a new run: nothing steps or reads it any more, and its world is freed a moment later. */
  ended = false;

  private carry = 0;
  private before: { car: Drivable; p: Vec3; v: Vec3 }[] = [];
  private copMove: { move: CopMove; t: number; side: number; locked: Vec3 | null } | null = null;
  private launch: number | null = null;
  private armed = false;
  private braking: Vec3 | null = null;
  private gSamples: { t: number; g: number }[] = [];

  constructor(settings: LabSettings, engines: { R: typeof RAPIER }, start: Spot) {
    this.settings = settings;
    this.track = buildTrack();
    const world = rapierWorld(engines.R);
    this.world = world;
    for (const f of this.track.fixed) world.addFixed(f);
    for (const item of this.track.loose) this.loose.push({ item, body: world.addLoose(item.def) });
    const base = handlingFor(settings.car);
    const h: Handling = settings.layout === 'car' ? base : { ...base, drive: { layout: settings.layout, front: settings.layout === 'awd' ? 0.4 : settings.layout === 'fwd' ? 1 : 0 } };
    this.player = modelCar(world, h, start.p, start.yaw);
    const loop = this.track.loop;
    for (let i = 0; i < 3; i++) {
      const a = loop[i % loop.length];
      const b = loop[(i + 1) % loop.length];
      const yaw = Math.atan2(b.x - a.x, b.z - a.z);
      const at = v3(a.x + (b.x - a.x) * 0.3, 0, a.z + (b.z - a.z) * 0.3);
      this.traffic.push({ car: modelCar(world, TRAFFIC_HANDLING, at, yaw), next: (i + 1) % loop.length });
    }
    this.cop = modelCar(world, COP_HANDLING[settings.cop]!, COP_PARK, 0);
  }

  setOptions(options: CarOptions) {
    this.options = options;
  }

  /** A touch button pressed or let go (ui/TouchControls). */
  setTouch(key: keyof DriveKeys, held: boolean) {
    this.touch[key] = held;
  }
  releaseTouch() {
    Object.assign(this.touch, NO_KEYS);
  }

  get lookBack(): boolean {
    return this.keys.lookBack || this.touch.lookBack;
  }

  /** Puts the player at a spot, standing. */
  jumpTo(spot: Spot) {
    this.player.reset(spot.p, spot.yaw, 0);
    this.launch = null;
    this.armed = false;
    this.braking = null;
  }

  /** Puts the player back on its wheels where it is, facing the way it faces. */
  resetCar() {
    const p = this.player.body.position();
    const q = this.player.body.rotation();
    const f = rotate(q, v3(0, 0, 1));
    this.player.reset(v3(p.x, 0, p.z), Math.atan2(f.x, f.z), 0);
  }

  /** Calls the cop in for a move on the player. */
  callCop(move: CopMove) {
    const pp = this.player.body.position();
    const q = this.player.body.rotation();
    const f = rotate(q, v3(0, 0, 1));
    const l = rotate(q, v3(1, 0, 0));
    const yaw = Math.atan2(f.x, f.z);
    const speed = Math.max(0, dot(this.player.body.linvel(), f));
    const side = Math.random() < 0.5 ? 1 : -1;
    const at = (along: number, left: number) => v3(pp.x + f.x * along + l.x * left, 0, pp.z + f.z * along + l.z * left);
    if (move === 'headon') this.cop.reset(at(140, 0), yaw + Math.PI, 60 / 3.6);
    else if (move === 'pit') this.cop.reset(at(-11, side * 2.9), yaw, speed);
    else this.cop.reset(at(-1, side * 3.6), yaw, speed);
    this.copMove = { move, t: 0, side, locked: null };
  }

  /** The cop's driving for its move. */
  private copInput(): DriveInput {
    const m = this.copMove;
    const cop = this.cop;
    if (!m) return { throttle: 0, brake: 1, steer: 0, handbrake: false };
    const pp = this.player.body.position();
    const q = this.player.body.rotation();
    const f = rotate(q, v3(0, 0, 1));
    const l = rotate(q, v3(1, 0, 0));
    const pv = Math.max(0, dot(this.player.body.linvel(), f));
    const spot = (along: number, left: number) => v3(pp.x + f.x * along + l.x * left, 0, pp.z + f.z * along + l.z * left);
    const near = (p: Vec3) => Math.hypot(p.x - cop.body.position().x, p.z - cop.body.position().z);
    if (m.move === 'headon') {
      // At the player until about a second out, then it holds its line.
      const d = near(pp);
      if (!m.locked && d < 20) m.locked = spot(-30, 0);
      return aim(cop, m.locked ?? pp, 60 / 3.6, m.locked ? 0 : 1.6);
    }
    if (m.move === 'pit') {
      // Up to the rear corner, then the nose into it.
      if (m.t < 4 && !m.locked) {
        const corner = spot(-1.9, m.side * 1.9);
        if (near(corner) < 1.2) m.locked = v3(0, 0, 0);
        return aim(cop, spot(-1.9 + 4, m.side * 1.9), pv + 2.5);
      }
      if (m.t < 6) return aim(cop, spot(1.5, -m.side * 1.5), pv + 3, 2.2);
      return { throttle: 0, brake: 0.6, steer: 0, handbrake: false };
    }
    // Lean in: level with the door, then into it.
    if (m.t < 2.5) return aim(cop, spot(5, m.side * 2.4), pv);
    if (m.t < 4) return aim(cop, spot(5, -m.side * 1.2), pv + 1, 2.4);
    return { throttle: 0, brake: 0.6, steer: 0, handbrake: false };
  }

  /** Traffic round its loop at its pace, slower in the corners. */
  private trafficInput(t: { car: Drivable; next: number }): DriveInput {
    const loop = this.track.loop;
    const target = loop[t.next];
    const p = t.car.body.position();
    if (Math.hypot(target.x - p.x, target.z - p.z) < 14) t.next = (t.next + 1) % loop.length;
    const d = Math.hypot(target.x - p.x, target.z - p.z);
    return aim(t.car, target, d < 30 ? TRAFFIC_SPEED * 0.6 : TRAFFIC_SPEED, 1.4);
  }

  /** Runs the physics for a frame of `frame` s, in fixed steps. */
  update(frame: number) {
    if (this.ended) return;
    const dt = 1 / this.settings.hz;
    this.carry = Math.min(this.carry + frame, dt * 8);
    const keys: DriveKeys = { ...NO_KEYS };
    for (const k of Object.keys(keys) as (keyof DriveKeys)[]) keys[k] = this.keys[k] || this.touch[k];
    this.input = inputFromKeys(keys);
    const t0 = performance.now();
    let steps = 0;
    while (this.carry >= dt) {
      this.carry -= dt;
      steps++;
      this.player.update(this.input, dt, this.options);
      for (const t of this.traffic) t.car.update(this.trafficInput(t), dt);
      this.cop.update(this.copInput(), dt);
      if (this.copMove) this.copMove.t += dt;
      // The cars' speeds before the step: what a parked car is hit with.
      this.before = [this.player, this.cop, ...this.traffic.map((t) => t.car)].map((car) => ({ car, p: car.body.position(), v: car.body.linvel() }));
      this.world.step(dt);
      this.parkedGrip(dt);
      this.time += dt;
      this.measure(dt);
    }
    if (steps) this.readouts.physicsMs += (performance.now() - t0 - this.readouts.physicsMs) * 0.1;
  }

  /**
   * The parked cars, standing on their wheels: they roll along their length, and their tires
   * grip sideways down at the road, so a push from the side slides them hard, and a hard hit
   * from a fast car tips them over.
   */
  private parkedGrip(dt: number) {
    const g = 9.81;
    for (const l of this.loose) {
      const { item, body } = l;
      if (item.kind !== 'parked') continue;
      const p = body.position();
      const q = body.rotation();
      const up = rotate(q, v3(0, 1, 0));
      // A hard side hit: its tires grip and it tips, by how fast and heavy the car that hit it was (a car's weight high up over its wheels).
      const left0 = rotate(q, v3(1, 0, 0));
      const vNow = body.linvel();
      const sideNow = dot(vNow, left0);
      const T = PARKED.tip;
      if (Math.hypot(vNow.x, vNow.z) < 1) l.hit = undefined;
      else if (!l.hit && Math.abs(sideNow) > 4 && up.y > 0.85) {
        // The car that hit it: the nearest one, its speed into the parked car's side before this step.
        const hitter = this.before.reduce<{ d: number; into: number } | null>((best, b) => {
          const d = Math.hypot(b.p.x - p.x, b.p.z - p.z);
          const into = Math.abs(dot(b.v, left0)) * (b.car.handling.mass / T.mass);
          return d < 6 && (!best || d < best.d) ? { d, into } : best;
        }, null);
        l.hit = { steps: 0, dir: Math.sign(sideNow), into: hitter?.into ?? 0 };
      } else if (l.hit && l.hit.steps >= 0) l.hit.steps++;
      if (l.hit && l.hit.steps === 2) {
        l.hit.steps = -1;
        const x = l.hit.into;
        const at = [T.from, T.side, T.over, T.most];
        let roll = 0;
        if (x >= T.from) {
          const k = Math.min(at.length - 2, at.findLastIndex((a) => x >= a));
          roll = T.rates[k] + (T.rates[k + 1] - T.rates[k]) * Math.min(1, (x - at[k]) / (at[k + 1] - at[k]));
        }
        if (roll > 0) {
          // It pivots on its far tires: pushed to its left (+x), its top tips that way (a turn about its nose-to-tail axis, negative).
          const axis = rotate(q, v3(0, 0, 1));
          body.setVelocity(vNow, add(body.angvel(), scale(axis, -l.hit.dir * roll)));
        }
      }
      // Never thrown up into the air.
      const lv = body.linvel();
      if (lv.y > T.rise) body.setVelocity(v3(lv.x, T.rise, lv.z), body.angvel());
      // Only on its wheels, on the ground.
      if (up.y < 0.85 || p.y > PARKED_HALF.y + 0.25) continue;
      const v = body.linvel();
      if (Math.hypot(v.x, v.z) < 0.02) continue;
      const fwd = rotate(q, v3(0, 0, 1));
      const left = rotate(q, v3(1, 0, 0));
      const m = PARKED.mass;
      const side = dot(v, left);
      const along = dot(v, fwd);
      const low = add(p, scale(up, -PARKED_HALF.y));
      body.applyImpulse(scale(left, -Math.sign(side) * Math.min(Math.abs(side) * m * 0.5, PARKED.side * m * g * dt)), low);
      body.applyImpulse(scale(fwd, -Math.sign(along) * Math.min(Math.abs(along) * m * 0.5, PARKED.roll * m * g * dt)), p);
    }
  }

  private measure(dt: number) {
    const t = this.player.telemetry();
    const kmh = t.speed * 3.6;
    const r = this.readouts;
    r.top = Math.max(r.top, kmh);
    // 0 to 100: from standing, on the gas.
    if (Math.abs(kmh) < 1) {
      this.armed = true;
      this.launch = null;
    }
    if (this.armed && this.launch === null && this.input.throttle > 0) this.launch = this.time;
    if (this.input.brake > 0 && !t.reversing) this.launch = null;
    if (this.launch !== null && kmh >= 100) {
      r.zeroTo100 = this.time - this.launch;
      this.launch = null;
      this.armed = false;
    }
    // Braking from 100: the distance to a stop.
    const p = this.player.body.position();
    if (!this.braking && kmh >= 99 && this.input.brake > 0.5) this.braking = { ...p };
    if (this.braking && this.input.throttle > 0) this.braking = null;
    if (this.braking && kmh < 1) {
      r.brake100 = Math.hypot(p.x - this.braking.x, p.z - this.braking.z);
      this.braking = null;
    }
    // Peak sideways grip over the last 3 s.
    this.gSamples.push({ t: this.time, g: Math.abs(t.accel.left) / 9.81 });
    while (this.gSamples.length && this.gSamples[0].t < this.time - 3) this.gSamples.shift();
    r.peakG = this.gSamples.reduce((m, s) => Math.max(m, s.g), 0);
    void dt;
  }

  clearReadouts() {
    Object.assign(this.readouts, { zeroTo100: null, brake100: null, top: 0, peakG: 0 });
  }

  /** Ends the run: the scene and the readouts stop reading it (`ended`), and its world is freed. */
  dispose() {
    this.ended = true;
    this.world.dispose();
  }
}
