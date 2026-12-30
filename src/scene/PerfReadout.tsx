/**
 * `?perf`: what a frame spends its time on, in a corner, for a screenshot from a phone that
 * can't be plugged in. Over the last second: the game's own work (the physics with the cops
 * and the traffic, sending the frame to the graphics card, the rest) and, where the browser
 * lets it be measured, the graphics card's. If the work is well under a frame's length and
 * the graphics card's isn't, the picture is what's slow, and the other way round.
 */
import { addAfterEffect, addEffect, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useRef } from 'react';
import type { DriveSession } from './driveSession';

/** Seconds between new numbers. */
const EVERY = 1;

interface TimerQuery {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

const zero = () => ({ frames: 0, all: 0, physics: 0, render: 0, gpu: 0, gpuFrames: 0, worst: 0, calls: 0, triangles: 0, since: performance.now() });

export default function PerfReadout({ session }: { session: DriveSession }) {
  const { gl } = useThree();
  const sum = useRef(zero());
  const mark = useRef(0);
  useFrame(() => void (mark.current = performance.now()), -2);
  useFrame(() => void (sum.current.physics += performance.now() - mark.current), -0.5);

  useEffect(() => {
    const box = document.createElement('div');
    box.className = 'perf debug';
    box.style.whiteSpace = 'pre';
    document.querySelector('.app')?.append(box);
    const ctx = gl.getContext() as WebGL2RenderingContext;
    const timer = ctx.getExtension('EXT_disjoint_timer_query_webgl2') as TimerQuery | null;
    const waiting: WebGLQuery[] = [];
    let open: WebGLQuery | null = null;
    let [start, last] = [0, 0];
    const render = gl.render;
    gl.render = function (this: unknown, ...args: Parameters<typeof render>) {
      const t = performance.now();
      if (timer && !open && waiting.length < 4 && (open = ctx.createQuery())) ctx.beginQuery(timer.TIME_ELAPSED_EXT, open);
      render.apply(this, args);
      sum.current.render += performance.now() - t;
    };
    const before = addEffect(() => void (start = performance.now()));
    const after = addAfterEffect(() => {
      const now = performance.now();
      const s = sum.current;
      if (timer && open) {
        ctx.endQuery(timer.TIME_ELAPSED_EXT);
        waiting.push(open);
        open = null;
      }
      while (timer && waiting.length && ctx.getQueryParameter(waiting[0], ctx.QUERY_RESULT_AVAILABLE)) {
        const q = waiting.shift()!;
        if (!ctx.getParameter(timer.GPU_DISJOINT_EXT)) {
          s.gpu += (ctx.getQueryParameter(q, ctx.QUERY_RESULT) as number) / 1e6;
          s.gpuFrames++;
        }
        ctx.deleteQuery(q);
      }
      s.frames++;
      s.all += now - start;
      if (last) s.worst = Math.max(s.worst, now - last);
      last = now;
      s.calls += gl.info.render.calls;
      s.triangles += gl.info.render.triangles;
      const secs = (now - s.since) / 1000;
      if (secs < EVERY) return;
      const n = s.frames;
      const ms = (x: number) => (x / n).toFixed(1);
      const size = gl.domElement;
      box.textContent = [
        `${(n / secs).toFixed(0)} fps, a frame ${((secs * 1000) / n).toFixed(1)} ms, worst ${s.worst.toFixed(0)}`,
        `work ${ms(s.all)}: physics ${ms(s.physics)}, drawing ${ms(s.render)}, rest ${ms(s.all - s.physics - s.render)}`,
        `graphics card ${s.gpuFrames ? (s.gpu / s.gpuFrames).toFixed(1) : 'not told'}`,
        `${size.width}x${size.height}, ${(s.calls / n).toFixed(0)} draws, ${(s.triangles / n / 1000).toFixed(0)}k triangles, ${session.cops.size} cops`,
      ].join('\n');
      sum.current = zero();
    });
    return () => {
      before();
      after();
      gl.render = render;
      if (open && timer) ctx.endQuery(timer.TIME_ELAPSED_EXT);
      for (const q of waiting) ctx.deleteQuery(q);
      box.remove();
    };
  }, [gl, session]);
  return null;
}
