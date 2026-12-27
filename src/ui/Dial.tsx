/**
 * The speedometer, at the bottom middle: the gear, the speed, and the engine's revs as a row
 * of blocks that turn red at the red line. On a car with nitro its edge is the tank, in three
 * parts: gray under one full part (not enough to start), and the speed turns blue while it burns. It reads the car from the drive session in its own
 * animation loop and writes only what changed straight into its elements, without React.
 */
import { useEffect, useRef } from 'react';
import { NITRO, tankPart } from '../car/nitro';
import type { DriveSession } from '../scene/driveSession';
import { DIAL, DIAL_EDGE, gearName, litBlocks, REV_BLOCKS, TANK } from './dialShape';
import { Bottle } from './icons';

const PARTS = Array.from({ length: NITRO.parts }, (_, i) => i);

export function Dial({
  session,
  active,
  nitro,
  touch,
}: {
  session: DriveSession;
  /** Off while the game is paused or covered: no animation frames. */
  active: boolean;
  nitro: boolean;
  touch: boolean;
}) {
  const dial = useRef<HTMLDivElement>(null);
  const tank = useRef<SVGGElement>(null);
  const speed = useRef<HTMLSpanElement>(null);
  const gear = useRef<HTMLSpanElement>(null);
  const blocks = useRef<SVGGElement>(null);

  useEffect(() => {
    if (!active) return;
    const was = { frame: 0, kmh: -1, gear: 0, lit: -1, tank: -1, state: '' };
    const tick = () => {
      was.frame = requestAnimationFrame(tick);
      const car = session.car;
      if (!car.placed || !speed.current || !gear.current || !blocks.current) return;
      const kmh = Math.round(Math.abs(car.speed) * 3.6);
      if (kmh !== was.kmh) speed.current.textContent = String((was.kmh = kmh));
      if (car.gear !== was.gear) gear.current.textContent = gearName((was.gear = car.gear));
      const lit = litBlocks(car.revs);
      if (lit !== was.lit) {
        was.lit = lit;
        const list = blocks.current.children;
        for (let i = 0; i < list.length; i++) list[i].classList.toggle('on', i < lit);
      }
      if (!tank.current || !dial.current) return;
      const n = session.nitro;
      const full = Math.round(n.tank * 300);
      if (full !== was.tank) {
        was.tank = full;
        const parts = tank.current.children;
        for (let i = 0; i < parts.length; i++) parts[i].setAttribute('stroke-dasharray', `${(tankPart(full / 300, i) * TANK.part).toFixed(1)} 400`);
      }
      const state = n.burning ? 'dial nitro burning' : n.ready ? 'dial nitro' : 'dial nitro low';
      if (state !== was.state) dial.current.className = was.state = state;
    };
    was.frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(was.frame);
  }, [session, active, nitro]);

  return (
    <div ref={dial} className={nitro ? 'dial nitro' : 'dial'} role="status" aria-label="Speed in km/h">
      <svg viewBox={`0 0 ${DIAL.width} ${DIAL.height}`} aria-hidden="true">
        <path className="dial-edge" d={DIAL_EDGE} />
        {nitro && (
          <>
            {PARTS.map((i) => (
              <path key={i} className="tank-off" d={DIAL_EDGE} pathLength={300} strokeDasharray={`${TANK.part} 400`} strokeDashoffset={-(i * 100 + TANK.gap / 2)} />
            ))}
            <g ref={tank}>
              {PARTS.map((i) => (
                <path key={i} className="tank" d={DIAL_EDGE} pathLength={300} strokeDasharray={`${TANK.part} 400`} strokeDashoffset={-(i * 100 + TANK.gap / 2)} />
              ))}
            </g>
          </>
        )}
        <g ref={blocks}>
          {REV_BLOCKS.map((d, i) => (
            <path key={d} className={i < DIAL.blocks - DIAL.red ? 'rev' : 'rev red'} d={d} />
          ))}
        </g>
      </svg>
      <b className="dial-gear">
        <span ref={gear}>1</span>
      </b>
      <b className="dial-speed">
        <span ref={speed}>0</span>
      </b>
      <small>km/h</small>
      {nitro && !touch && (
        <span className="dial-key">
          <Bottle />
          <kbd>SHIFT</kbd>
        </span>
      )}
    </div>
  );
}
