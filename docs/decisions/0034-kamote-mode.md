# 0034. Kamote Mode: violations seen by cops, a pure chase, cops that drive on the player's handling

**Status:** Accepted, 2026-12-12

## Context

The second mode is a police pursuit on top of free roam: break the rules where a cop sees it and get chased. It has to come out of normal driving (no separate level), work with the cargo runs, run on a low-mid range Android phone with traffic on, and be testable without a browser like the cargo runs are (ADR 0023). Cops chasing a physics car can't cheat with their own movement either: one that teleports or turns on the spot looks wrong next to a car that slides.

## Decision

- **Violations are read from the driving** (`src/kamote/violations.ts`): beating the red light, counterflow, overspeeding, a stop sign, property damage, ramming a cop and hitting traffic or parked cars, checked each frame against the road graph, the live signals and the stop signs. A long stretch of one counts once. In free roam speeding is over 80 km/h; while the cops are alerted it's the posted limits. Only what a cop sees starts a chase.
- **The chase is a pure state machine** (`src/kamote/chase.ts`), stepped by the game session with what the drive reports: heat points from seen violations and time in sight raise the alert level, 1 to 4, never down within a chase; the BUSTED bar fills with the player stopped next to a cop; out of sight, EVADE then COOLDOWN, then away with a payout. Busted costs a fine by level. Cops out of sight go by the radio's last call, not by where the player is right now.
- **Cops are a force** (`src/kamote/units.ts`): patrols and parked units out on the streets, a lineup by level (Patrol Sedans, Tuners, Tuners with Light SUV ambushers, Interceptors with SUVs), backup on a timer, extras (ambushers, a roadblock, a side street cop) outside the cap. Every new car comes in where the player can't see it appear: a building in the way by a 2D line-of-sight test (`sightLines.ts`) or past the draw distance. Slots round the player (behind, the doors, ahead) go to the nearest cop each, so they box the player in instead of queueing.
- **Cops drive like the player** (`src/kamote/pursuit.ts`): each cop gives the same pedals and steering a player does, on the same handling (`car/controls.ts`), routed by A\* with ALT on their own road graph (one-ways both ways at 1.3 times the time, and up the parking deck ramps), with pure pursuit steering and three ray feelers. Moves (PIT, side ram, swipe, pin, intercept, front block) come from `tactics.ts` by level, with a budget of how many at once and a breather after each hit.
- **Cops can be beaten** (`src/kamote/takedowns.ts`): HP by car, damage by what they hit (the player's car the most, into the side more), disabled at no HP or left flipped; a hard side hit can roll a car. Their weight follows their job: light while driving, heavy while making a move or blocking.
- **Roadblocks** (`src/kamote/roadblocks.ts`) from level 3: cop cars across the player's side of the road ahead, out of sight, with barricades and drums closing every gap and the median too. Chasing cops sample across them and only go through a gap their car fits.
- **Hiding** (`src/kamote/hideouts.ts`, `src/geometry/parkingDecks.ts`): five buildings become multi-level car parks with hiding bays near the top, which speed up COOLDOWN and LAY LOW. Lighting under the decks is baked once per building (`parkingLight.ts`), not lit live.
- **Cargo runs and chases don't mix**: no cops during a run, but its violations count; a run with any ends in LAY LOW near the drop-off. No runs or teleports during a chase.
- **All of `src/kamote` is pure** (no three.js or React, held by `tests/architecture.test.ts`); the drive (`scene/CopCar.tsx`, `scene/Car.tsx`) casts the rays and lands the hits.
- **The cop cars are built in code** (`tools/cops/build.py`), with fictional names, seals and numbers, no real agency and no logos, plus a lighter far model for each.

## Consequences

- Cops on the road at once are capped by quality (4, 6 and 8 on Low, Medium and High), and the extras come on top: the most a chase can have is more than the cap.
- Almost every number (heat, bars, lineup, moves, HP, roadblock timing) is a named constant in a pure module, tuned in play; the tests check rules, not feel.
- The chase can be stepped headless, but there's no golden replay of a chase yet: a cop's driving depends on the player's, so a recorded run drifts as soon as either changes.
- Cops use the player's handling, so a handling change changes the cops too.
- The five car parks are picked by their OpenStreetMap ids (`PARKING_SITES`) and their decks are built at load time, so the pipeline is untouched; a test checks the five are still on the real map, so a rebuilt map that loses one fails CI.
