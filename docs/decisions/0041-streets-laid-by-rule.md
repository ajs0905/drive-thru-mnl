# 0041. Streets laid by rule

**Status:** Accepted, 2026-12-30. Replaces how roads on the ground were drawn: a band per OSM way, junction polygons between them ([0009](0009-road-markings-in-a-shader.md) still draws what's outside the playable area).

## Context

Every OSM way was a band of its own with its lines in a shader. Where they met there were notches, lines over other lines, cut crossings and curbs across lanes. Fixing one spot at a time never ended, and the next city would have started over.

## Decision

- **The pipeline lays the streets** (`pipeline/roads/`): ways become streets with lanes (`network.ts`), streets beside a ramp move over (`spread.ts`), all of them together give one outline of asphalt with round corners and sidewalks (`surface.ts`), then the paint: lines, arrows, crossings, stop lines, yellow boxes (`marks.ts`), painted wedges and islands where a ramp leaves (`gores.ts`), a closed line round every median (`rings.ts`). `lay.ts` gives traffic, cops and GPS their roads from the same streets.
- **It's in the map file** (`streets`), as outlines and lines in whole centimeters, each point relative to the one before. The game only draws them (`src/geometry/streets.ts`).
- **What's in the way gives way:** buildings are cut back or go (`room.ts`), fences, lamps, sheds and bins move or go (`clear.ts`, `standBack.ts`), a footbridge's stairs land in front of a street (`stairs.ts`).
- **Curbs are real.** Land lies 12.5 cm over the asphalt, lowered at crossings and driveways (`level.ts`). It's solid for wheels and for a car on its roof; a car's body goes over it, or fast cars trip on it (`LAND_GROUPS`, `CAR_GROUPS` in `geometry/collision.ts`). C5's curbs work the same.
- **Medians and islands** are grass from end to end with one narrow curb round them (`greens.ts`). Parks need 500 m² and open sky, and have ways in for cars (`parks.ts`).
- **C5 and the flyovers** share one design: a hollow beam, a parapet with a steel rail, round columns (`geometry/c5Works.ts`, `cityFlyovers.ts`). Walls are smooth sheets with little grip, so a car slides along them. C5's worn asphalt fades into the city's streets (`scene/worksNear.ts`).
- **SM Aura and Market! Market! are fenced lots for now** (`pipeline/sites.ts`).
- **Two searches find what's wrong** (`npm run roads:audit`): one over shapes and paint, one with traffic driving. They read only the map file, so they run on any city.

## Consequences

- Fixes are rules and reach the whole map, and a new city gets them too.
- The map file is 7.7 MB, 2.3 MB gzipped (it was 4.0 MB and 970 KB), and building it takes 2 to 3 minutes. The game's main chunk is 52 kB bigger.
- The map QA measures the drawn asphalt instead of bands along the ways (`pipeline/asphalt.ts`).
- Traffic stays off C5 and the 26th Street bridge until C5 opens past the fence.
- 14 poles of traffic lights stand near a crossing or on the wrong side of a small junction. They stay until the signals are redone.
