/**
 * At most 60 frames a second on phones and tablets. Their screens run at 90 or 120 a second
 * now, and a drive that draws every one of those does half again or twice the work for it: the
 * phone gets hot, and a hot phone slows itself down until the game stutters. Everything that
 * asks for the next frame goes through the browser's `requestAnimationFrame`, so that's where
 * it waits; frames asked for together still come together.
 *
 * (Held to an even 40 or 45 when a phone couldn't make 60, it made far less than that: 34 on
 * average in a manhunt where it had 56 without. So the cap is all there is.)
 */

/** Frames a second at most, and how early (ms) one may come: a 60 Hz screen's own frames aren't dead even. */
export const FRAME_CAP = { fps: 60, early: 2.5 };

/** What a frame's own work took lately (ms), without the wait for the screen and the graphics card; 0 when nobody measures it (not on a touch screen). The resolution goes by it (quality.ts). */
export const framePace = { work: 0 };

type Callback = (time: number) => void;

/** Lets a frame through at `time` (ms) or not. On average no more than `fps` a second: on a screen that isn't a multiple of it, some come a little sooner than others. */
export class FramePacer {
  private due = -Infinity;
  private readonly gap: number;

  constructor(fps = FRAME_CAP.fps) {
    this.gap = 1000 / fps;
  }

  take(time: number): boolean {
    if (time < this.due - FRAME_CAP.early) return false;
    // After a wait (a slow frame, a pause) it starts over from now: no catching up in a hurry.
    this.due = Math.max(this.due + this.gap, time + this.gap / 4);
    return true;
  }
}

/** The screen's frames, held to the cap. Called once, as the game starts, on touch screens (App.tsx). */
export function capFrames(w: Pick<Window, 'requestAnimationFrame' | 'cancelAnimationFrame'> = window, pacer = new FramePacer()) {
  const next = w.requestAnimationFrame.bind(w);
  let waiting = new Map<number, Callback>();
  let id = 0;
  let asked = false;
  const frame = (time: number) => {
    asked = false;
    if (!pacer.take(time)) {
      ask();
      return;
    }
    const start = performance.now();
    const now = waiting;
    waiting = new Map();
    // One that throws doesn't take the others with it.
    for (const run of now.values()) {
      try {
        run(time);
      } catch (e) {
        reportError(e);
      }
    }
    framePace.work += (performance.now() - start - framePace.work) * 0.05;
  };
  const ask = () => {
    if (asked || waiting.size === 0) return;
    asked = true;
    next(frame);
  };
  w.requestAnimationFrame = (run) => {
    waiting.set(++id, run);
    ask();
    return id;
  };
  w.cancelAnimationFrame = (n) => void waiting.delete(n);
}
