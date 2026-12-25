# 0038. Merges that ease in

**Status:** Accepted, 2026-12-26

## Context

OpenStreetMap draws a road as a line down its middle. Where a ramp or a service road joins a wide road, both lines end in one point in the middle of the wide one, so the joining road cut across its lanes at a sharp angle, with a blocky corner beside it. Traffic drove it the same way.

## Decision

One rule for one-way roads that split or join at under 50 degrees (`geometry/merges.ts`), used in the pipeline, so drawing, traffic, cops and routing all get the same curve:

- The point where they meet slides back along the main road, up to 85 m, and the joining road follows a cubic curve from there to its own line: 11 m along for every meter sideways on major roads, 7 on smaller ones.
- Where the two are still one surface: plain asphalt, a dashed line, then a painted wedge with white chevrons.
- Once there are 2.4 m between them, a curb with a round nose.

## Consequences

- Used on the merges of C5 by SM Aura so far. 57 more in the drivable area are still sharp; the rule finds a curve for 55 of them.
- Street corners aren't merges and need a rule of their own.
