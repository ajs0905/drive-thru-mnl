# Cop car models (Kamote Mode)

The five police cars in `public/models/cops/` are not modelled by hand: these scripts
generate them. To change a car, edit its numbers in `build.py` and rebuild.

| Car | File | Role |
| --- | --- | --- |
| Patrol sedan | `patrol-sedan.glb` | Alert 1 |
| Tuner | `tuner.glb` | Alert 2 |
| Light SUV | `light-suv.glb` | Alert 3 ambusher |
| SUV | `suv.glb` | Heavy |
| Interceptor | `interceptor.glb` | Fast |

Each car also has a `-far.glb`: the same car with about a quarter of the triangles (no door
lines, handles or raised edges, simpler wheels), for cops far from the camera.

All shapes are original. The real cars named in the Kamote Mode plan were only references
for proportions; there are no logos, badges or real insignia, and the seal, the
"POLICE" text and the `RP-` unit numbers (on the number plates too) are made up.

## Rebuilding

After the car is put together it's shaped as one piece (`sculpt` in each car, `geom.make_sculpt`):
the cabin's height, hollow doors under a sharp shoulder, sills tucked under, fenders swelling
over the wheels, corners and nose pulled round, a raised hood. The livery and lamps are then
laid back on the shaped body (`geom.snap`), cut finer only where it bends under them. The
bodies are drawn as they sit on their springs (`sag`, like the player's cars in `tools/cars`).

Needs Python 3 with numpy, scipy and Pillow (`python3 -m pip install numpy scipy pillow`).

```sh
python3 tools/cops/build.py public/models/cops              # all five, full and far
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
  lamps, kit), the shared parts (light bar, mirrors, handles, wings, exhausts) and the
  overlap check.
- `geom.py`: the body generator (cross-sections lofted along the car, rounded, bent so the
  nose, tail and glass curve in plan view), decals projected onto the body, stripes, text.
- `wheels.py`: the five wheel designs (lathed tires, spokes, brake discs, calipers).
- `glbio.py`: reads and writes the game's car format (below), with smooth normals.
- `render.py`, `sheet.py`: previews.

## Format

Same as `public/models/sedan.glb` (see `tools/car-to-glb.ts`): one material, colors baked
per vertex, a `_SHINE` value per vertex (0 matte, 1 paint, 2 glass, 3 metal), indexed
triangles with smooth normals and crisp creases. Nodes:

- `car` > `body` > `headlights`, `taillights`, `sirenRed`, `sirenBlue` (the interceptor's
  bar is all red, so it has no `sirenBlue`), and `wheelFL`, `wheelFR`, `wheelRL`, `wheelRR`
  under `car`.
- +Y up, +Z forward, +X the car's left, meters.
