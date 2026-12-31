# Algorithms

The algorithms in Drive Thru MNL, where each one runs and what it's for. Numbers are from `npm run bench`, the tests and the pipeline's output; the README has the short version.

Related: [README](../README.md), [ARCHITECTURE.md](ARCHITECTURE.md), [DATA.md](DATA.md) (each pipeline step), [all docs](README.md).

## Computational geometry and mesh generation

Mostly in the pipeline (`pipeline/`) and `src/geometry/`.

- **Equirectangular projection**, verified against Haversine distances: turns latitude and longitude into local meters around the district's origin.
- **Sutherland-Hodgman polygon clipping and earcut triangulation**: cut footprints to the map, cut building walls back off the roads, fill roofs, land use and road surfaces.
- **Extrusion**: buildings as low-poly prisms (hip roofs and podium towers where the outline allows), with windows and shopfronts drawn by shaders from per-vertex data instead of textures.
- **Polyline offsetting, mitred deck joints and convex-hull junction stitching**: road ribbons, flyover decks without cracks, one polygon per junction (1,384 of them).
- **Catmull-Rom splines**: round the flyovers' and ramps' curves.
- **Contour tracing, Ramer-Douglas-Peucker simplification and a breadth-first distance transform**: wall off empty lots at the back of the sidewalk.
- **Rotating calipers (minimum-area rectangles) and polygon scaling**: hip roofs on houses, towers stepped back from their podiums.
- **Separating Axis Theorem (SAT) overlap tests**: keep parked cars, roadblocks, street furniture and reset spots clear of obstacles.
- **Polygon offsetting and booleans** (Clipper): one outline for all asphalt, sidewalks and curbs cut from it, corners rounded by growing and shrinking a shape.

## Spatial indexing and graphs

- **2D spatial hash grids**: fast "what's near this" lookups for every placement, footprint test, physics pool and culling pass.
- **Union-find and road graph walks**: merge the nearby junctions of divided roads, follow roads through junctions, group traffic lights per intersection.
- **Greedy graph coloring**: give overlapping roads at interchanges a draw order, so nothing flickers.
- **Constrained placement search**: pillars out of the lanes below, cars along the curbs, the nearest open road for a reset.
- **Directed road graph with Tarjan's strongly connected components**: 1,706 nodes and 3,062 directed edges, built in the browser in about 0.1 s, one-way streets respected; routes stay in the largest network you can drive both into and out of (2,763 of the edges).
- **Edge-based A\* with ALT landmark bounds**: routes for the cargo runs and the GPS line, U-turns penalized. On 1,000 random routes: 179 states expanded per route on average, against 612 for A\* with straight-line distances and 1,447 for Dijkstra, all three agreeing on every route (`npm run bench`).

## Traffic

All in `src/traffic/`, plain TypeScript with no rendering, so it runs the same in tests and the bench.

- **Intelligent Driver Model** car-following on the road graph, with lanes fitted into the room parked cars leave.
- **Junction reservations**: junctions clustered by union-find and reserved one movement at a time, so cars cross without passing through each other.
- **Signal compliance**: fixed-time two-phase traffic lights per junction cluster (a 46 s cycle); cars queue at red and clear on green.
- **Kinematic bicycle model** on the path: the front axle follows the lane, the rear axle trails it (a tractrix), and the front wheels turn into every sideways move.
- **Cubic Bézier curves** through every junction, paced by arc length.
- **Lane changes in the spirit of MOBIL**, driven as quintic S-curves with the signal on; exits picked on entering a roundabout.
- **Evasive steering**: your car projected to the moment it meets a traffic car decides which way that car dodges, checked for room and for anyone alongside or oncoming on that side.
- Cost: about 0.1 to 0.15 ms per step for 36 to 64 cars, with no footprints overlapping in five simulated minutes (`npm run bench`).

## Police pursuit

Kamote Mode, in `src/kamote/`: plain TypeScript with no rendering, stepped by the game session. The drive (`scene/copBody.ts`) casts the rays and lands the hits. How a cop drives is in `src/kamote/ai/`.

- **Violation detection** against the road graph, the live signals and the stop signs: stop lines crossed on red, the wrong side of the road, speed over the limit, stop signs rolled, plus counters the drive keeps for damage and hits. Each one re-arms only after a stretch back within the rules, so a long one counts once.
- **A state machine with heat points**: seen violations and time in sight add heat, which takes the chase up through alert levels 1 to 4 (level 5 takes 20 minutes and 8 disabled cops); the BUSTED, EVADE and COOLDOWN bars decide how it ends.
- **Line of sight two ways**: ray casts against buildings, walls and structures from each cop to the player's middle, nose and tail (within 140 m) for whether it sees them; and 2D segment tests against building outlines (`sightLines.ts`, on a spatial hash) for bringing backup, ambushers and roadblocks in where the player can't see them arrive.
- **A\* with ALT landmarks on the cops' own road graph**: one-ways both ways (the wrong way at 1.3 times the time) and up the parking deck ramps, replanned about once a second, with **pure pursuit steering** along the route and a search window round the last answer so a route that doubles back doesn't confuse it.
- **Greedy slot assignment**: each spot round a slow or stopped player (behind, the doors, ahead, more ahead at higher levels) goes to the nearest cop, one already on it keeping it unless another is much nearer; a play's spots too, the ones ahead first. The spots beside and ahead of a moving player are standing jobs: kept at least 6 seconds, and after that until another cop is 20 m better placed.
- **Starting with a quorum**: a box needs one cop ahead and one behind to begin, and the sides join as they get there; waiting for every place to be filled at once, most boxes never began. A building within reach of the player's side, found on the sight-line grid, takes one of the places.
- **Utility scores to pick an action**: strike, park, block, swing round, take a station, meet, follow or travel, each saying how much it wants to happen in the cop's situation; the most wanted one gives an order (where to, how fast), and one driver shared by every cop turns it into pedals and steering.
- **Predicted intercepts and cut-offs**: cops coming across the player's way or head on aim for where the player's front will be; ones going for a door or a spot ahead route to where the player will be 3 to 8 s on along their road, often down a parallel street, but only when their own way there takes no longer.
- **Pace from the player's car**: a cop's engine and top speed are shares of the player's (by alert level and kind of cop), plus up to 20 to 40% more far behind, gone by 35 m. A cop still making up ground can't strike.
- **The player's own line**: the way the player drove is kept as a point every 2 m for the last 150 m, and the cops behind follow it at a distance back along it each, in staggered rows of two where the road has room, with its bends taken at the speed their radius allows, instead of all steering straight at the player.
- **Closest approach between cops**: each looks 1.5 s ahead at where it and the cops near it will be, steers off the ones it would touch, and brakes to the pace of one in front, instead of treating them like walls.
- **Corner speed from the bend and the road's width**: the radius a car can take through a turn of the route when it may cut it by 2 m, so a kink where two roads join costs nothing and a right-angled corner is braked for.
- **Stuck by distance, not by speed**: on the gas and under 3 m from where it was 3 s ago, a cop backs up, longer and to the other side each time in a row.
- **Ray feelers**: rays 15 times a second against buildings, walls and columns: ahead from the front's two corners and its middle, well off to each side, and, once something is ahead, just off the nose to each side and toward where the cop is heading. It goes round on the side that's open past the thing and stays with that side for half a second; a wall ahead with the way it's turning clear is only a bend. With the way ahead clear, a side ray only counts by how far off the cop's side what it hit is.
- **Trying lane changes ahead of time**: for everything that can move or be moved (traffic, parked cars, props, wrecks, roadblock pieces), a cop predicts 15 times a second where each will be over the next 3.5 seconds, and where it will be itself on the line it's about to drive. If that hits something, it tries shifts of up to 5.6 m to either side, each a smooth lane change as quick as its tires allow, starting from how fast it's moving over already and measured from the road's way; then a second change past the first thing it would hit, and the same ways while braking. Traffic pulls over to its own right for the siren, so a way through there counts as worse. It takes the one that hits nothing (or hits the latest), clears the walls and turns it aside the least, keeping to the way it has just picked, and turns as hard as that way needs. No way past: it brakes for what's in front. While it does this its slide and swing are damped, so it settles on its line instead of fishtailing.
- **Closing a road with cars**: a roadblock's formation leaves its weak side, then every stretch still open is filled with cars as long as one fits, square across or turned just enough to fill it, then a second row behind when the level wants more cars; only what's left gets barricades. Of the places down the road ahead, the one with the fewest barricades wins.
- **Sampling across the road for gaps**: a roadblock's width sampled across, each sample taken or open by the cars, barricades and drums there, and the open runs kept as gaps; a cop goes through only one its car fits.
- **A director over the cops**: a small state machine (follow, form up, warn, strike, let the player recover) runs one play at a time (and one set up out of sight ahead beside it), picked by the level's odds and never the same twice in a row, casts the nearest cops already going the player's way into its spots, and hands every other cop a following part: the lead, up to two flankers at the rear corners, a scout or two ahead, and the rest in an order that only changes when one gets well past another. A hit by anyone ends the play for everyone.
- **Predicting a head-on hit**: the rammer's nose and the player's car are carried on at their speeds to the moment they'd meet, for how fast and over how much of their widths; 0.16 s before it, time slows down (short variable physics steps, so it stays smooth on any screen).

## Physics

`src/car/` (pure, testable) and `src/scene/` (bodies in the world).

- **Our own car model** on Rapier's bodies at a fixed 60 Hz (`src/physics/`): ray-cast suspension with anti-roll bars, slip-curve tires sharing one grip budget by load, an engine with gears, and arcade assists on top (stability, traction, countersteering, a handbrake drift that settles at an angle).
- **Static collision meshes from the map data**: about 99k triangles (64k walls, 35k drivable decks and posts), built from the same shapes the renderer draws.
- **Pooled bodies near the player**: parked cars within 70 m, at most 28 knockable props within 35 m, roadblock pieces within 45 m, at most 30 debris pieces.
- **Bumps as two-car collisions**: traffic follows its lane on rails until something is about to hit it, then becomes a real body with its own weight, so the solver shares the hit between the two; after it the car runs on the car model (tires, springs, a driver on the brakes) and rejoins its lane once it settles. A parked car does the same with only its handbrake on.
- **Predictive contacts**: a car meets what it's about to run into up to a meter ahead, by how fast the two close in, instead of once it's already 40 cm inside it at 90 km/h, so a hard hit is shared over the right masses in one go and nothing sinks in or stops dead.
- **Strikes as pushes at the contact point**: a cop's ram, swipe or shunt adds an impulse where it touches the car, so the car turns round its own tires.
- **A PIT as pressure over time**: while the cop touches the player's side behind the middle, a pressure builds from 0 to 1 over 0.75 to 1.1 s by alert level, quicker the harder it drives in and the heavier it is, slower by up to three quarters while the player steers against it; apart, it's gone in a third of a second. It pushes the tail out by as much as there is of it. Only at 1 do the car's assists let go for a moment, and the slide that leaves isn't taken for a drift, so countersteering still catches it. A PIT, ram or swipe lands only against the car's side; from right behind it's a bump.
- **Roll pushes from crashes**: a crash's speed change, by how much of it was sideways, adds a roll that can flip a car; a cop rolls less the heavier it is (by the square root of its weight). A crash spread over several steps only ever adds to its roll. The player into a cop's side goes by how fast they drove into it along the contact's normal, less near its ends (that turns it round), and the roll is held for a few steps while the cars are still pressed together.
- **Cop HP from speed change**: crashes cost a cop HP by how hard they were and what it hit (the player's car the most, into the side more), and a cop with no HP or left tilted over is disabled.
- **Camera ray clipping** with a collider filter, so the chase camera stays out of walls but passes trees and decks.

## Rendering

`src/scene/`, React Three Fiber over three.js.

- **Merged meshes per 1.2 km grid cell** and **GPU instancing** for repeated props and cars.
- **Frustum and distance culling** for the instanced props, parked cars, traffic (full models near, box cars far, by tier) and signal lamps.
- **GLSL shader injection**: lane markings, zebras, windows, shopfronts and the cars' Fresnel reflections from per-vertex data, no textures.
- **Render on demand**, throttled shadows, adaptive resolution and reversed depth.
- **Per-frame sun shadows** for anything moving (the shadow map itself re-renders only every few frames).
- **LRU tile caching** for the minimap and the full map.
- **Baked light maps** for the parking decks: the lamps' even light, daylight from the open sides and entrances, and shade under parked cars and round columns, worked out once per building into a small texture that everything under the decks is lit by.
- **A small software rasterizer** (`tools/car-thumbs.ts`) that draws the Showroom's pictures from the models, with the game's sky reflections.

## Map QA and determinism

- **Rasterization and flood fill**: find unpaved holes in the road network, then pave them with the same detector.
- **Deterministic map QA**: 33 geometry checks on the real output (buildings on roads or in each other, ramps and pillars in lanes, gaps between deck pieces, unpaved holes, misplaced signals, trees on roads and more), each count with a baseline in CI that can only go down (`npm run qa`).
- **Deterministic pipeline**: running it twice gives a byte-identical map file, and CI fails if the committed one differs.
- **Deterministic headless simulation**: golden replays of cargo runs driven by a pure-pursuit autopilot in the real physics, recorded as run-length encoded keys and played back in CI, where they must end within 5 cm (`npm run replay` records them).
- **Rule-based placement from road attributes**: stop signs before unsignalized junctions with a bigger road, one-way signs facing the cross traffic, speed limits from `maxspeed` tags, kept clear of driveways, crossings and other furniture.
