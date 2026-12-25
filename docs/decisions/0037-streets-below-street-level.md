# 0037. Streets below street level, starting with C5

**Status:** Accepted, 2026-12-26

## Context

The city was flat: one box of ground, with only flyovers above it. The real edge of BGC isn't. By SM Aura, C5 runs in a cut under 26th Street, a covered lane runs along the wall beside it, and the northbound service road climbs back up onto a wall over the houses on the other side. OpenStreetMap only says which road passes over which (`layer`), not how high anything is, and free elevation data has one reading every 30 to 90 m, which turns a wall into a long hill.

## Decision

- **A road's `z` can be negative.** It already meant height over the street. In the cut it goes down to -7.5 m, so routing, traffic, cops and resets need no second idea of height.
- **Heights are set by hand, by OSM way** (`pipeline/levels.ts`), from what's known of the place and normal clearances. They're measured along C5, straight across from its northbound side, so roads that run side by side are level with each other. Only about 20 places in the area have a bridge or a tunnel and need this.
- **The ground around them is a small height grid** in the map (`terrain`, 4 m cells). Everywhere else is still 0.
- **The walls, slopes, medians, the covered lane and the bridge are built from the real roads** (`geometry/c5Frame.ts` cuts across them every 4 m, `geometry/c5Works.ts` builds the shapes). Drawing and collisions come from the same shapes. Nothing is laid out that isn't on the map, but for the road works.
- **The ground you drive on down there is its own collider**, one-sided, with Rapier's fix for the seams between triangles. Without it, a car at speed caught on them and lost up to 5 m/s. The flat ground is four boxes around the hole.
- **The drivable area reaches the service road's wall**, which is the edge there: no fence behind it.
- **A gap in a railing needs a reason.** The one way down off the service road is where the road is dug up.
- **Drawn in its own chunk, three ways:** painted materials with bumps on High, plain ones on Medium, and those with fewer shapes on Low (39,000 triangles instead of 86,000).

## Consequences

- C5 between SM Aura and Market! Market! can be driven, on two levels, with cops and traffic on both.
- The heights are estimates. They can be off by a meter or two and are changed in one table.
- The map file grows by about 73 KB gzipped: the height grid, more roads, and more city past the new edge.
- The golden replays were recorded again: a bigger map gives traffic other cars.
- BGC itself is still flat, and so are the other cuts (Kalayaan Avenue's, the underpasses). They can use the same parts.
- The older flyover decks still have the seams.
