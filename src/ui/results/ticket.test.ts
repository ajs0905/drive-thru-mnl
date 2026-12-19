import { describe, expect, it } from 'vitest';
import { TICKET, ticketAt, ticketDone } from './ticket';

const PARTS = ['5th Avenue', '2:14', 'x2'];

describe('the chase result, filling in', () => {
  it('is empty until the typing starts', () => {
    expect(ticketAt(PARTS, TICKET.type)).toEqual({ typed: ['', '', ''], level: false, counted: 0, button: false });
  });

  it('types one part after another', () => {
    expect(ticketAt(PARTS, TICKET.type + 3 * TICKET.letter).typed).toEqual(['5th', '', '']);
    expect(ticketAt(PARTS, TICKET.type + 12 * TICKET.letter).typed).toEqual(['5th Avenue', '2:', '']);
  });

  it('brings in the alert level, then the money, then the button', () => {
    const typed = TICKET.type + 16 * TICKET.letter;
    expect(ticketAt(PARTS, typed + TICKET.level)).toMatchObject({ level: true, counted: 0, button: false });
    const half = ticketAt(PARTS, typed + TICKET.count + TICKET.counting / 2);
    expect(half.counted).toBeGreaterThan(0.5);
    expect(half.counted).toBeLessThan(1);
    expect(half.button).toBe(false);
  });

  it('ends with everything filled in', () => {
    expect(ticketAt(PARTS, ticketDone(PARTS))).toEqual({ typed: PARTS, level: true, counted: 1, button: true });
    expect(ticketAt(PARTS, Infinity)).toEqual({ typed: PARTS, level: true, counted: 1, button: true });
  });
});
