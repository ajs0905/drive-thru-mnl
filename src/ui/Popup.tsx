/** The popups, one small card that is the same size on every screen: the two things that can stop PLAY, and ending a cargo run from the HUD. */
import { useResultKeys } from './results/keys';

const POPUPS = {
  load: { title: "COULDN'T LOAD THE MAP", text: 'Check your connection and try again.', go: 'RETRY', back: 'BACK TO MENU' },
  webgl: {
    title: "CAN'T RUN 3D HERE",
    text: "This browser can't show 3D graphics (WebGL), or it's turned off. Turn on hardware acceleration in the browser's settings, or try the latest Chrome, Edge, Firefox or Safari.",
    go: 'TRY AGAIN',
    back: 'BACK TO MENU',
  },
  end: { title: 'END THIS RUN?', text: "You won't get paid for it.", go: 'END RUN', back: 'KEEP DRIVING' },
};

export function Popup({ kind, focus = true, onGo, onBack }: { kind: keyof typeof POPUPS; /** The main button takes the focus. */ focus?: boolean; onGo: () => void; onBack: () => void }) {
  const { title, text, go, back } = POPUPS[kind];
  return (
    <div className="popup-scrim">
      <div className="popup" role="alertdialog" aria-modal="true" aria-label={title}>
        <b>{title}</b>
        <p>{text}</p>
        <button type="button" className="popup-go" onClick={onGo} autoFocus={focus}>
          {go}
        </button>
        <button type="button" className="popup-back" onClick={onBack}>
          {back}
        </button>
      </div>
    </div>
  );
}

/** Over the paused drive. Enter ends the run and Esc goes on; nothing has the focus, since the space bar (the handbrake) may still be held down. */
export function EndRunPopup({ onEnd, onStay }: { onEnd: () => void; onStay: () => void }) {
  useResultKeys(onEnd, onStay);
  return <Popup kind="end" focus={false} onGo={onEnd} onBack={onStay} />;
}
