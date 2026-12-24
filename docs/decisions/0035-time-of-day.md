# 0035. Time of day: one set of numbers for the whole look, and lights drawn flat on the road

**Status:** Accepted, 2026-12-20; rain added 2026-12-25. Replaces the sky of [ADR 0011](0011-lighting-by-quality-tier.md) and its fixed sun.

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
- Weather is another look to mix in, plus a wet road: see below.

## Rain (2026-12-25)

Rain had to go over any time of day, come and go without a hitch, and stay cheap enough for the same phones.

- **Only looks.** A wet road grips like a dry one: rain nobody asked for shouldn't make the car slide in the middle of a chase or a run. There's no setting: every 12 to 15 minutes of driving it rains for 2 or 3, four in ten times hard.
- **A rained look is worked out from the look it falls on** (`rained`), not a fourth set of numbers to keep in step with the others: grayer, a closer haze, no sun, the lamps on by day too.
- **The street in the puddles is the frame before.** Drawing the street a second time from below was out of the question. The finished frame is copied, and the road looks up what stands along each reflected line of sight in it, taking it all to be about 40 m off: right for the far side of a street, a little wrong close by, where ripples hide it. The copy's smaller sizes give the blur on the damp asphalt. What isn't on the screen can't be mirrored, so toward the edges the puddles go over to the sky's colors, which is all they show on Low.
- **Damp with puddles, never one mirror.** One mask, worked out once into the asphalt's noise texture, tells the road and every light on it where water stands.
- **Lightning is an illusion too:** a flash in the shared sky, which the haze, the windows, the paint and the wet road all read, plus a moment of stronger light from all round, and sometimes a bolt drawn in the sky. A real light would need its shadows drawn again for a few frames, a stutter at the very moment everyone looks. Two flickers at most, never closer than ten seconds in a downpour, and none on a device set to reduce motion.
- **Dry under cover:** with the car under a flyover, the drops, the splashes and the water on the road stop round it. Inside a parking building there's no rain at all, nor drops on the screen; on its open top deck there is. It goes by the car, not by each spot, so from outside a flyover's underside looks wet.

The road is most of the cost (PERFORMANCE.md has the numbers), then the copied frame.
