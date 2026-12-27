/**
 * The speedometer, at the bottom middle: the gear, the speed, and the engine's revs as a row
 * of blocks that turn red at the red line. It reads the car from the drive session in its own
 * animation loop and writes only what changed straight into its elements, without React.
 */
import { useEffect, useRef } from 'react';
import type { DriveSession } from '../scene/driveSession';
import { DIAL, DIAL_EDGE, gearName, litBlocks, REV_BLOCKS } from './dialShape';

export function Dial({ session, active }: { session: DriveSession; /** Off while the game is paused or covered: no animation frames. */ active: boolean }) {
  const speed = useRef<HTMLSpanElement>(null);
  const gear = useRef<HTMLSpanElement>(null);
  const blocks = useRef<SVGGElement>(null);

  useEffect(() => {
    if (!active) return;
    const was = { frame: 0, kmh: -1, gear: 0, lit: -1 };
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
    };
    was.frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(was.frame);
  }, [session, active]);

  return (
    <div className="dial" role="status" aria-label="Speed in km/h">
      <svg viewBox={`0 0 ${DIAL.width} ${DIAL.height}`} aria-hidden="true">
        <path className="dial-edge" d={DIAL_EDGE} />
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
    </div>
  );
}
