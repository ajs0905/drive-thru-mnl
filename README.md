# Drive Thru MNL: No Traffic Edition?

[![Play live](https://img.shields.io/badge/play-live-ec7a2c.svg)](https://drive-thru-mnl.vercel.app/)
[![Release](https://img.shields.io/github/v/release/ajs0905/drive-thru-mnl.svg)](https://github.com/ajs0905/drive-thru-mnl/releases)
[![CI](https://github.com/ajs0905/drive-thru-mnl/actions/workflows/ci.yml/badge.svg)](https://github.com/ajs0905/drive-thru-mnl/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Map data: ODbL](https://img.shields.io/badge/map%20data-ODbL-green.svg)](https://www.openstreetmap.org/copyright)

Real Metro Manila map data, streamed into the browser as a drivable low-poly 3D city. A build-time Node pipeline turns raw OpenStreetMap exports into one compact static map file; the browser builds the low-poly geometry, collision meshes and physics from it at load time. **Bonifacio Global City (BGC), Taguig** is the first district. The plan is to connect the districts around it and the highways between them, which is where browser geometry, streaming and physics budgets really get tested.

**[Play live](https://drive-thru-mnl.vercel.app/)** · [Architecture](docs/ARCHITECTURE.md) · [Map pipeline & data](docs/DATA.md) · [Controls & modes](docs/PLAYING.md) · [All docs](docs/README.md)

![Overtaking traffic on University Parkway, BGC, in a low-poly city generated from OpenStreetMap data](docs/images/hero.jpg)

## The game

Free-roam low-poly arcade driving across Metro Manila's real streets, starting in BGC, Taguig. Runs straight in the browser on desktop and mobile with nothing to install.

- **Explore the city:** Drive around a 3D city generated from OpenStreetMap data.

- **Cargo runs:** Pick up deliveries between areas around the city using GPS routing, keep the cargo intact, and earn peso payouts (with tax included, of course).

- **Police pursuit (Kamote Mode):** Make sure to drive safely and follow the traffic rules! After all, all of your actions have consequences. Break the rules in front of a cop and they'll chase you down, and the longer the chase goes, the harder they'll try to stop you: more cops, then roadblocks and SUVs coming at you. Evade them first, then find a hiding spot around the city (make sure to check your map!), or just... don't evade and pay your fines. Although, it will be costly...

- **Traffic & mobile support:** Share the road with roaming traffic, or play on your phone with touch controls and automatic landscape mode.

| | |
| :---: | :---: |
| ![A Hot Hatch pulling into a glowing green drop-off bay on 34th Street, BGC](docs/images/cargo.jpg) | ![A Compact Coupe side rammed by a cop car on 34th Street, BGC, with more cop cars spread out behind, light bars on](docs/images/pursuit.jpg) |
| Cargo runs | Police pursuit |

W A S D or the arrow keys to drive, Space for the handbrake, R to reset, M for the map, Esc for the tablet (it pauses the game); Touch controls for mobile are supported as well. All controls, the modes and the testing options: [Controls & modes](docs/PLAYING.md).

## Algorithms

What each algorithm is used for. Where they run and their numbers: [Algorithms](docs/ALGORITHMS.md).

**Map geometry and meshes** (build-time pipeline and `src/geometry/`)

| Algorithm | Used for |
| :--- | :--- |
| Equirectangular projection, checked against Haversine | Turning latitude and longitude into local meters |
| Sutherland-Hodgman polygon clipping | Cutting buildings and land to the map, and building walls back off the roads |
| Earcut triangulation | Filling roofs, land use, road surfaces and junctions |
| Extrusion and rotating calipers (minimum-area rectangles) | Low-poly buildings with hip roofs and towers stepped back from their podiums |
| Polyline offsetting and convex hulls | Road ribbons, crack-free flyover decks and 1,384 junction polygons |
| Catmull-Rom splines | Rounding the curves of flyovers and ramps |
| Contour tracing, Ramer-Douglas-Peucker and a BFS distance transform | Walling off empty lots at the back of the sidewalk |
| Separating Axis Theorem (SAT) | Keeping parked cars, roadblocks, street furniture and reset spots clear of obstacles |

**Spatial indexing and routing**

| Algorithm | Used for |
| :--- | :--- |
| 2D spatial hash grids | Fast "what's near here" lookups for placement, physics pools and culling |
| Union-find | Merging the junctions of divided roads, and clustering junctions for traffic lights and traffic |
| Greedy graph coloring | A draw order for overlapping roads at interchanges, so nothing flickers |
| Tarjan's strongly connected components | Finding the drivable road network (1,770 nodes, 3,157 directed edges) |
| A\* with ALT landmarks | Cargo run routes and the GPS line: 179 states searched per route, against Dijkstra's 1,447 |

**Traffic** (`src/traffic/`)

| Algorithm | Used for |
| :--- | :--- |
| Intelligent Driver Model | Following the car ahead and stopping at red lights |
| Junction reservations and fixed-time signal phases | Crossing junctions without passing through each other, on green |
| Kinematic bicycle model on Bézier curves | Steering along lanes and through junctions like a real car |
| MOBIL-style lane changes as quintic S-curves | Changing lanes, signal on, when there's a gap |
| Collision prediction | Dodging the player, to the side with room |

**Police pursuit** (`src/kamote/`)

| Algorithm | Used for |
| :--- | :--- |
| Ray casts and 2D line-of-sight tests against building outlines | Whether a cop sees you, and bringing backup in where you can't see it arrive |
| A state machine with heat points | Alert levels 1 to 5, and the BUSTED, EVADE and COOLDOWN bars |
| A\* with ALT landmarks and pure pursuit steering | Cops chasing you on their own road graph (one-ways both ways, up the parking deck ramps), or to where you were last seen |
| Greedy slot assignment | Spreading the cops round you: behind, at your doors and ahead |
| Predicted intercepts | Cutting you off where you'll be, often down a parallel street |
| Ray feelers | Cops keeping off walls and buildings |
| Trying lane changes ahead of time | Cops going round traffic, parked cars and wrecks |
| Sampling across the road for gaps | Roadblocks that close the whole road, and cops getting through only where their car fits |

**Physics** (`src/car/`, Rapier at a fixed 60 Hz)

| Algorithm | Used for |
| :--- | :--- |
| Ray-cast vehicle with slip-angle drift control | The car's arcade handling: drifts, anti-spin, automatic gears |
| Slope forces from a smooth height grid | Hills under a flat world: cars pick up speed downhill and get light over a crest |
| Least squares by conjugate gradients | Streets cut level into the hills, from curb to curb |
| Static triangle meshes from the map | Solid buildings, walls, drivable flyover decks and the sunken part of C5 (124,894 triangles) |
| Bodies that turn real just before a hit | Traffic that's cheap on its lane and crashes like a car |
| Filtered ray casting | Keeping the chase camera out of walls |

**Rendering** (`src/scene/`)

| Algorithm | Used for |
| :--- | :--- |
| Merged grid cells and GPU instancing | Drawing the city, props and cars in few draw calls |
| Frustum and distance culling | Drawing only the props, parked cars, traffic and lamps in view and in range |
| GLSL shaders from per-vertex data | Lane markings, zebras, windows and car reflections without textures |
| Render on demand and adaptive resolution | Keeping the frame rate up on phones, and nothing drawn when nothing changes |

**QA and testing**

| Algorithm | Used for |
| :--- | :--- |
| Rasterization and flood fill | Finding unpaved holes in the road network, then paving them |
| 33 deterministic map QA checks | Catching map problems in CI (counts can only go down) |
| Deterministic replays with a pure-pursuit autopilot | Golden cargo runs replayed in the real physics in CI |

## Results & Benchmarks

**Build and payload**

| Metric | Value | Notes |
| :--- | :--- | :--- |
| Main chunk | 469 KB gzipped | three.js, React, the menus, the city builder and the game session; budget 470 kB, checked in CI |
| Drive chunks | 897 KB gzipped | The drive (67 KB) and the Rapier physics engine (830 KB), loaded only when you start driving |
| Map file (`bgc.json`) | 4.04 MB, 968 KB gzipped | Rebuilt byte for byte in CI |
| First visit | About 3.5 MB compressed | Scripts, map, models, the cars' pictures and the menu picture; return visits re-download only what changed |
| Pipeline | 19 steps, under 20 s | Node + TypeScript, run by the developer, never by players |

**World data**

| Metric | Value | Notes |
| :--- | :--- | :--- |
| Input | 25,930 OpenStreetMap features | A 19 MB GeoJSON export, plus 1,634 more for walls, trees and street fixtures |
| Buildings | 12,638 | 6,507 drivable around, 6,131 scenery; heights filled in by rule for 97% |
| Roads | 3,605 ways, 15,607 shape points | 1,411 junction polygons, 508 zebras, 70 raised flyover and footbridge pieces on 268 pillars, 78 ways with a level of their own by C5 |
| Road graph | 1,706 nodes, 3,062 directed edges | Built in the browser in about 0.1 s |
| Placed by rule | 1,106 parked cars, 1,339 street lights, 554 road signs | Plus 161 far-side traffic lights at 49 intersections, 938 trees, 2,713 pieces of street and lot furniture |
| Collision meshes | 124,894 triangles | 69k walls, 37k drivable decks and posts and 19k of lower ground, built when driving starts |

**Runtime frame budget and scale**

| Metric | Value | Notes |
| :--- | :--- | :--- |
| Frame rate targets | Low 30, Medium 45 to 60, High 60 FPS | Budgets per tier in [Performance](docs/PERFORMANCE.md) |
| Desktop | 144 FPS on High (the screen's limit) | Development laptop; 23 FPS before two measured performance passes |
| Phones | 60+ FPS on Low and Medium | A low-mid range Android phone (30 to 50 on High); a newer mid-range one holds 62 on High |
| Draw calls / triangles | Low 73 to 77 / 250k, Medium 78 to 122 / 300k to 506k, High 84 to 124 / 328k to 537k | Driving from the start spot with traffic, 1280 x 720 |
| City build in the browser | About 0.4 to 0.7 s | 428 to 695 ms on the two phones |
| Physics | Fixed 60 Hz | 3k to 4k steps a second headless with the map's collision, on one CPU core |
| Traffic | 36 / 48 / 64 cars by tier | About 0.1 to 0.15 ms per simulation step, no overlaps in five simulated minutes |
| Physics pools | Parked cars within 70 m, 28 knockable props within 35 m, 30 debris pieces | Only what's near the player is a body |

**Tests and QA**

| Metric | Value | Notes |
| :--- | :--- | :--- |
| Automated tests | 1475 unit and physics tests | Including an autopilot that drives up a real flyover ramp in Rapier |
| Map QA | 33 checks | A CI gate: counts can only go down |
| Golden replays | 3 cargo runs | Played back in the real physics in CI, must end within 5 cm |

Measured with `npm run size`, `npm run bench`, the pipeline's output and the `?debug` overlay; details and dates in [Performance](docs/PERFORMANCE.md).

| | | |
| :---: | :---: | :---: |
| ![The Lawton Avenue viaduct, raised by the pipeline from OSM bridge tags, over hip-roofed houses and an empty lot closed off with hoarding](docs/images/flyover.jpg) | ![A junction with far-side traffic lights, zebra crossings, lane markings, street lights and parked cars, all generated from OSM data](docs/images/streets.jpg) | ![Hip-roofed houses, rooftop water tanks and palm-lined streets, with shopfronts along the ground floors and the BGC towers behind](docs/images/buildings.jpg) |
| Flyovers raised from OSM bridge tags | Junctions, lights and parking by rule | Low-poly building forms |

## Architecture

```mermaid
flowchart LR
  subgraph BUILD["1. Build time: pipeline/"]
    direction TB
    OSM[("OpenStreetMap<br/>exports")] --> STEPS["19 steps: heights,<br/>flyovers, junctions,<br/>parking, lights, signs"]
    STEPS --> QA["Map QA: 33 checks"]
    QA --> MAP[("bgc.json, 968 KB<br/>committed to Git")]
  end
  subgraph HOST["2. Hosting: GitHub to Vercel"]
    direction TB
    GH["GitHub main"] --> CI["CI: tests, data,<br/>QA, sizes"]
    CI --> VB["Vercel build"]
    VB --> DIST["dist/ on a CDN<br/>no backend"]
  end
  subgraph WEB["3. Browser: src/"]
    direction TB
    LOAD["map/loadMap.ts"] --> GEO["geometry/ + scene/<br/>low-poly city"]
    GEO --> SIM["routing/ + traffic/<br/>+ game/"]
    SIM --> PHYS["car/: Rapier,<br/>on demand"]
    PHYS --> GL["React Three Fiber,<br/>WebGL + ui/"]
  end
  BUILD -->|"git push"| HOST
  HOST -->|"static files"| WEB
```

- **Build time:** the expensive, careful work (projection, cleanup, heights, flyovers, placement by rule) happens once on the developer's machine. The output is deterministic: CI rebuilds the map and fails if a single byte differs, and map QA counts can only go down.
- **Hosting:** only static files. Hashed scripts are cached for good, the map and models are re-checked on each visit, every response carries strict security headers, and visits are counted without cookies through the site's own address.
- **Browser:** the city is built from the map file in about half a second, merged into grid cells and drawn on demand. Physics loads only when you start driving, and only what's near the player becomes a physics body.

More: [Architecture](docs/ARCHITECTURE.md) (module boundaries, data contract, rendering, testing) and [Decisions](docs/decisions/) (34 records).

## Known issues

- **Road markings:** lane markings at complex junctions and slip lanes don't line up cleanly yet; zebras are always square to the road, and there are no stop lines or lane arrows.
- **Flyover ramps:** some slopes change abruptly at speed, 3 ramps overlap a road running alongside them (map QA `ramp-in-lanes`), and underpasses are drawn at ground level, all but C5 by SM Aura.
- **Roaming traffic:** steering, lane changes and dodging still look unnatural at times, around tight corners and roundabouts most of all; a car spun far off its lane leaves instead of rejoining, and far box cars pop into full models as they come near.
- **Map data:** about 40 driveways and access roads run into malls, towers and car parks as mapped, 27 small unpaved gaps between roads are left as islands, and building heights are estimates for 97% of buildings.
- **Phones:** the Low tier draws more than its budget since traffic, signals and signs arrived, and High is a desktop tier (30 to 50 FPS on a low-mid range phone).
- **One district:** the whole city sits on the GPU at once, and the drivable area ends at roadblocks around BGC; tile streaming is what lets the map grow.
- **Night lights are flat:** street lights and headlights light the road, not the cars and walls in them.
- **Not there yet:** sound; windows assume 3.2 m floors on every building.

## Planned

- **Next district:** Makati CBD and Ayala, joined to BGC by the roads between them (Kalayaan Avenue, EDSA), with tile streaming so phones only load what's near
- **More modes:** TBD
- **Environment:** more building variety, cleaner road markings (stop lines, arrows, diagonal zebras), smoother flyover ramps, fixes for the remaining road errors, and landmarks at street level
- **More natural traffic:** smoother multi-lane flow, yielding at junctions, and better reactions to other cars and to you
- **More roaming traffic:** more cars, and traffic on the roads that don't have any yet
- **Car modifications and upgrades:** body kits, tuning parts, handling setups and looks, bought with the pesos you earn
- **Music and sound:** engine and exhaust, tire screech, crashes, UI sounds and etc.
- **More optimization:** tile streaming, building the city in a Web Worker, binary map data, far-detail reduction, and Rapier's separate WebAssembly build (about 220 KB smaller)

## Contributing

Issues and pull requests are welcome. [Open an issue](https://github.com/ajs0905/drive-thru-mnl/issues/new/choose) with the bug report or feature request form: bugs with a screenshot and the `?cam=` part of the address, road errors you spot on the map, ideas for the planned list.

**Run it locally** (Node 26, the version in `.nvmrc`; 22.15 or newer also works):

```bash
npm install
npm run dev     # the game at http://localhost:5173
npm test        # unit and physics tests
npm run check   # everything CI runs, before you open a pull request
```

The BGC map data is already in the repo, so that's all you need to play and work on the game.

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the game locally (`?q=low` / `medium` / `high`, `?debug`, `?view=map`: see [testing options](docs/PLAYING.md#options-for-testing)) |
| `npm test` | Unit and physics tests |
| `npm run pipeline` | Rebuild `public/data/bgc.json` from the raw export (same as `npx tsx pipeline/build.ts`) |
| `npm run qa` | Scan the map for known problems, with camera links |
| `npm run bench` | Routing, physics and traffic benchmarks |
| `npm run bench:chase` | Whole police chases without a screen: how close the cops stay, crashes, hits, cost (add `old` after its five settings for the old physics) |
| `npm run replay` | Record the golden replays again (only when a physics or map change is meant to change them) |
| `npm run size` | Production build, with each chunk's gzipped size checked against its budget |
| `npm run check` | Everything CI runs: typecheck, lint, tests, data in sync, QA gate, build size |

**Changing the map:** edit the steps in `pipeline/`, run `npm run pipeline`, and commit `public/data/bgc.json` with your change (CI fails until the committed file matches what the pipeline builds). If a fix lowers a map QA count, lower it in `data/qa-baseline.json` too; a count that rises fails CI. Each step and its numbers are in [Map pipeline & data](docs/DATA.md).

**Releases:** each one has an entry in [CHANGELOG.md](CHANGELOG.md), the version in `package.json` (shown on the main menu) and a `vX.Y.Z` tag with notes on the [Releases](https://github.com/ajs0905/drive-thru-mnl/releases) page. Below 1.0, a new mode or big feature raises the middle number and fixes raise the last one.

**Pull requests:** keep them focused, with tests for new behavior and `npm run check` passing. Module boundaries (for example, no three.js or React in `src/car` and `src/traffic`) are enforced by `tests/architecture.test.ts`; see [Architecture](docs/ARCHITECTURE.md#3-repository-layout-and-module-boundaries). For a big change, open an issue first so it can be talked through.

## Stack

Three.js via React Three Fiber, TypeScript and Vite; Rapier physics via `@react-three/rapier`, loaded on demand; a Node + TypeScript data pipeline; Vitest, oxlint and GitHub Actions; hosted on Vercel.

## License and credits

- Code: **MIT License**, see [LICENSE](LICENSE)
- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the Open Database License (ODbL); the processed map in `public/data/` is a derived database under the same license
- Ground heights produced using Copernicus WorldDEM-90 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved (read through [Open-Meteo](https://open-meteo.com), CC BY 4.0). The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-90
- Polygon triangulation: [earcut](https://github.com/mapbox/earcut)
- Cars: the eight you drive are original models made for this game; the six traffic and parked models are from the [Free Low Poly Vehicles Pack](https://rgsdev.itch.io/free-low-poly-vehicles-pack) by Rgsdev (CC0), converted with `tools/parked-cars-to-glb.ts`
- Traffic cone and concrete barrier: [City Kit Roads](https://kenney.nl/assets/city-kit-roads) by Kenney (CC0), baked with `tools/kenney-to-ts.ts`
- Dumpster, work light, traffic light heads, planter and kiosk awning: [City Kit Roads](https://kenney.nl/assets/city-kit-roads), [City Kit Suburban](https://kenney.nl/assets/city-kit-suburban) and [City Kit Commercial](https://kenney.nl/assets/city-kit-commercial) by Kenney (CC0), merged with the props built in code into `public/models/props.glb` by `tools/props-to-glb.ts`
- Font: [Overpass](https://github.com/RedHatOfficial/Overpass) by The Overpass Project Authors (SIL Open Font License 1.1), bundled through [Fontsource](https://fontsource.org/fonts/overpass)
- Menu font: [Montserrat](https://github.com/JulietaUla/Montserrat) Black Italic by The Montserrat Project Authors (SIL Open Font License 1.1), bundled through [Fontsource](https://fontsource.org/fonts/montserrat)
- Ticket numbers: [Overpass Mono](https://fontsource.org/fonts/overpass-mono) by The Overpass Project Authors (SIL Open Font License 1.1), bundled through Fontsource. The stamps' lettering is drawn with [Anton](https://fontsource.org/fonts/anton) (SIL Open Font License 1.1) and [Special Elite](https://fontsource.org/fonts/special-elite) (Apache License 2.0)
