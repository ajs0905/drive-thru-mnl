"""Preview sheets for the cop cars: one per car (six angles) and a lineup of all five.

    python3 tools/cops/sheet.py public/models/cops   (writes PNGs next to the models; needs DejaVu fonts)
"""
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, __import__('os').path.dirname(__file__))
from render import VIEWS, load_world, render  # noqa: E402

OUT = sys.argv[1]
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
FONT_R = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
CARS = [
    ('patrol-sedan', 'Patrol sedan', 'Alert 1', 'Taller windows with black frames, door lines, black handles, band from tail lamp to headlamp, wrap-round lamps, lip, spoiler, exhaust.'),
    ('tuner', 'Tuner', 'Alert 2', 'Shark nose and trapezoid grille, louvred hood vents, shoulder band lamp to lamp, door lines, big wing, diffuser, gold 10-spoke wheels.'),
    ('light-suv', 'Light SUV', 'Alert 3 ambusher', 'Own mid-size SUV design: split face, grille strobes, black floating roof, slim bar and rails, swoosh, road wheels.'),
    ('suv', 'SUV', 'Heavy', 'Bull bar with winch and round lamps, snorkel, roof rack, side steps, beadlock wheels with chunky tread.'),
    ('interceptor', 'Interceptor', 'Fast', 'Boomerang lamps, LED intakes, blade stripe from the front arch, black rear panel with twin-bar lamps, wide hips, ducktail, wing.'),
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
img = Image.new('RGB', (1600, 600), '#e9edf2')
for i, (name, role, kind, _) in enumerate(CARS):
    data = load_world(f'{OUT}/{name}.glb', lit=True)
    tile = render(*data, (7.4, 3.0, 9.2), (-0.45, 0.85, -0.3), size=(320, 400), fov=32)
    img.paste(tile, (i * 320, 110))
    d = ImageDraw.Draw(img)
    d.text((i * 320 + 160, 520), role, font=ImageFont.truetype(FONT, 21), fill=(20, 33, 58), anchor='ma')
    d.text((i * 320 + 160, 548), kind, font=ImageFont.truetype(FONT_R, 16), fill=(70, 80, 100), anchor='ma')
d = ImageDraw.Draw(img)
d.text((28, 22), 'Kamote Mode cops  ·  same scale', font=ImageFont.truetype(FONT, 30), fill=(20, 33, 58))
d.text((28, 62), 'All five cops.', font=ImageFont.truetype(FONT_R, 20), fill=(70, 80, 100))
img.save(f'{OUT}/lineup.png')
print(f'{OUT}/lineup.png')
