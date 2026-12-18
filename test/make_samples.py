import json, random
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import cv2

random.seed(3); np.random.seed(3)
W, H = 1240, 1754
F = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
FB = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'

def make_page(title, n):
    im = Image.new('RGB', (W, H), (250, 249, 246))
    d = ImageDraw.Draw(im)
    d.text((90, 90), title, font=ImageFont.truetype(FB, 44), fill=(20, 20, 20))
    d.line((90, 160, W - 90, 160), fill=(30, 30, 30), width=3)
    f = ImageFont.truetype(F, 26)
    y = 200
    for i in range(22):
        d.text((90, y), f"{i+1:02d}  Treasury voucher no. {1000+n*37+i}   Amount Rs. {random.randint(100,99999):,}.00   Head 8782-00", font=f, fill=(25, 25, 25))
        y += 44
    for r in range(6):
        d.rectangle((90, 1230 + r * 52, W - 90, 1282 + r * 52), outline=(40, 40, 40), width=2)
    d.text((110, 1240), "Small print: fine text must stay readable after compression 0123456789", font=ImageFont.truetype(F, 20), fill=(30, 30, 30))
    d.ellipse((820, 1450, 1100, 1700), outline=(30, 60, 190), width=6)
    d.text((880, 1555), "SEAL", font=ImageFont.truetype(FB, 40), fill=(30, 60, 190))
    d.line((130, 1640, 330, 1590), fill=(15, 15, 90), width=5)
    return im

def shade(im, strength=0.45, crease=True):
    a = np.asarray(im).astype(np.float32)
    h, w = a.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    g = 1 - strength * (xx / w * 0.6 + yy / h * 0.4) ** 1.5      # light fall-off shadow
    if crease:
        c = np.exp(-((yy - h * 0.52) ** 2) / (2 * 6 ** 2)) * 0.28  # crease line
        c2 = np.exp(-((xx - w * 0.35 - (yy - h / 2) * 0.12) ** 2) / (2 * 5 ** 2)) * 0.18
        g = g - c - c2
    a = a * g[..., None]
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))

def desk(w, h, base):
    n = np.random.normal(0, 8, (h, w, 1)).astype(np.float32)
    stripes = (np.sin(np.arange(h)[:, None] / 7.0) * 6)[..., None]
    img = np.ones((h, w, 3), np.float32) * np.array(base, np.float32) + n + stripes
    return np.clip(img, 0, 255).astype(np.uint8)

def project(rx, ry, rz, tx, ty, cw, ch, fill=0.62):
    """Real pinhole camera: A4 sheet rotated in 3D, principal point at image centre."""
    f = 0.85 * cw
    a, b, c = np.radians([rx, ry, rz])
    Rx = np.array([[1,0,0],[0,np.cos(a),-np.sin(a)],[0,np.sin(a),np.cos(a)]])
    Ry = np.array([[np.cos(b),0,np.sin(b)],[0,1,0],[-np.sin(b),0,np.cos(b)]])
    Rz = np.array([[np.cos(c),-np.sin(c),0],[np.sin(c),np.cos(c),0],[0,0,1]])
    R = Rz @ Ry @ Rx
    pts = np.array([[-105,-148.5,0],[105,-148.5,0],[105,148.5,0],[-105,148.5,0]], float)
    Z = f * 297 / (fill * ch)
    out = []
    for p in pts:
        q = R @ p + np.array([tx, ty, Z])
        out.append((f * q[0] / q[2] + cw / 2, f * q[1] / q[2] + ch / 2))
    return out

samples = [
    ("sample1", "TREASURY BILL REGISTER", (92, 62, 40),   project(20, -12, 6, 0, 0, 3000, 3800), 3000, 3800),
    ("sample2", "FORM 16 PART B",        (150, 140, 125), project(-12, 16, -4, 0, 0, 2800, 3600), 2800, 3600),  # light desk, low contrast
    ("sample3", "GST INVOICE",           (40, 45, 60),    project(16, 8, 22, 0, 0, 2900, 3600), 2900, 3600),      # strong rotation
]
truth = {}
for name, title, base, quad, cw, ch in samples:
    page = shade(make_page(title, int(name[-1])), 0.5 if name != 'sample2' else 0.3)
    bg = desk(cw, ch, base)
    src = np.float32([[0, 0], [W, 0], [W, H], [0, H]])
    M = cv2.getPerspectiveTransform(src, np.float32(quad))
    warped = cv2.warpPerspective(np.asarray(page), M, (cw, ch), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_TRANSPARENT, dst=bg.copy())
    # warpPerspective with TRANSPARENT keeps dst content outside the page
    out = bg.copy()
    mask = cv2.warpPerspective(np.full((H, W), 255, np.uint8), M, (cw, ch))
    full = cv2.warpPerspective(np.asarray(page), M, (cw, ch), flags=cv2.INTER_CUBIC)
    out[mask > 0] = full[mask > 0]
    out = cv2.GaussianBlur(out, (3, 3), 0)
    Image.fromarray(out).resize((cw // 2, ch // 2), Image.LANCZOS).save(f"{name}.jpg", quality=88)
    truth[name] = [[x / 2, y / 2] for x, y in quad]
json.dump(truth, open('truth.json', 'w'))
print('ok', list(truth))
