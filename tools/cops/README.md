# Cop car models (Kamote Mode)

The police cars in `public/models/cops/` are not modelled by hand: these scripts
generate them. To change a car, edit its numbers in `build.py` (the pickup's in `pickup.py`) and rebuild.

| Car | File | Role |
| --- | --- | --- |
| Patrol Sedan | `patrol-sedan.glb` | Chases at alert 1 and 2 |
| Highway Sedan | `highway-sedan.glb` | Chases at alert 3 and 4 |
| Light SUV | `light-suv.glb` | Rams at alert 3 |
| Heavy SUV | `heavy-suv.glb` | Rams at alert 4, chases at 5 |
| EV Hatchback | `patrol-hatch.glb` | Chases at alert 2 |
| Ram Pickup | `ram-pickup.glb` | Chases at alert 5 |
| Armored Truck | `armored-truck.glb` | Rams at alert 5 |

The Highway Sedan is the Patrol Sedan's body with its own kit (`highway_kit`: grille, push
bumper, wheels), and the Heavy SUV the Light SUV's (`heavy_kit`: ram bumper, bigger wheels);
both have blue strobes in the rear window (`window_strobes`).
Their light bars are blue on both halves, and the game smokes the lenses (`LAMPS.smoked` in
`src/scene/carModel.ts`), so they look black until they flash; the Patrol Sedan's and the Light SUV's are red and blue.

The Ram Pickup is its own design (`pickup.py`): all black with white SWAT and POLICE and all blue lights, level from
nose to tail, an upright windshield, an open bed with a roll bar and the spare wheel. Keep bolts,
studs and other small bright dots off it: from a distance they only make it look spotty.

The EV Hatchback (`hatch.py`) is a small electric hatchback in the white two-stripe livery: a closed
nose with a low intake, slim lamps with the red and blue strobes in a black strip between them, a
raised hatch, one light line across the tailgate and aero wheels (`aero` in `wheels.py`).

The Armored Truck (`truck.py`) isn't lofted like the others: its body is flat sloped armor plates built
piece by piece (`bulk` from `pickup.py`) and handed to `assemble` through `spec['open']`. Duals at the
back (the inner tire 0.37 m inside the outer one, the rear wheel nodes 6 cm further out than the
front's), angular fenders, steel skirts and running boards, slit windows behind grates, a sloped hood
with vents and grab handles, hinges and dark rivet rows (kept dark and low so they don't look spotty),
a fitted steel bumper, caged headlamps, a box rear with two doors and a step, and a roof cage with
blue strobes all round. Black with white SWAT and POLICE.

Each car also has a `-far.glb`: the same car with about a quarter of the triangles (no door
lines, handles or raised edges, simpler wheels), for cops far from the camera.

All shapes are original. The real cars named in the Kamote Mode plan were only references
for proportions; there are no logos, badges or real insignia, and the seal, the
"POLICE" text and the `CTP-` unit numbers (on the number plates too) are made up.

## Rebuilding

After the car is put together it's shaped as one piece (`sculpt` in each car, `geom.make_sculpt`):
the cabin's height, hollow doors under a sharp shoulder, sills tucked under, fenders swelling
over the wheels, corners and nose pulled round, a raised hood. The livery and lamps are then
laid back on the shaped body (`geom.snap`), cut finer only where it bends under them. The
bodies are drawn as they sit on their springs (`sag`, like the player's cars in `tools/cars`).

Needs Python 3 with numpy, scipy and Pillow (`python3 -m pip install numpy scipy pillow`).

```sh
python3 tools/cops/build.py public/models/cops              # all of them, full and far
python3 tools/cops/build.py public/models/cops light-suv    # just one car
```

The cars are designed at the sizes in `build.py` and written at `SCALE` (0.95) of them, so
they sit with the traffic and the player's cars. The game's specs for these cars
(`src/car/cops.ts`) use their wheel spots, tire sizes and body size, at the designed sizes
times the same `COP_SCALE`. If a rebuild moves any of them, update the specs: `tests/copModels.test.ts`
fails until they match.

Every build checks the livery: it fails loudly if a decal misses the body, and prints
`OVERLAP` (two livery pieces stacked) or `TOO CLOSE` (a seal or text under 2 cm from
anything else). A clean build prints only the size line per car. `npm test` then checks
the files (`tests/copModels.test.ts`).

Previews: `python3 tools/cops/sheet.py public/models/cops` writes a sheet per car and a
lineup as PNGs next to the models (a small software renderer, `render.py`; needs the
DejaVu fonts). Delete the PNGs before committing.

## The files

- `build.py`: one function per car (body shape as key points along its length, livery,
  lamps, kit), the shared parts (light bar, mirrors, handles, exhausts) and the
  overlap check.
- `pickup.py`: the Ram Pickup, on `build.py`'s shared parts, and `bulk` (a solid through matching outlines).
- `hatch.py`: the EV Hatchback.
- `truck.py`: the Armored Truck (plated body, duals).
- `geom.py`: the body generator (cross-sections lofted along the car, rounded, bent so the
  nose, tail and glass curve in plan view), decals projected onto the body, stripes, text.
- `wheels.py`: the six wheel designs (lathed tires, spokes, brake discs).
- `glbio.py`: reads and writes the game's car format (below), with smooth normals.
- `render.py`, `sheet.py`: previews.

## Format

Same as `public/models/sedan.glb` (see `tools/car-to-glb.ts`): one material, colors baked
per vertex, a `_SHINE` value per vertex (0 matte, 1 paint, 2 glass, 3 metal), indexed
triangles with smooth normals and crisp creases. Nodes:

- `car` > `body` > `headlights`, `taillights`, `sirenRed`, `sirenBlue` (the bar's two halves,
  flashing in turn: on an all blue bar `sirenRed` glows blue too), `runninglights`
  (light blades and bumper lamps that don't flash, on the cars that have them), and `wheelFL`, `wheelFR`, `wheelRL`, `wheelRR`
  under `car`.
- +Y up, +Z forward, +X the car's left, meters.
