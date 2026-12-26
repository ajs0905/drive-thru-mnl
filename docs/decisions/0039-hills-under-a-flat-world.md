# 0039. Hills under a flat world

**Status:** Accepted, 2026-12-26. Replaces the flat ground of [0037](0037-streets-below-street-level.md) under the rest of the city.

## Context

BGC lies on a plateau: its streets rise and fall, and it drops toward C5, Kalayaan Avenue and Embo. The game was flat but for flyovers and the cut of C5. Everything in it (traffic, cops, roadblocks, resets, parking decks, the light on the road, the collisions) works with heights over the street. Sloping the physics' ground would have touched all of it.

## Decision

- **The game's world stays flat, and the ground is bent under it.** The real ground is one height grid in the map (`hills`, every 10 m, a smooth surface through it: `geometry/hills.ts`). A road's `z`, the cut, a deck and a car's height all stay over the street.
- **Drawing lifts everything by the ground's height.** The big still meshes are laid over it when they're built, triangles cut where a straight edge would stray (`MeshBuilder`'s `hills`); all else is lifted in the vertex shader (`scene/hillShader.ts`), and so is the camera. What's worked out against the camera on the CPU goes through `flatten` or `inSight`.
- **Streets are level from curb to curb** (`pipeline/levelHills.ts`). A first version laid them straight on the hillside: they leaned up to 14%, and cars slid and turned on them.
- **A car feels the slope as forces** (`hillPull`, `physics/car.ts`): pulled down it along its nose as hard as it stands on it, a little lighter over a crest, heavier in a dip. Nothing pulls it sideways, it stops on the brakes as on level ground, and standing off the gas it's held.
- **The vertex shader blends the heights itself.** The graphics chip's own blending goes in 256 steps, so every point of a moving car jumped by up to 6 mm: the car trembled.
- **Shadows follow the ground:** those under the cars bend with it, the sun's shadow map moves in whole dots uphill too, and whether a car is in the shade is asked along a ray bent like the ground.
- **Buildings stand level**, their walls reaching down to the ground on the low side. The five parking decks and C5, from side to side, are level in the grid itself.
- **Steeper than real:** 2.6 times, so it reads from the driver's seat. Half of the road length is steeper than 1.9%, a fifth steeper than 4%, a twentieth steeper than 7.5%; the steepest is 21%, for a few meters.

## Consequences

- No code that works with heights changed: cops, traffic and resets run as before, and chases come out about the same as on flat ground.
- It isn't exact: a car leans with the ground instead of turning with it, and traffic doesn't slow down uphill. At these slopes neither shows.
- New shaders have to add the ground's height themselves (`HILL_GLSL`). One that doesn't draws its thing at the wrong height.
- Roads, ground and curbs take more triangles: 31% more drawn on Low at the start spot. Medium and Low follow the ground a little less closely.
- The map file grows by about 89 KB gzipped, the city takes about 0.3 s longer to build on a desktop, and the map's own build about 30 s longer.
- `?hills=0.5` halves the hills and `?hills=0` is flat, to compare.
