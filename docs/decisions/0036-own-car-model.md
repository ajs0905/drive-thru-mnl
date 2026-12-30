# 0036. Our own car model on Rapier's bodies

**Status:** Accepted, 2026-12-22. Replaces the ray-cast vehicle and the drift assist of [ADR 0008](0008-car-physics.md); Rapier stays the engine.

## Context

The cars ran on Rapier's ray-cast vehicle. Its tires hold with a plain friction limit: a car sticks completely until it lets go, so drifts, spins and anything in between had to be added on top by setting velocities. Hits had the same problem. A cop's PIT was a spin set on the player's car, traffic on its lane was a wall moving at its own speed, parked cars were boxes sliding on their undersides, and cars standing off the ground let props slip under them. Each fix for one case broke another.

Compared on a test track (`?lab`), driven by hand: our own model on Rapier, the same model on Jolt, and Jolt's own vehicle. The model mattered far more than the engine. On Rapier and on Jolt it drove within a few percent of the same, and Jolt would have been a second engine to keep.

## Decision

- **The car is our own code, the engine only gives it a body** (`src/physics/car.ts`, engine-neutral and unit tested; `engines/rapier.ts` joins the two): springs, dampers and anti-roll bars per wheel, tires with a slip curve that peaks and falls off, load per wheel, one grip budget for driving, braking and cornering, an engine with gears, front or rear wheel drive.
- **Arcade help on top, as numbers per car** (`handling.ts`): grip that rises with speed, stability, traction control, countersteering, turning in on the brakes, and a handbrake drift that settles at an angle. The player's cars are forgiving, the cops steady, traffic plain. Since 2026-12-25 each player's car also has its own `Feel`: how hard the stability help lets it turn, how wide the gas pushes it, how its handbrake slide holds and ends, and MNL 09's tail stepping out on the gas. Those numbers were once shared, and eight cars with different tires and engines still turned and slid the same. Since 2026-12-30 every car also turns 1.7 to 2.2 times as hard as its tires alone would from about 60 km/h up (`car/turning.ts`): at 80 km/h with the gas held they ran wide at every junction. It's sideways only, so pulling away and braking are as before, the tires' forces act higher up so nothing leans more, a quick tap of the steering gets less of it, and the cops have most of it too.
- **Everything that drives uses it:** the player, the cops, and traffic and parked cars from the moment they're hit. Until then traffic is moved along its lane and parked cars sleep, which costs almost nothing.
- **The player's steering has weight** (2026-12-30, `car.ts` `EASE`, `TAP`, `SCRUB`): twice the turning came on and went off at once, so a short press threw the car over. Now it answers right away with part of it, builds up while it's held and eases off when it's let go; the extra turning is for steering that's held. That's all for speed (`EASE.from`, `EASE.full`): under about 80 km/h, where the corners are, the car turns in at once, and from about 105 it has all its weight. On the handbrake and in a slide it's as quick as the hands. Turning hard costs a bit of speed at speed, leaves dark tire marks and, in the hardest turns, a little smoke off the back tires, and the drawn body leans up to about 4 degrees (`car/bodyMotion.ts`).
- **The wheels stay in their arches** (`car/archRoom.ts`): a nose pushed down hard drew the front wheels through the hood. The drawn body leans less then, and rises off its wheels by what's still too much; the wheels stay on the road.
- **Hits come from weight and speed.** Two cars that meet are two bodies and the engine shares the hit. What the game adds is a push at the point of contact, not a velocity: a cop's strike by alert level, and only against the car's side; for a PIT, a push that builds up only while the cop keeps leaning, so a tap is a nudge; a roll when the player drives into a cop's side, by how fast. After a hit the assists let go for a moment, so a PIT turns the car, and come back, so steering into the slide catches it.
- **Cars meet what they're about to hit a step early** (predictive contacts), instead of from inside it.
- **Fixed 60 Hz.** 120 costs twice as much on every device, and with predictive contacts 60 holds up in hard hits.
- **Checked by whole drives and whole chases:** the golden replays run on it, and so does the headless police force (`tools/chaseSim.ts`), which can put the old and the new physics side by side.

## Consequences

- The cars have no continuous collision detection of Rapier's since 2026-12-25: the predictive contacts do its work, and it took 85% of the engine's time in a chase.
- Feel is ours to tune, in plain numbers, and tests can hold it: corner grip, drift angles, how far a PIT turns, which hits roll a car.
- It costs more than the ray-cast vehicle: about 0.2 ms a step for the player's car (nine feelers under each tire, so it rides over curbs; since 2026-12-25 only where the ground isn't even) and 0.05 to 0.1 for a cop. PERFORMANCE.md has the numbers.
- A test that fakes one hit on flat ground isn't enough. Rolling a cop worked square into its doors and hardly ever in a real chase, where hits come at an angle; the tests now drive into cops in a real chase too.
- `?oldphysics` keeps the ray-cast vehicle to compare with. It goes once nobody needs it.
