# 0042. Open ground closed by rule

**Status:** Accepted, 2027-01-01. Adds to [0018](0018-world-channelling.md), which closed picked lots one by one.

## Context

After the streets were laid by rule ([0041](0041-streets-laid-by-rule.md)) a car could still leave them almost anywhere: about 151 hectares of plain ground between buildings, with nothing to see there and ways round every corner. Closing it by hand, spot by spot, would have to start over in the next city.

## Decision

- **One step at the end of the build closes it** (`pipeline/closeOff.ts`). Streets, sidewalks, parks and everything that stands there are cut out of the land, and the outline of what's left gets an edge, at the back of the sidewalk. Parks, medians and the parking yard stay open.
- **One look per block, never two that meet.** Blocks whose buildings stand at the sidewalk get yellow and black bollards, the others a see-through railing with a stone pier at its ends, its corners and at most every 18 m. Small houses get lot walls with steel gates, big empty lots the construction hoarding. Neighboring blocks count too, so a street doesn't change at every corner.
- **Two shortcuts stay open** (`CLOSE.cut.open`): gaps 8 m wide with a pier on each side, in the middle of a footpath where there's one, with nothing parked or standing in front.
- **Loose ends run on** to the next building or wall, and bollards end straight instead of curling round a corner.
- **The build stops if anything touches** (`clashes`): new pieces against each other and against all that stands there, streets, parks, ramps and parked cars, in height too.
- **Drawn light.** Bollards and piers come in 150 m squares and only near the camera. Of a railing far away only its base and top bar are drawn.

## Consequences

- About 3 hectares can still be reached, nearly all on purpose.
- 48 parked cars that stood in an edge or in front of a shortcut are gone.
- On Medium 11 to 16% more triangles are in view than before and about 10% more draw calls (four spots measured). The map file grew from 2.3 to 2.5 MB gzipped, and the build takes about 9 minutes on a slow machine.
- The map QA leaves these pieces out of its check for walls on roads: they close footpaths on purpose, and `clashes` checks them against the streets as drawn.
