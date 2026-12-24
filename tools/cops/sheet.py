"""Preview sheets for the cop cars: one per car (six angles) and a lineup of all five.

    python3 tools/cops/sheet.py public/models/cops   (writes PNGs next to the models; needs DejaVu fonts)
"""
import sys

from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, __import__('os').path.dirname(__file__))
from render import VIEWS, load_world, render  # noqa: E402

OUT = sys.argv[1]
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
FONT_R = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
CARS = [
    ('patrol-sedan', 'Patrol Sedan', 'Alerts 1 and 2', 'Two blue stripes from tail lamp to headlamp, red lettering, black handles, wrap-round lamps, lip, spoiler, exhaust.'),
    ('highway-sedan', 'Highway Sedan', 'Alerts 3 and 4', "The Patrol Sedan's body with a push bumper, steel grille, hood vents, spotlight, antenna and all blue lights."),
    ('light-suv', 'Light SUV', 'Alert 3 rammer', 'Own mid-size SUV design: split face, grille strobes, black floating roof, slim bar and rails, road wheels.'),
    ('heavy-suv', 'Heavy SUV', 'Alert 4 rammer, alert 5', "The Light SUV's body with a ram bumper, hoop and winch, spare wheel, bigger tires and all blue lights."),
    ('ram-pickup', 'Ram Pickup', 'Alert 5', 'Own off-road pickup design: all black, full guard over the face, roll bar with lights, open bed, all blue lights.'),
    ('patrol-hatch', 'EV Hatchback', 'Alert 2', 'Own small electric hatchback: closed nose, light line across the tailgate, aero wheels, the two-stripe livery.'),
    ('armored-truck', 'Armored Truck', 'Alert 5 rammer', 'Own armored truck: flat plates, slit windows, steel bumper, roof cage with blue strobes all round, duals at the back.'),
]


def label(img, title, sub, note, tris):
    d = ImageDraw.Draw(img)
    d.text((28, 22), title, font=ImageFont.truetype(FONT, 34), fill=(20, 33, 58))
    d.text((28, 66), sub, font=ImageFont.truetype(FONT_R, 22), fill=(70, 80, 100))
    d.text((28, img.height - 40), note, font=ImageFont.truetype(FONT_R, 19), fill=(70, 80, 100))
    d.text((img.width - 28, 30), f'{tris:,} triangles', font=ImageFont.truetype(FONT_R, 20), fill=(90, 100, 120), anchor='ra')


for name, role, kind, note in CARS:
    data = load_world(f'{OUT}/{name}.glb')
    tiles = [render(*data, *VIEWS[v](None), size=(800, 520)) for v in ('front34', 'rear34', 'side', 'front', 'nose', 'tail')]
    sheet = Image.new('RGB', (1600, 1560 + 150), '#e9edf2')
    for i, t in enumerate(tiles):
        sheet.paste(t, ((i % 2) * 800, 100 + (i // 2) * 520))
    label(sheet, role, kind, note, len(data[0]))
    sheet.save(f'{OUT}/{name}-preview.png')
    print(f'{OUT}/{name}-preview.png')

# lineup: one panel per car, same camera and scale, lights on, so nothing overlaps
img = Image.new('RGB', (400 * len(CARS), 600), '#e9edf2')
for i, (name, role, kind, _) in enumerate(CARS):
    data = load_world(f'{OUT}/{name}.glb', lit=True)
    tile = render(*data, (7.4, 3.0, 9.2), (-0.45, 0.85, -0.3), size=(400, 400), fov=32)
    img.paste(tile, (i * 400, 110))
    d = ImageDraw.Draw(img)
    d.text((i * 400 + 200, 520), role, font=ImageFont.truetype(FONT, 21), fill=(20, 33, 58), anchor='ma')
    d.text((i * 400 + 200, 548), kind, font=ImageFont.truetype(FONT_R, 16), fill=(70, 80, 100), anchor='ma')
d = ImageDraw.Draw(img)
d.text((28, 22), 'Kamote Mode cops, same scale', font=ImageFont.truetype(FONT, 30), fill=(20, 33, 58))
d.text((28, 62), 'All the cops.', font=ImageFont.truetype(FONT_R, 20), fill=(70, 80, 100))
img.save(f'{OUT}/lineup.png')
print(f'{OUT}/lineup.png')
