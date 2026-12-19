/**
 * The end of a chase, in ms: the stamp comes down (results.css `.stamp`) and gives way to
 * the result, where the ticket's filled-in parts type out, the alert level pops in and the
 * money counts up.
 */
export const STAMP = { skip: 600, done: 1950 };
/** From the result showing: typing starts, per letter; then, from its end, the alert level, the count and how long it takes, and the button. */
export const TICKET = { type: 780, letter: 16, level: 80, count: 220, counting: 650, button: 900 };

export interface TicketFrame {
  /** Each part as far as it's typed. */
  typed: string[];
  /** The alert level is in; the share of the money counted (0..1); the button is in. */
  level: boolean;
  counted: number;
  button: boolean;
}

/** The ticket `t` ms after the result showed. */
export function ticketAt(parts: readonly string[], t: number): TicketFrame {
  let left = Math.max(0, Math.floor((t - TICKET.type) / TICKET.letter));
  const typed = parts.map((p) => {
    const n = Math.min(p.length, left);
    left -= n;
    return p.slice(0, n);
  });
  const since = t - ticketTyped(parts);
  const share = Math.min(1, Math.max(0, (since - TICKET.count) / TICKET.counting));
  return { typed, level: since >= TICKET.level, counted: 1 - (1 - share) ** 3, button: since >= TICKET.button };
}

/** When the last letter is typed. */
function ticketTyped(parts: readonly string[]): number {
  return TICKET.type + parts.reduce((n, p) => n + p.length, 0) * TICKET.letter;
}

/** When nothing moves any more. */
export function ticketDone(parts: readonly string[]): number {
  return ticketTyped(parts) + TICKET.button;
}
