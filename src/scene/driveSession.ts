/**
 * What the drive and the screens around it share while driving, written and read every
 * frame without going through React: where the car is (for the HUD's speed, street sign
 * and maps), the touch buttons held down, and one-off requests such as a reset.
 */
import { NO_KEYS, type DriveKeys } from '../car/controls';
import type { CarSpec } from '../car/spec';

/** Where to move the car: map position, heading (radians counter-clockwise from east), height of the road there (m). */
export interface MapPose {
  p: [number, number];
  heading: number;
  z: number;
}

/** A cop car's report (DriveSession.cops). */
export interface CopReport {
  x: number;
  y: number;
  heading: number;
  speed: number;
  seen: boolean;
  distance: number;
  lights: boolean;
  /** In the camera's view (buildings aside). */
  onScreen: boolean;
  mode: string;
  route: [number, number][] | null;
  /** Where it's steering for right now (`?debug`), or null. */
  aim: [number, number] | null;
}

export class DriveSession {
  /**
   * Written by the car every frame: map position (m), height (m), map heading (rad), forward
   * speed (m/s), the gear (-1 backing up) and the engine's revs (a share of its red line), for the speedometer; and for the cargo runs, its smoothed forward acceleration (m/s^2), drifting,
   * and its crash counter, the last crash's speed change (m/s) and whether one is going on;
   * and for Kamote Mode, the street furniture knocked over or broken so far (DamageCount.tsx)
   * the crashes into a cop so far (copBody.ts), and into traffic and parked cars so far (Car.tsx).
   */
  readonly car = { x: 0, y: 0, height: 0, heading: 0, speed: 0, gear: 1, revs: 0, placed: false, accel: 0, drifting: false, impacts: 0, impact: 0, crashing: false, damage: 0, copHits: 0, carHits: 0 };
  /**
   * Written by each cop car on the road every frame (copBody.ts), by its unit's id
   * (kamote/units.ts): where it is (map position, heading, forward speed), whether it
   * sees the player and how far it is (center to center, m), whether its lights are on
   * (in a chase); and for the `?debug` minimap, what it's doing and its route. Removed
   * when the car goes.
   */
  readonly cops = new Map<number, CopReport>();
  /** Written by a car with nitro every frame (car/nitro.ts), for the HUD and the blur: how full the tank is (0 to 1), whether there's enough to start, whether it's burning, and how much of the burn shows (0 to 1). */
  readonly nitro = { tank: 1, ready: true, burning: false, show: 0 };
  /** Written by the car every frame: the edges' blur as another car goes by close (car/closePass.ts). */
  passing = 0;
  /** Held by the touch controls; merged with the keyboard's. */
  readonly touch: DriveKeys = { ...NO_KEYS };
  /** The car is held still (a run's countdown): input is ignored, the handbrake is on. */
  hold = false;
  setCar(spec: CarSpec) {
    this.spec = spec;
  }
  /** The car's lights are off (parked in a parking deck's hiding bay, Kamote Mode). */
  lightsOff = false;
  /** The car the player drives (`setCar`, Car.tsx): the cops' pace goes by it (kamote/ai/pace.ts). */
  spec: CarSpec | null = null;
  /** How fast the game's time runs (the slow motion of a wreck, game/session.ts `crash`); 1 as usual. */
  pace = 1;
  /** That wreck (game/session.ts `crash`), for the camera. */
  crash: { hit: boolean; time: number } | null = null;
  /** A Kamote Mode chase is on: big hits can roll the player's car (kamote/takedowns.ts). */
  bigHits = false;
  /** The camera is turned to look back (scene/Car.tsx): no cop may come in behind in plain view then. */
  looksBack = false;
  /** The cop cars' chassis colliders (handles), so a cop can tell another cop from traffic when it crashes (copBody.ts). */
  readonly copColliders = new Set<number>();
  /** Cop cars disabled since the game last took them (unit ids, copBody.ts). */
  private disabledIds: number[] = [];
  /** Put the car back on its wheels at the next physics step. */
  private resetAsked = false;
  private teleportAsked: MapPose | null = null;

  /** A cop car is disabled (flipped over, or wrecked): for the game's next step. */
  copDisabled(id: number) {
    if (!this.disabledIds.includes(id)) this.disabledIds.push(id);
  }

  /** The cop cars disabled since the last call, taken. */
  takeDisabled(): number[] {
    const out = this.disabledIds;
    this.disabledIds = [];
    return out;
  }

  /** Holds the car still, or lets it go. */
  setHold(hold: boolean) {
    this.hold = hold;
  }

  /** Moves the car (a run's start, a checkpoint) at the next physics step. */
  requestTeleport(pose: MapPose) {
    this.teleportAsked = pose;
  }

  /** The teleport asked for, once: the car calls this every physics step. */
  takeTeleport(): MapPose | null {
    const t = this.teleportAsked;
    this.teleportAsked = null;
    return t;
  }

  /** Asks for a reset (the tablet's Reset Car). */
  requestReset() {
    this.resetAsked = true;
  }

  /** True once per reset asked for: the car calls this every physics step. */
  takeReset(): boolean {
    const asked = this.resetAsked;
    this.resetAsked = false;
    return asked;
  }

  /** A touch button pressed or let go. */
  setTouch(key: keyof DriveKeys, held: boolean) {
    this.touch[key] = held;
  }

  /** Lets go of every touch button (when the controls hide or the game pauses). */
  releaseTouch() {
    Object.assign(this.touch, NO_KEYS);
  }
}

/** Keyboard and touch together: a control is held if either holds it. */
export function mergeKeys(a: DriveKeys, b: DriveKeys, out: DriveKeys): DriveKeys {
  out.up = a.up || b.up;
  out.down = a.down || b.down;
  out.left = a.left || b.left;
  out.right = a.right || b.right;
  out.handbrake = a.handbrake || b.handbrake;
  out.lookBack = a.lookBack || b.lookBack;
  out.nitro = a.nitro || b.nitro;
  return out;
}
