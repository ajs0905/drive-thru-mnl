/**
 * What shows over the paused game when a cargo run or a chase is over: the delivery on a
 * dark band, or the chase's stamp and ticket. Its own chunk, with its styles and the
 * ticket's font, loaded with the drive.
 */
import type { GameSession } from '../../game/session';
import type { Trip } from '../trip';
import { ChaseResult } from './ChaseResult';
import { RunResult } from './RunResult';
import '@fontsource/overpass-mono/latin-700.css';
import './results.css';

export default function Results({ game, onAgain }: { game: GameSession; /** The same run again, from its pickup. */ onAgain: (trip: Trip) => void }) {
  return game.chase ? <ChaseResult game={game} /> : <RunResult game={game} onAgain={onAgain} />;
}
