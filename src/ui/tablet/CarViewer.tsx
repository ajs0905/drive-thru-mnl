/**
 * View car: the game's own model on its own small canvas, turned by dragging it, with the
 * arrows or with the slider. The canvas only exists while this is open and draws only when
 * the car turns. The game is paused under the tablet.
 */
import { Canvas, useLoader, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { playerSpec } from '../../car/playerCars';
import type { CarDef } from '../../game/cars';
import { prepareCarModel } from '../../scene/carModel';

/** Degrees per arrow tap, and per pixel dragged. */
const STEP = 15;
const DRAG = 0.8;
const turn = (deg: number) => ((deg % 360) + 360) % 360;

function Model({ id, angle }: { id: string; angle: number }) {
  const spec = playerSpec(id);
  const gltf = useLoader(GLTFLoader, `${import.meta.env.BASE_URL}${spec.model}`);
  const invalidate = useThree((s) => s.invalidate);
  const model = useMemo(() => {
    const m = prepareCarModel(gltf.scene, spec);
    // No lamp glows: they're made for the street.
    for (const halo of [...m.halos.head, ...m.halos.tail, ...m.halos.reverse]) halo.visible = false;
    return m;
  }, [gltf, spec]);
  useEffect(() => () => model.dispose(), [model]);
  useEffect(() => invalidate(), [angle, model, invalidate]);
  return (
    <group rotation-y={((angle - 48) * Math.PI) / 180}>
      <primitive object={model.root} />
      <mesh rotation-x={-Math.PI / 2} position-y={0.005} scale={[1.15, 2.4, 1]}>
        <circleGeometry args={[1, 40]} />
        <meshBasicMaterial color="#0e0f11" />
      </mesh>
    </group>
  );
}

export default function CarViewer({ car, onClose }: { car: CarDef; onClose: () => void }) {
  const [angle, setAngle] = useState(0);
  const drag = useRef<{ x: number; y: number; from: number } | null>(null);
  return (
    <div className="sr viewer">
      <header className="tb-bar">
        <button type="button" className="sr-back" aria-label="Close the viewer" onClick={onClose}>
          ‹
        </button>
        <b>{car.name}</b>
        <span className="tb-fill" />
        <span className="sr-wallet">Drag the car to turn it</span>
      </header>
      <div
        className="sr-turn"
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, y: e.clientY, from: angle };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          // The app is drawn a quarter turned on a phone held upright: across the car is down the screen there.
          const upright = e.currentTarget.closest<HTMLElement>('.app')?.style.transform.includes('rotate');
          setAngle(turn(d.from + (upright ? e.clientY - d.y : e.clientX - d.x) * DRAG));
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        <Canvas frameloop="demand" dpr={[1, 2]} resize={{ offsetSize: true }} camera={{ position: [0, 1.5, 8.6], fov: 20 }} onCreated={({ camera }) => camera.lookAt(0, 0.62, 0)}>
          <ambientLight intensity={1.5} />
          <directionalLight position={[3, 6, 5]} intensity={2.4} />
          <Suspense fallback={null}>
            <Model id={car.id} angle={angle} />
          </Suspense>
        </Canvas>
      </div>
      <footer>
        <button type="button" className="sr-btn" aria-label="Turn left" onClick={() => setAngle(turn(angle - STEP))}>
          ‹
        </button>
        <input type="range" aria-label="Angle" min={0} max={359} value={Math.round(angle)} onChange={(e) => setAngle(Number(e.target.value))} />
        <button type="button" className="sr-btn" aria-label="Turn right" onClick={() => setAngle(turn(angle + STEP))}>
          ›
        </button>
        <span className="sr-angle">{Math.round(angle)}°</span>
      </footer>
    </div>
  );
}
