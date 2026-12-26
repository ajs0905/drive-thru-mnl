/**
 * View car: the game's own model on its own small canvas, turned by dragging it. The canvas
 * only exists while this is open and draws only when the car turns. The game is paused under the tablet.
 */
import { Canvas, useLoader, useThree } from '@react-three/fiber';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { playerSpec } from '../../car/playerCars';
import type { CarDef } from '../../game/cars';
import { prepareCarModel } from '../../scene/carModel';

/** The car stands out past the city's hills (scene/hillShader.ts lifts everything there), on level ground. */
const FAR = 6000;
/** Degrees per pixel dragged. */
const DRAG = 0.8;
const turn = (deg: number) => ((deg % 360) + 360) % 360;

function Model({ id, angle }: { id: string; angle: number }) {
  const spec = playerSpec(id);
  const gltf = useLoader(GLTFLoader, `${import.meta.env.BASE_URL}${spec.model}`);
  const { invalidate, camera } = useThree();
  const [half, roof] = [spec.halfExtents[2], spec.cabin ? spec.cabin.y + spec.cabin.halfExtents[1] : 1.5];
  const model = useMemo(() => {
    const m = prepareCarModel(gltf.scene, true);
    // No lamp glows: they're made for the street.
    for (const halo of [...m.halos.head, ...m.halos.tail, ...m.halos.reverse]) halo.visible = false;
    return m;
  }, [gltf]);
  useEffect(() => () => model.dispose(), [model]);
  // Further back for a tall or long one, looking at its middle.
  useEffect(() => {
    const back = Math.max(1, roof / 1.75, half / 2.35);
    camera.position.set(FAR, 1.5 * back, 8.6 * back);
    camera.lookAt(FAR, Math.max(0.62, roof * 0.45), 0);
    invalidate();
  }, [camera, half, roof, invalidate]);
  useEffect(() => invalidate(), [angle, model, invalidate]);
  return (
    <group position-x={FAR} rotation-y={((angle - 48) * Math.PI) / 180}>
      <primitive object={model.root} />
      <mesh rotation-x={-Math.PI / 2} position-y={0.005} scale={[spec.halfExtents[0] + 0.25, half + 0.27, 1]}>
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
        <Canvas frameloop="demand" dpr={[1, 2]} resize={{ offsetSize: true }} camera={{ position: [0, 1.5, 8.6], fov: 20 }}>
          <ambientLight intensity={1.5} />
          <directionalLight position={[3, 6, 5]} intensity={2.4} />
          <Suspense fallback={null}>
            <Model id={car.id} angle={angle} />
          </Suspense>
        </Canvas>
      </div>
    </div>
  );
}
