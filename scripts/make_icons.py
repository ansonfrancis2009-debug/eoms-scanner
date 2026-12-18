"""Draws the blue EOMS scanner icon and writes all Android launcher sizes."""
import os
from PIL import Image, ImageDraw, ImageFont

BLUE = (21, 101, 192)
FB = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
OUT = 'resources/android/res'

def symbol(size, scale=1.0):
    """Transparent layer with the scanner symbol; composition lives inside a 660/1000 circle."""
    S = 1000
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    def sc(v): return 500 + (v - 500) * scale
    # page with folded corner
    x0, y0, x1, y1 = sc(330), sc(225), sc(670), sc(575)
    fold = 62 * scale
    d.polygon([(x0, y0), (x1 - fold, y0), (x1, y0 + fold), (x1, y1), (x0, y1)], fill=(255, 255, 255, 255))
    d.polygon([(x1 - fold, y0), (x1 - fold, y0 + fold), (x1, y0 + fold)], fill=(186, 214, 247, 255))
    # text lines
    for i, w in enumerate([200, 240, 170, 220]):
        yy = sc(300 + i * 42)
        d.rounded_rectangle((sc(365), yy, sc(365) + w * scale, yy + 14 * scale), radius=7 * scale, fill=(150, 185, 228, 255))
    # scan beam
    by = sc(450)
    for k, a in [(34, 70), (22, 130), (12, 255)]:
        d.rounded_rectangle((sc(300), by - k * scale / 2, sc(700), by + k * scale / 2), radius=k * scale / 2, fill=(64, 224, 255, a))
    # name
    f = ImageFont.truetype(FB, int(118 * scale))
    tw = d.textlength('EOMS', font=f)
    d.text((500 - tw / 2, sc(615)), 'EOMS', font=f, fill=(255, 255, 255, 255))
    return im.resize((size, size), Image.LANCZOS)

def legacy(size, circle=False):
    S = size * 4
    bg = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(bg)
    if circle:
        d.ellipse((0, 0, S - 1, S - 1), fill=BLUE + (255,))
    else:
        d.rounded_rectangle((0, 0, S - 1, S - 1), radius=int(S * 0.22), fill=BLUE + (255,))
    bg.alpha_composite(symbol(S, 1.35 if not circle else 1.2))
    return bg.resize((size, size), Image.LANCZOS)

dens = {'mdpi': (48, 108), 'hdpi': (72, 162), 'xhdpi': (96, 216), 'xxhdpi': (144, 324), 'xxxhdpi': (192, 432)}
for name, (l, fg) in dens.items():
    d = f'{OUT}/mipmap-{name}'
    os.makedirs(d, exist_ok=True)
    legacy(l).save(f'{d}/ic_launcher.png')
    legacy(l, True).save(f'{d}/ic_launcher_round.png')
    symbol(fg).save(f'{d}/ic_launcher_foreground.png')
os.makedirs(f'{OUT}/values', exist_ok=True)
open(f'{OUT}/values/ic_launcher_background.xml', 'w').write(
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#1565C0</color>\n</resources>\n')
legacy(512).save('resources/icon-preview.png')
print('icons written')
