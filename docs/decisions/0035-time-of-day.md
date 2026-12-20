# 0035. Time of day: one set of numbers for the whole look, and lights drawn flat on the road

**Status:** Accepted, 2026-12-20. Replaces the sky of [ADR 0011](0011-lighting-by-quality-tier.md) and its fixed sun.

## Context

The city only had an afternoon. Day, sunset and night change everything at once: the sky, the haze, the light, the shadows, the windows, what the paint and the glass mirror. They have to blend slowly while driving, run on a low-mid range phone, and never need a material compiled again or a hitch at dusk. A city's worth of real lights (1,195 street lights, every car's headlights) is far past what forward rendering can do.

## Decision

- **A look is plain data** (`scene/looks.ts`): day, sunset and night are three sets of the same numbers, and anything between two of them is a mix. A clock without three.js (`scene/timeOfDay.ts`) says where between them it is.
- **Every shader reads the same numbers.** `scene/look.ts` keeps them in one array that all the materials share, and puts them into three.js's built-in materials in place of the fog. Changing the hour is writing one small array a frame: no material is touched, nothing recompiles.
- **One sky function** for the sky, the haze, the mirroring in windows and paint, and the sheen on the road, so the city always fades into the sky behind it. The physically based sky is gone: it can't do a night, and its colors couldn't be picked.
- **No real lights except the sun or the moon.** Street lights, headlights, brake lights and police lights are soft shapes added onto the road and the air, instanced, and not drawn at all by day. Where they overlap, each adds less the brighter it already is, so nothing burns out to white. Headlights are cut off at walls with a few rays per car instead of a shadow map per lamp.
- **The light dims before it moves** from the sun to the moon, so shadows never swing across the city. The moon casts none, and the shadow map isn't rendered at night.
- **Auto, or held.** Auto goes day (6 minutes), sunset (4), night (6) and round again, the last 75 seconds of each blending into the next, and only runs while driving. The Display tab can hold any of the three.
- **The tablet's car pictures stay in the studio:** the Showroom and the 3D viewer have a fixed look of their own, whatever the hour.

## Consequences

- Every pixel does a little more math than before (PERFORMANCE.md has the numbers), on every tier. There's no post-processing pass, and no bloom: the halos and cones already read as glow.
- Flat lights don't climb walls or cars: a car under a street light doesn't get brighter, and headlights don't light what's in front of them except the road.
- The haze lives in three.js's fog chunks, so a three.js update that renames those has to be followed in `look.ts`.
- A new material gets the haze and the grade by itself if it's one of three.js's built-in ones with fog on; a hand-written shader has to include `LOOK_FRAGMENT`.
- Weather is another look to mix in, plus a wet road.
