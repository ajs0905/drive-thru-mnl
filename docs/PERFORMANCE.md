# Performance

Budgets per quality tier, what's been measured, and how to measure on a real phone. Tiers are described in [ARCHITECTURE.md, Quality tiers](ARCHITECTURE.md#8-quality-tiers).

## Budgets

Targets the game should meet once tiles and tiers are in. "Phone" means a low-mid range Android phone, the reference device for the Low tier.

| | Low (low-mid phone) | Medium | High (desktop) |
| --- | --- | --- | --- |
| Frame rate | Steady 30 FPS | 45 to 60 FPS | 60 FPS |
| Draw calls | ≤ 60 | ≤ 120 | ≤ 250 |
| Triangles on screen | ≤ 150k | ≤ 300k | ≤ 800k |
| JS heap | ≤ 100 MB | ≤ 150 MB | ≤ 300 MB |
| GPU buffers | ≤ 40 MB | ≤ 80 MB | ≤ 200 MB |
| First view (4G, cold cache) | ≤ 3 s | ≤ 3 s | ≤ 2 s |
| Longest main-thread stall while driving | ≤ 50 ms | ≤ 50 ms | ≤ 33 ms |

Download budgets, checked on every build (`npm run size`, `tools/bundleBudget.ts`), gzipped: main chunk 470 kB (three.js, React and the 3D libraries, the menus, the map building and the game session; raised from 430 kB on 2026-12-12 at 443.1 kB, since Kamote Mode's cop logic and parking deck layouts run in the game session), Drive chunk 900 kB (about 836 kB of it is the Rapier physics engine; its compat build packs the WebAssembly into the JavaScript), CSS 9 kB, any other chunk 25 kB. Since the test track (`?lab`, 2026-12-21) shares Rapier with the drive, Rapier is a chunk of its own (budget 860 kB, 830 kB used) and the Drive chunk is the rest (budget 70 kB, 52 kB used): the same download, in two files. Set a few percent over the sizes on 2026-11-17, so an accidental import shows up (the traffic sim slipping into the main chunk added 8 kB). The map data (806 kB gzipped) isn't a chunk; `data:check` keeps it to what the pipeline builds. A later step: Rapier's build that ships the engine as a separate `.wasm` file, about 220 kB smaller gzipped (its WebAssembly is 803 kB gzipped as base64 text, 586 kB as a binary file) and cached on its own.

The big map and the driving HUD load with the drive since 2026-12-26: about 10 kB less in the main chunk.

## Measured

### 2026-11-14, before tiles (whole map at once)

Headless Chrome on a desktop CPU with a software renderer (no GPU), so frame rate here is meaningless; everything else is representative. Updated after the Better buildings and Lighting milestones (values before Better roads + sky in brackets). Draw calls and triangles are per tier and count every render pass in a frame (the overlay adds them up).

| What | Value | Notes |
| --- | --- | --- |
| JS bundle | 1.22 MB, **342 KB gzipped** (321) | Mostly three.js, React Three Fiber and drei (drei is only used for `MapControls`) |
| Drive chunk | 2.3 MB, **867 KB gzipped** | Downloaded only when driving starts: the Rapier physics engine (WebAssembly embedded as base64, which compresses poorly) plus the car code. The car model is 16 KB gzipped |
| Map data (`bgc.json`) | 3.13 MB, **751 KB gzipped** (657) | Whole map in one JSON file; junction polygons, gap patches, zebras and lane/sidewalk tags added about 80 KB, walls, trees and fixtures 15 KB more |
| City mesh build | **about 300 ms** (213), main thread | Freezes the page while it runs; sidewalks, junction polygons and roof prop placement (about 15 ms) are new work |
| Draw calls | **about 50 to 80** (8) | Layers split into 1.2 km grid cells so off-screen cells are skipped; the shadow pass adds a few on Medium and High while the camera moves. Trees and street fixtures added 10 to 17 (two instanced shapes per cell, plus their shadows); the tree models add 6 to 11 more on Medium and High (up to four models per cell). |
| Triangles drawn | Low **about 265k** at street level, **296k** in the overview; Medium and High **about 315k to 350k** | Everything stays on the GPU, but cells off screen are skipped. Trees are 35k on Low (919, 38 triangles each) and 63k on Medium and High (tree models, 68 on average), hidden past 1 to 3 km per tier; about 38k rooftop details (2,800 instances, hidden past a distance per tier); the filler city is 3,300 blocks on Low and 8,200 on Medium and High. Shadow re-renders only draw cells near the shadowed square |
| GPU buffers (estimated) | ~30 MB | 213k merged triangles x 3 vertices x 36 bytes (position, normal, color), plus 16 bytes per road and building vertex for markings and windows |
| JS heap after load | **about 51 MB used** | MapData objects + typed arrays |
| Pipeline | 2.5 s processing (0.67) | `npm run pipeline`, output byte-identical on re-run. Most of the increase is the 0.5 m paving raster around every junction (run twice); offline, so it doesn't affect players |

**Against the Low budget:** draw calls and memory are fine. Triangles (about 265k to 296k) are still over the 150k Low budget because 1.2 km cells are coarse, and the 300 ms build on the main thread would be several times longer on a phone. Both are what tiles, distance-based detail and a Web Worker build are for.

### Performance pass (after the first desktop measurement)

The development laptop measured **23 FPS on High** (46 draw calls, 452k triangles). The cost was mostly per pixel: the logarithmic depth buffer disabled early depth testing, the pixel ratio went up to 2, the 4096 shadow map was re-rendered every frame, and screen-space ambient occlusion ran on multisampled buffers. Changes: reversed depth buffer, lower pixel-ratio caps with automatic scaling from the frame rate, shadows re-rendered only when their area moves (plain PCF, 1024/2048 maps), no clouds on Low, ambient occlusion dropped and multisampling replaced by SMAA. On the software renderer used here (vertex-bound, so a weak stand-in for a GPU) at a fixed 480x300: Low 4 → 4 FPS, Medium 2 → 3, High 1.5 → 3. On the development laptop High went from 23 to 77-105 FPS; see below.

### Second performance pass

After the first pass the development laptop ran Low and Medium at the screen's 144 Hz limit but High at 70 to 85 FPS. Changes: no post-processing chain on High (hardware anti-aliasing instead, pixel ratio capped at 1.25), shadow re-renders throttled while the camera moves, layers split into grid cells for frustum culling, rooftop details hidden by distance, filler city in direction sectors, and frames drawn only when something changes (idle costs nothing). Two libraries removed. Software renderer at 480x300 (vertex-bound stand-in): Low 4 → 7 FPS, Medium 3 → 3, High 3 → 2 to 3. Draw calls 40 to 60 depending on the view; triangles drawn at street level about 230k on Low (was 285k always).

### Tree models

Built-in tree models replace the trunk-plus-crown trees on Medium and High ([ADR 0013](decisions/0013-tree-models-built-in-code.md)). Same headless setup, 1280x720, `?render=always`, main pass only (no shadow re-render in these frames); draw calls / triangles:

| View | Low (unchanged) | Medium before → after | High before → after |
| --- | --- | --- | --- |
| Park (`cam=-170,28,-30,-80,2,-90`) | 57 / 280k | 60 / 307k → 70 / 332k | 64 / 312k → 74 / 337k |
| Palm street (`cam=760,22,-880,840,2,-990`) | 32 / 130k | 32 / 149k → 38 / 165k | 32 / 149k → 38 / 165k |
| Overview (README hero) | 68 / 305k | 77 / 357k → 88 / 384k | 79 / 360k → 90 / 387k |

Whole map: 34.9k → 62.7k tree triangles, 14 → 26 instanced tree meshes. Medium was already over its 300k budget in the park and overview views (307k, 357k) and is now at 332k and 384k. Distance-based detail in the tiles milestone (billboards for far trees among it) is where that comes back.

### Drivable car (first step)

Parked cars (1,705 on the map): one GLB of six models, 91 KB gzipped, loaded after the city so it never holds it up. Up to 7 draw calls (one per model in view plus the far box cars). Triangles depend on how many are near: estimated from the real placements at 300 sampled spots, before culling cars outside the view (which roughly halves it), Low (35 m near, 170 m draw distance) about 20k at the median spot and 39k at the worst, Medium (70, 300) 38k and 68k, High (100, 450) 70k and 115k. Most of that is the 1,400 to 1,750 triangle models near the camera; the far box cars are 30 triangles each. In Drive mode at most the cars within 85 m are physics bodies, asleep until hit. The main bundle grew from 339 to 355 KB gzipped, mostly the glTF loader, which moved there from the Drive chunk (that one shrank from 872 to 852 KB).

The player's car adds 31,000 to 36,000 triangles since 2026-12-25 (it was 6,800 to 9,900) and 17 draw calls (body, two lamp meshes, four wheels and four brake calipers, 13 on the van and the jeepney, which have none; its two shadows, four lamp halos; halos facing away from the camera are skipped, and the lit reverse lenses are one more only while backing up); it casts no shadow-map shadow. Against the push before (headless, 960 x 540, down the avenue from the start spot): Low 108 draw calls and 283k triangles against 104 and 257k, Medium 118 and 351k against 112 and 324k, High 119 and 374k against 116 and 348k; the median frame in the software renderer, which feels triangles far more than a GPU does, is 8 to 27% longer. Not measured on the phones yet. Body lean, the gearbox and the drift assist are a few arithmetic operations per frame or physics step.

Collisions (8b, 8c): two static triangle meshes (walls; decks, ramps, pillars and posts), about 82k triangles and 3.0 MB together, built when driving starts in about 50 to 75 ms (our code) plus 60 to 100 ms (Rapier's index), measured in Node on the development container. The flyover fixes added the posts under raised buildings and the outrigger pillars (about 6k triangles) and grew the map file by about 9 KB gzipped. Per step, Rapier only tests the car against the few triangles near it, plus one ray for the camera per frame. Physics is one rigid body and a ground collider, stepped at 60 Hz. While driving, rendering is continuous instead of on demand. Headless at 960x540 on Medium, a street-level drive drew 53 to 80 draw calls and 266k to 400k triangles depending on where the car points (the chase camera sees more of the city at once than the map's usual views). Frame rate there means nothing (software renderer); on real hardware it's still to be measured.

### Looks, map scale and the edge

- **Map scale 1.2x** ([ADR 0017](decisions/0017-map-scale.md)): the same buildings, roads and props over more ground, so draw calls and triangles barely change. Camera spots (`cam=...`) in the sections above were measured before it: multiply x and z by 1.2 to find the same place now.
- **Parked cars** went from 1,705 to 981 (about 30% of the curb slots, right curb only on one-way streets), so their triangles near the camera dropped by roughly 40%. Each drawn car also gets a contact shadow: one more instanced draw call. It was a ring of 60 triangles per car; since the car look pass it's 2, with the soft edge worked out in its shader (`scene/contactShadow.ts`).
- **Cop cars:** 19,200 to 22,100 triangles up close and 6,100 to 7,500 past 30 m on Low, 50 m on Medium and 60 m on High. There are as many of them on every setting (at most 14 in a chase, 16 in the manhunt, plus a roadblock), so nothing about a chase depends on the graphics: Low only draws them lighter from nearer. Their physics is small next to the drawing: 8 cops took 0.14 ms of a physics step, 14 took 0.19 ms and 20 took 0.27 ms, measured in Node on the development container. The first five cars were 17,900 to 22,000 and 5,900 to 8,000 (20,500 to 26,900 and 5,500 to 7,200 before the car look pass, which added the plate recess, skirts, arch lips, lamp housings and the spare wheel). `tools/cops` cuts the livery coarse and splits it only where the body bends under it (`geom.snap`).
- **The cops' driving** (2026-12-20, `npm run bench:chase 1,2,3,4 hot-hatch,supercar 30`, Node on the development container): 0.11 ms a physics step for all the cops at level 1, 0.16 at 3 and 0.26 at 4 (0.14, 0.23 and 0.29 before the rewrite): the feelers are cast 15 times a second instead of 60. Over 240 chases the share of the time with a cop within 25 m went from 37 to 65% (level 1) and 50 to 70% (level 4) against the Supercar, and 66 to 81% against the Hot Hatch at level 4.
- **Getting round things ahead of time** (2026-12-23, same command, levels 3 to 5, 60 s): no slower than before it. One look at everything near a cop replaces the rays that were cast at traffic, parked cars and props. Over 24 chases of 70 s the player had a cop beside them 21 to 29% of the time, 6 to 7% before.
- **The cops' driving on a full street** (2026-12-21, `npm run bench:chase 1,2,3,4 hot-hatch,supercar 24 100`, now with traffic, parked cars, street furniture and roadblock pieces): with those in, the cops swerved 1.7% of the time and stood still on an open road 1.9%. After the fixes it's 0.7% and 1.6% (what's left is mostly dodging traffic and turning round), averaged over 192 chases. Add `empty` at the end for the bare streets of the numbers above.
- **The cops keeping apart** (2026-12-22, headless chases in the Supercar at levels 2 to 5, 6 of 60 s each): with the player on the move, cops touched or overlapped each other 2 to 6% of the time (5 to 11% before), with more of them close by; a roadblock had 3.6 to 4.0 cars and 1.7 to 3.3 barricades (2.0 to 2.3 and 5.0 to 7.8 before). The cops' own driving took 0.9 to 1.0 ms a physics step at level 4 in Node on the development container, with everything they check on a full street (0.9 to 1.2 before).
- **The cops' plays** (2026-12-21, `npm run bench:chase 1,2,3,4,5 hot-hatch,supercar 12 100`): with one director instead of a budget of moves, hits at levels 3 and 4 went from 3.3 to 5.8 a minute, about a third of them within 3 s of the last, to 1.1 to 1.4 with next to none that soon, and two or more cops striking at once from 1.3 to 4.8% of the time to 0.8 to 2%. All the cops' driving takes 0.15 to 0.29 ms a physics step at levels 1 to 4 and 0.34 to 0.38 in the manhunt.
- **The cops on the new car model** (2026-12-21, `npm run bench:chase 1,3,4 hot-hatch,supercar 6 90`, the player on it too, against the same with `old`): all the cops' driving takes 0.35 to 0.97 ms a physics step at levels 1 to 4 and about 1 ms in the manhunt, against 0.16 to 0.32 and 0.5 on the old vehicle. Under a quarter of that is their wheel rays (3 a tire, plus the look-ahead at speed); the rest is the model's own math. A phone is slower than this container, so it's the first place to look if a chase runs slow there. How long chases last and how often they end busted stayed in the same range at every level, the cops a little closer (a cop within 25 m 57 to 72% of the time, against 39 to 69%); a turn-in help on the cops (as the player's cars have) made them stick at walls three times as often, so they go without it.
- **Traffic on the new car model** (2026-12-22, the same command, against the commit before it): the traffic takes 0.41 to 0.48 ms a physics step at levels 1 to 4 (its simulation, its bodies and the cars that have been hit), against 0.36 to 0.47 with the old boxes. It stays that low because a car is on rails until something is about to hit it, runs the car model only while it's moving after a hit (0.09 ms a car, one wheel ray a tire) and sleeps once it stands; about one car at a time is out of the flow in a chase. The cops chase as before. The player's car isn't stopped dead by traffic any more, so the autopilot gets through it faster (the Supercar 47 to 66 km/h on average, it was 41 to 53).
- **The hits on the new car model** (2026-12-22, `npm run bench:chase 3,4 hot-hatch,supercar 3 60 street`, taking turns with the commit before it): the cops, traffic and all take 0.96 ms a physics step on average, against 0.92. A parked car hit runs the car model only while it moves (it was a box) and driving past the densest row (114 cars within 70 m) costs the same as with boxes; meeting things a meter ahead makes the engine's own step a little dearer in a crowd. The cops chase as before.
- **Slow motion** costs nothing extra: each frame is one physics step, a short one.
- **Car shine** (`scene/carShine.ts`): a few math operations per car pixel, no textures, no extra pass. The reflected skyline (an `atan` and a hash) is in there too. The GLBs grew by the `shine` attribute: the Sedan 16.5 → 16.8 KB gzipped, the parked models 91 → 93 KB.
- **Speed blur** (Medium and High, Drive mode): free below about 95 km/h. The first version drew the whole frame into an off-screen buffer above 100 km/h (MSAA, half float, float depth) and ran two full-screen passes (an 8-sample blur, then tone mapping); on the development laptop the frame rate visibly dropped the moment it switched on. Now the scene is drawn to the screen as usual, the finished frame is copied into a texture, and the blur is drawn over the edges only (the sharp middle is skipped). In the headless software renderer at 960x540 on High, with the blur forced on: no blur 459 ms per frame, old blur 690 ms (+50%), new blur 513 ms (+12%). Software rendering makes per-pixel work look bigger than on a GPU, so read it as a ratio. The blur is compiled at the start of the drive, so the first fast stretch doesn't stutter. Low never runs it.
- **Minimap and big map**: they drew every road and building in view as shapes on each redraw (the minimap 20 times a second, the big map on every step of a pan or zoom). Now they paste cached tiles (`ui/mapTiles.ts`), and the minimap skips redraws while the car stands still. Main-thread time per redraw in headless Chrome: minimap 0.14 -> 0.05 ms, big map zoomed out 4.6 -> 0.7 ms, zoomed in 0.8 -> 0.3 ms (the pixel work happens on the GPU in both). While the big map is open the game is paused and draws no frames, so the `?debug` frame counter drops toward 0 and then says idle: that isn't slowness.
- **Playable edge**: keeping the hoarding and roadblocks clear of buildings adds about 60 ms to the city build and about 50 ms each to laying out the roadblocks (on load) and the collisions (when driving starts), measured in Node. The hoarding is a few hundred triangles in one mesh and one draw call (ripples and seams are in the shader), plus the old outline mesh for the map view. The roadblocks are 623 concrete barriers along the road crossings, plus 47 full roadblocks with a sign and 408 barricades, drums and cones (about 77k triangles over the whole edge), five instanced meshes drawn only within the parked-car draw distance (170 m on Low), so a view near the edge draws one to three roadblocks. In Drive mode the loose pieces within 45 m are physics bodies (asleep until hit); the concrete row adds to the walls collision mesh.
- Main bundle 368 KB gzipped (was 355): the edge fence, roadblocks (with the baked Kenney shapes) and car shine code; the nested-building check is pipeline only. Map data 2.98 MB, 723 KB gzipped (was 751): the stretched map dropped some scenery past the 300 m ring.

### Menus and HUD

- **Menu**: a 92 KB still image instead of the live city, so the menu shows before the 3D city is ready. The city still builds behind it, so pressing Play needs no second wait for the map.
- **HUD**: plain DOM over the canvas, updated outside React. The speed and its arc are written straight into their elements when they change, the bars fill by scaling (no layout), the street name is looked up 4 times a second (a segment grid) and the minimap is a 2D canvas redrawn about 20 times a second, only the 100 m grid cells around the car. The big map pauses the game and draws only when moved or zoomed.
- **Font**: Overpass is bundled (no font service). Browsers fetch only the subset the text uses: the 39 KB Latin file. The tickets' numbers are in Overpass Mono (13 KB), downloaded during the first chase with the stamps' pictures (88 KB), so neither costs anything before that.
- **Loading**: the map download reports real progress when the server sends its size uncompressed; with compression it shows the megabytes read instead.
- Main bundle 379 KB gzipped (was 368): the menu, loading screens, HUD, map drawing and touch controls. The Drive chunk is unchanged.

### Lots and street furniture

Closing off empty lots and the sidewalk furniture ([ADR 0018](decisions/0018-world-channelling.md)). Headless Chrome, software renderer, 1280x720, Medium, map view, the overlay's idle counts (draw calls / triangles), before and after:

| View (`?cam=`) | Before | After |
| --- | --- | --- |
| Over a construction site (`-190,60,190,-273,0,169`) | 46 / 161k | 56 / 216k |
| Overview (`-500,400,800,0,0,0`) | 100 / 386k | 105 / 460k |
| Street level on an avenue (`-560,12,-560,-544,1,-573`) | 69 / 305k | 79 / 351k |

- The walls are barriers in the existing structure cells (no new draw calls); hoarding posts and lot wall pillars are a few boxes each. Most of the extra triangles are the walls and the containers (288 triangles each, all 64 drawn within the landmark distance).
- The dressing is one instanced mesh per kind for the whole map (18 at most), each holding only the pieces within reach of the focus, refilled when it moves 20 m (a loop over 2,876 pieces). The first version used a mesh per kind per 160 m cell and added 20 to 50 draw calls in the same views. On Low only the four landmark kinds are drawn.
- Collisions: about 87k to 113k triangles (the furniture is 8 triangles a box, the new bollards hexagonal prisms), 3.2 to 4.1 MB.
- Map data 3.25 MB, 766 KB gzipped (was 3.05 MB, 723 KB); `props.glb` 21 KB gzipped, loaded after the city like the parked cars. Main bundle 383 KB gzipped (was 382).

### The drive's own work, for phones (2026-12-25)

A manhunt with cops and traffic crowding the car ran at 6 FPS on a phone (High), and any car lost frames at top speed. Profiled in headless Chrome with drawing turned off, so only the game's own work counts, and the CPU slowed down 4 times to stand in for a phone (the same collapse showed there). Before and after:

| | Before | After |
| --- | --- | --- |
| Crowded chase at alert 4, in the rain, CPU 4 times slower | 70 to 110 ms a frame | 19 to 37 ms |
| The fastest car flat out in the rain, CPU 4 times slower | 36 to 48 ms, 1 in 20 frames over 134 to 306 ms | 32 ms, 1 in 20 over 79 ms |
| A physics step in such a chase (full speed) | about 4 ms | about 1.9 ms |
| Longest stop when a cop first gives chase, CPU 4 times slower | 979 ms | about 100 to 190 ms |

- **Physics catching up:** after a slow frame the physics ran every step it had missed, up to 30 in one frame, which made the next frame slower still. A frame now counts 1/15 s at most (`scene/frameClock.ts` `LONGEST`, four steps): slower than 15 FPS, the game slows down a little instead.
- **Rapier's continuous collision detection** was on for every car and took 85% of the engine's time (0.9 ms a step in a chase, 0.14 without). The cars' predictive contacts (`physics/engines/rapier.ts` `PREDICT`) already keep them out of walls: 1,000 crashes into the map's walls at 108 to 418 km/h went through as often with it as without (3 and 2, all at 418).
- **Wheel rays:** a tire's shape was felt with 9 rays at a standstill and up to 29 at top speed (116 a step for the player's car, 44 for a fast cop). On even ground it's now one ray a wheel and one line along each side of the car, 6 in all at any speed; anything on the ground brings the rest back (`physics/car.ts` `EVEN`).
- **Traffic** looked at every pair of cars with four trigonometric functions each: the far ones are now out first. 99, 103 and 146 µs a step at 36, 48 and 64 cars, driving exactly as before.
- **Uploads to the GPU:** instanced meshes sent their whole buffers for any change (every parked car on the map, for the few in view), 350 to 460 KB a frame. They send what's drawn (`scene/instances.ts`).
- **The first chase** built the cops' road graph, parking decks included, in the frame a cop saw the player. It's built under the loading screen now, with the reset key's road search and every shader the drive can need (`scene/WarmUp.tsx`; two were made mid-drive). Cop models are fetched one alert level ahead.
- **A cop car in three draws** (2026-12-30, `scene/copModel.ts`): each one was 12 to 20 (the body, four wheels, the lamps, every halo), so the chase round the player was a quarter of all a frame drew. Its body and wheels are one mesh now, its lamps another and its halos a third, and the model that isn't showing (near or far) isn't worked out at all. Against the old one in 42 renders (every model, near and far, sirens, brake and reversing lights) at most 25 of 256,000 pixels differ. The same manhunt driven headless on the PC, 100 s, three times each: 11.0 -> 9.5 ms of work a frame, the slowest twentieth from 17.2 -> 14.4 ms, 343 -> 279 draws.
- **An even frame rate, tried and dropped** (2026-12-30): a phone that can't hold 60 shows some frames longer than others, so it was held to an even share of its screen's rate (40 on 120 Hz). On a real phone in a manhunt that gave 34 a second where the seconds without it had 56, with the same cops and draws, and it kept the resolution at its lowest. What stayed: the resolution no longer drops when it's the processor that's slow (`scene/quality.ts` `BUSY`).
- **Fewer and cheaper cop cars in a long manhunt** (2026-12-30): on a phone the physics went from 4 to 6 ms a frame to 20 and more, with up to 27 cop cars about and only 10 of them chasing. With more than 14 about, the ones driving off go sooner once they're out of sight (`units.ts` `crowd`); and more than 70 m off a cop thinks every other step, on one ray a tire where nobody can see it (20 m off and off the screen) (`copBody.ts` `FAR`). Eight headless manhunts of 80 s at speed: the cops and the engine 5.3 -> 3.2 ms for two steps, the heaviest half second 19 -> 10 ms. With the player crashing all the time and the cops right on them it saves little. What's left at its worst is a dozen cars jammed together along a wall, pushing: about 3 ms a step for the engine alone, as many boxes as they have.
- **One hit car checked against the whole city** (2026-12-31): a traffic car that was hit had Rapier's continuous collision detection turned on, left over from the old physics, and kept it for as long as it was out of the flow. One such car about and the engine swept it against every wall and road of the map each step: two thirds of the engine's time in a chase, and nothing without one. The cars on the new model already meet walls ahead of time (`physics/engines/rapier.ts` `PREDICT`), so it's off; a test knocks one into a thin wall at up to 300 km/h.
- **No garbage in the car's step** (2026-12-31): a step of the car model made hundreds of small vectors, and a chase steps some twenty cars sixty times a second. They're written into a few shared ones now (`physics/vec.ts` `put...`), distances are worked out without `Math.hypot` (`map/hypot.ts`), and the two loops of traffic that look at every other car are functions of their own, because the browser often ran the long one they were in unoptimized. Nothing drives differently: whole manhunts, every body at every step, come out the same to the last digit. About 3.9 -> 2.1 MB of garbage a frame.
- **Both together**, on eight fixed drives through a manhunt (70 s each at most, headless, for two physics steps): 6.1 -> 4.2 ms, the slowest twentieth 9.9 -> 6.8, the slowest hundredth 13.6 -> 8.6; the engine alone 1.6 -> 0.6. Tried without gain: fewer solver rounds, Rapier's SIMD build, and a simple car (one ray, no tires) for the cops further off: they spend their time deciding, not driving, and the engine had more to do.

Not measured on a real phone yet. The dev server (`npm run dev`) is slower than what players get: measure with `npm run build` and `npm run preview`.

### C5 below street level (2026-12-26)

Headless, software renderer, 960x540, day, `?render=always`. Draw calls / triangles at the start spot, before and after, and standing down in the cut ([ADR 0037](decisions/0037-streets-below-street-level.md)):

| Tier | Start, before | Start, after | Down in the cut |
| --- | --- | --- | --- |
| Low | 112 / 295k | 125 / 319k | 136 / 331k |
| Medium | 116 / 361k | 129 / 374k | 161 / 455k |
| High | not measured | not measured | 176 / 524k |

At the start spot a frame takes 65 to 73 ms on Low (60 before) and 291 on Medium (277). Down in the cut, where road fills the screen, it takes about 1.6 times as long on Low and 2.3 times on Medium as on the flat C5 before. It pays for every textured pixel on the CPU, so a real GPU has to give the number that counts: not measured yet.

### Hills (2026-12-26)

Same setup, at the start spot ([ADR 0039](decisions/0039-hills-under-a-flat-world.md)). Low, flat against hills: 130 draw calls and 320k triangles against 193 and 419k, 64 ms a frame against about 80, the city built in 590 ms against 850 (this renderer is bound by triangles, a real GPU isn't). Medium: 214 draw calls and 538k triangles. Roads and ground sit in squares of 600 m instead of 1,200, so more of what's off screen is skipped. Not measured on a phone yet; C5's version before it held 60 FPS on a mid-range one with up to 747k triangles drawn.

### Light traffic

36, 48 or 64 cars by tier (ADR 0027; it was 24, 32 or 40 until 2026-12-25, and 10, 14 or 18 before that). The simulation costs about 99 µs per 60 Hz step at 36 cars, 103 at 48 and 146 at 64 (headless, `npm run bench`), with no garbage made per step (lane lists, obstacles and poses reuse their objects). Drawn with the parked cars' models: one instanced mesh per model, one for all the wheels, one for the lamp halos and turn signals, two for the contact and sun shadows, and one for box cars, so up to 11 more draw calls. Past 60, 90 or 120 m from the camera by tier a car is the parked cars' 32-triangle box car with no wheels, halos or sun shadow (bodies are 770 to 1,140 triangles, wheels 152 each, tires included), so most of the extra cars cost little: in a headless browser on Low at the start spot, 67 to 73 draw calls and 246k to 251k triangles with 24 cars, against 74 to 75 and 261k to 262k with the old 10. Going from 24, 32 and 40 to 36, 48 and 64 (headless, 960 x 540, down the avenue from the start spot, the last push against this one): Low 102 to 104 draw calls and 256k triangles either way, Medium 112 to 125 and 322k to 329k against 113 and 323k, High 116 and 347k against 128 and 356k, with the median frames within the spread between runs. Traffic doesn't cast into the shadow map (ADR 0026), so it adds nothing to the shadow pass. Cars within 70 m of the player are kinematic physics bodies (a car's three or four boxes each); one about to be hit, or hit, is a dynamic one until it's left alone or rejoins. Not yet measured on a phone at the new counts.

### Pausing, the full map and the menus

The physics and the canvas stop while any of them is open (drawing on demand). Three costs on the way back were fixed: the first frame after a pause stepped the physics through the whole pause (clamped to half a second: 30 steps of physics and traffic in one frame, and a visible jump), now skipped (`ResumeClock`); the resolution's frame-rate count could drop the resolution from the odd frame drawn while paused, and now ignores those and the first frames after resuming (45 now); and the run preview's map built its tiles again every time it opened, now kept like the full map's. Opening or closing one costs one React render of about 3 to 6 ms (the menu about 20 ms the first time), measured in a headless browser on the development container. The full map was the one still costing a stutter on a phone when opened or closed while moving. It now stays mounted while driving: hidden, it draws nothing and keeps its canvas and tiles, so opening it doesn't build anything; the minimap's loop rests while the physics is held; the clock reset runs before the first frame back (a layout effect, so no frame steps the pause); the resolution's count skips the first 45 frames back; and the city, the props and the physics world sit in a memoized subtree, so toggling the map or the pause menu re-renders only the HUD. The headless browser can't show the difference (its frames take 150 to 200 ms either way); still to be checked on the phones.

### Street and traffic lights

1,106 street lights and 194 traffic lights as dressing (a fourth reach tier, `dressingMid`: 220 m on Low, 320 on Medium, 450 on High, so the tall poles don't pop in at the street clutter's 90 to 120 m and are drawn on Low too). Three more instanced meshes: at most 3 more draw calls (measured +2 in the same three Medium views as above: 58 / 232k, 107 / 472k, 80 / 366k). The poles are 100 triangles (street light), 320 (mast arm with two heads) and 164 (short pole). Collisions grew by about 9k triangles (8 per pole box). Map data 3.31 MB, 779 KB gzipped; `props.glb` 24 KB gzipped.

### Cycling lights and road signs

The lit lenses are two instanced meshes ([ADR 0028](decisions/0028-traffic-lights-and-road-signs.md)): a 10-triangle disc over each of a head's three lenses and a halo quad over the lit one, for the heads within the poles' reach, so 2 more draw calls. The list of heads in reach is refilled when the camera moves 15 m; each frame only sets their colors and matrices (a few hundred at most). The signal clock is a few multiplications per intersection; the traffic asks it for a lamp only as a car nears a stop line, and the bench measures the same cost per step as before within its spread. The 552 road signs are 18 triangles each, one instanced mesh per face in reach (at most 9 more draw calls; stop and one-way signs are most of them, so usually 3 or 4), with a 512 px canvas texture shared by all. They are knockable like the street lights, in the same pool. Map data 3.35 MB, 806 KB gzipped (was 3.31 MB, 775 KB). Not yet measured on a phone.

### Desktop frame drops while driving (profiled)

Reported as frame drops on desktop during play. Profiled with Chrome's CPU profiler while driving on High for 25 s, with WebGL's draw calls stubbed out so the headless software renderer doesn't drown the JavaScript ([ADR 0029](decisions/0029-phone-layouts-steered-dodges-pose-churn.md)):

- The JavaScript per frame was the same before and after the traffic lights and signs (main thread busy 224 vs 229 ms per second), with no new garbage collection. The lamps and signs add 6 draw calls (81 to 87 at the start spot).
- The real cost: a parked car, sign or other prop that had been bumped kept rewriting its pose every frame even once at rest, bumping the poses' version, so the parked cars (every car within 450 m on High) and all 4,640 pieces of street furniture were re-laid into their instanced meshes every frame for as long as it stayed in the physics pool. In the profile the parked cars' refill went from 232 ms to 27 ms over the 25 s once a pose that hasn't moved (1 mm, 1e-4 in the quaternion) stopped counting as a change; the main thread from 241 to 211 ms per second. This grew with the signs: more things to knock over.
- The traffic sim had slipped into the main bundle (the signals imported two helpers from it); they now have their own module, and a test keeps the sim out (main bundle 418 KB back to 410 KB gzipped).
- The lamps are only drawn for signal heads in view and within 260 m, and the furniture refill check no longer builds a string every frame.
- `npm run dev` runs React's development checks and unminified code (here about 5% more main-thread time than the build): judge frame rate with `npm run build` and `npm run preview`.

### Knockable and breakaway props

The street furniture left the static collision meshes (125k to 99k triangles) for pooled bodies near the player ([ADR 0019](decisions/0019-knockable-and-breakaway-props.md)): at most 28 knockable bodies within 35 m (asleep until hit, put to sleep after 3 s lying still), fixed bodies for the sheds, kiosks and booth within 40 m, and at most 30 debris bodies (no shadows, removed after 12 s out of sight). The renderer redraws the dressing's instance lists only when a piece moves or the focus moves 20 m (a loop over the 4,040 pieces, a fraction of a millisecond). Main bundle 387 KB gzipped (was 384), Drive chunk 861 KB.

### Building forms

Hip roofs, podium towers and shopfronts ([ADR 0020](decisions/0020-building-forms.md)) are built into the same merged building cells: no new draw calls. Same Medium views as above: 58 / 236k, 107 / 499k, 80 / 385k (4k to 27k more triangles, mostly the hip roofs at 6 each). The shopfronts are a branch in the building shader for the ground floor only. The city build took about 40 to 90 ms longer in the headless browser (each building's form is worked out once and cached; the roof props reuse it). Main bundle 389 KB gzipped (was 387).

### Drive start per tier (2026-11-17)

Headless Chrome, 1280 x 720, the build as deployed, `?debug` read once a second for 16 s from the start of a drive at the start spot (traffic, parked cars and props in view; the software renderer runs at 1 to 2 FPS, so only the counts mean anything). City build in the browser: 470 to 530 ms in that 2-core machine.

| Tier | Draw calls | Triangles |
| --- | --- | --- |
| Low | 73 to 77 | 248k to 250k |
| Medium | 78 to 122 | 300k to 506k |
| High | 84 to 124 | 328k to 537k |

Against the budgets: Low is over its 60 draw calls and 150k triangles (traffic, signals and signs since the budgets were set), while the low-mid range phone held 60+ FPS on Low (measured before traffic; the first traffic counts made no visible difference there, the current ones are still to measure). Tile streaming and distance detail (below) are the planned fixes. Medium and High are within theirs. `npm run bench` in the same machine: traffic 94 / 114 / 154 µs per step for 24 / 32 / 40 cars, the golden replays' physics at 36k to 60k steps a second (60 needed).

### Time of day (2026-12-20)

Headless Chrome, 960 x 540, the build as deployed, from the start spot: the median frame, with the versions taking turns a few seconds at a time so a slow spell of the machine hits them alike. The software renderer makes per-pixel work look much bigger than on a GPU, so read the times as ratios; the phones and the laptop are still to be measured.

| | Before | Day | Night |
| --- | --- | --- | --- |
| Low, ms per frame | 38 | 44 | 45 |
| Medium, ms per frame | 175 | 217 | 233 |
| Medium, draw calls | 110 | 111 | 116 |

The extra time is spread over every pixel (haze from the sky's own colors, grade, asphalt grain, window mirroring); switching any one of them off saves 2 to 10%. Skipped where it wouldn't show: the sky's color for things too near to have haze, the road's sheen away from the sun, the mirroring on bare wall. The sky is drawn last of the solid things, so its clouds cost nothing behind buildings. At night the shadow map isn't rendered, and the street lights, beams and glows are a few instanced draws.

Headlight beams were the expensive light: drawn on a whole square they took Low at night to 76 ms, most of it on pixels beside the car with no light in them. On a fan the shape of the light they cost next to nothing.

### Rain

The same way, parked at night on 26th Street, dry and in the hardest rain:

| | Dry | Downpour | Of that, the wet road alone |
| --- | --- | --- | --- |
| Low, ms per frame | 111 | 168 | 156 |
| Medium, ms per frame | 342 | 553 | 441 |

Again ratios, not real times: on a phone at High the first version, which cost more than this one, ran at 55 to 60 FPS. The road is where it goes: a mask for the puddles, ripples, and looking up the street in the last frame, on every pixel of ground. Low skips that look-up and draws one set of ripples, not two, and about half the drops. Copying the frame costs a software renderer far more than a GPU. Dry, none of it runs: the rain isn't drawn, no frame is copied, and the road's part is behind one test.

### Desktop with a GPU

Run `npm run dev`, open the page with `?debug` at the end of the address, and read the overlay (FPS, draw calls, triangles, build time): top middle on the menu and while driving, bottom left in the map view (`?view=map`). On laptops with two GPUs, check that the browser runs on the dedicated one (`chrome://gpu`, or Windows Settings > Display > Graphics > browser > High performance).

| Date | Machine | Tier | FPS | Notes |
| --- | --- | --- | --- | --- |
| 2026-11-14 | Development laptop (dedicated mid-range GPU) | High | 23 | Before the performance pass (log depth, pixel ratio up to 2, 4096 shadows every frame, N8AO + 4x MSAA) |
| 2026-11-14 | same | High | 77 to 105 | After the performance pass |
| 2026-11-14 | same | Medium | 101 to 144 | After the first pass (144 Hz screen cap) |
| 2026-11-14 | same | Low | 139 to 144 | After the first pass (144 Hz screen cap) |
| 2026-11-14 | same | High | 144 while moving, idle when still | After the second pass (capped by the 144 Hz screen) |

### Phones

Measured on two Android phones while driving, with the `?debug` overlay (before light traffic was added). Draw calls, triangles and build time are from the High screenshots.

| Date | Phone | Low | Medium | High | Draw calls / triangles (High) | City build (High) |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-11-16 | A low-mid range Android phone | 60+ FPS | 60+ FPS, dips to the low 50s | 30 to 50 FPS | 126 / 533k | 695 ms |
| 2026-11-16 | A newer mid-range Android phone | Smooth | Smooth | 62 FPS | 91 / 370k | 428 ms |

**Against the budgets:** the low-mid range phone holds Low and Medium well above the 30 FPS Low target. High is a desktop tier and drops to 30 to 50 there; touch screens start on Low. Slower phones than these would likely land under 60 on Medium, which is what Low is for.

## How to measure on an Android phone

1. On the phone, enable Developer options: tap **Build number** seven times (under **Settings > About phone**, the exact path depends on the phone). Then turn on **USB debugging** in **Developer options**.
2. Connect the phone to the PC by USB and allow debugging when the phone asks.
3. On the PC, run `npm run dev` (or `npm run build` then `npm run preview` to measure the production build, which is what players get).
4. On the PC, open `chrome://inspect` in Chrome, click **Port forwarding**, and forward the dev server port (for example `5173` to `localhost:5173`). Then open `localhost:5173/?debug` in Chrome on the phone.
   - Alternative without USB forwarding: `npm run dev -- --host`, then open the `Network:` address it prints on the phone (same Wi-Fi).
5. Back in `chrome://inspect`, the phone's tab appears; click **inspect**.
6. In the DevTools window:
   - **Performance** tab: record 10 s of driving. Look at FPS, long tasks (red corners) and the main-thread flame chart.
   - **Memory** tab: take a heap snapshot after load for JS heap size.
   - The game's own overlay (`?debug`) shows FPS, draw calls, triangles and build time.

## Known costs and planned fixes

| Cost | Fix | Milestone |
| --- | --- | --- |
| Whole map in memory and on the GPU | Tile streaming, dispose far tiles | Tiles, streaming, tiers |
| 300 ms main-thread build | Build tiles in a Web Worker, spread work across frames | Tiles, streaming, tiers |
| 723 KB (gzipped) JSON parsed at once | Binary tiles (typed arrays, quantized), loaded on demand | Tiles, streaming, tiers |
| About 265k to 296k triangles drawn on Low | Distance-based detail: far scenery as boxes or hidden, simplified outlines (Ramer-Douglas-Peucker) | Tiles, streaming, tiers |
| Logarithmic depth buffer (costly on mobile GPUs) | Off on Low/Medium, tighter near/far planes instead | Tiles, streaming, tiers |
| drei pulled in for one component | Import `MapControls` directly from three.js examples | Any time |
| Garbage collection pauses while driving | The car's step is done (2026-12-31); the cops' decisions and the traffic still make about 2 MB a frame in a manhunt | Any time |
| Shadow pass re-draws all playable buildings (one merged mesh, no culling) | Per-tile meshes so only tiles near the shadowed square cast | Tiles, streaming, tiers |
| Road shader cost on phones (`fwidth`, a few branches per road pixel) | Simpler marking path on Low (no antialiasing, no dashes in the distance) | Tiles, streaming, tiers |
| The look's haze, grade and asphalt grain run on every pixel (ADR 0035) | Drop the grain and the window mirroring on Low | Tiles, streaming, tiers |
| Rooftop details (38k triangles) | Hide on Low, or only near the camera | Tiles, streaming, tiers |
| Trees (35k triangles on Low, 63k and up to 4 instanced meshes per cell on Medium and High) | Billboards for far trees rendered from the tree models, smaller cells | Tiles, streaming, tiers |
| Filler city past the map (33k to 82k triangles) | Merge far blocks into a few big ones, or a skyline card per direction | Tiles, streaming, tiers |
| Window shader on every wall pixel | Plain walls or the average color on Low | Tiles, streaming, tiers |

## Techniques still to use

What keeps a three.js driving scene smooth on low-mid range phones, beyond what's done above: full detail only near the road, lower detail far away; heavy work spread across frames; geometry recycled instead of reallocated; per-frame memory pre-allocated to avoid garbage collection pauses; simple custom physics; adjustable view distance; FPS telemetry to suggest settings.
