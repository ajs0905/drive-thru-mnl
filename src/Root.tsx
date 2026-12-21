import { lazy, Suspense } from 'react';
import App from './App.tsx';

/** The test track for the new car physics (?lab): its own chunk, never loaded by the game. */
const Lab = lazy(() => import('./lab/Lab.tsx'));
const LAB = new URLSearchParams(window.location.search).has('lab');

/** The game, or the test track with `?lab`. */
export default function Root() {
  return LAB ? (
    <Suspense fallback={null}>
      <Lab />
    </Suspense>
  ) : (
    <App />
  );
}
