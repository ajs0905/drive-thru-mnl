/** The two things that can stop PLAY, as one small card that is the same size on every screen. */
const POPUPS = {
  load: { title: "COULDN'T LOAD THE MAP", text: 'Check your connection and try again.', go: 'RETRY' },
  webgl: {
    title: "CAN'T RUN 3D HERE",
    text: "This browser can't show 3D graphics (WebGL), or it's turned off. Turn on hardware acceleration in the browser's settings, or try the latest Chrome, Edge, Firefox or Safari.",
    go: 'TRY AGAIN',
  },
};

export function Popup({ kind, onRetry, onBack }: { kind: keyof typeof POPUPS; onRetry: () => void; onBack: () => void }) {
  const { title, text, go } = POPUPS[kind];
  return (
    <div className="popup-scrim">
      <div className="popup" role="alertdialog" aria-modal="true" aria-label={title}>
        <b>{title}</b>
        <p>{text}</p>
        <button type="button" className="popup-go" onClick={onRetry} autoFocus>
          {go}
        </button>
        <button type="button" className="popup-back" onClick={onBack}>
          BACK TO MENU
        </button>
      </div>
    </div>
  );
}
