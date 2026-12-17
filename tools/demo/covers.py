"""Capas dos 3 álbuns da demonstração (arte gerada aqui)."""
import numpy as np, sys, os
from PIL import Image, ImageDraw, ImageFilter

S = 800
def grad(c1, c2, vertical=True):
    t = np.linspace(0, 1, S)[:, None] if vertical else np.linspace(0, 1, S)[None, :]
    a = np.array(c1, float); b = np.array(c2, float)
    g = a[None, None, :] * (1 - t[..., None]) + b[None, None, :] * t[..., None]
    return np.broadcast_to(g, (S, S, 3)).copy()

def city():  # Neon Delta — Luzes da Cidade
    rng = np.random.default_rng(3)
    img = Image.fromarray(grad((18, 10, 48), (230, 60, 140)).astype(np.uint8))
    d = ImageDraw.Draw(img, 'RGBA')
    # lua
    glow = Image.new('L', (S, S), 0); ImageDraw.Draw(glow).ellipse((470, 120, 690, 340), fill=255)
    glow = glow.filter(ImageFilter.GaussianBlur(40))
    img = Image.composite(Image.new('RGB', (S, S), (255, 200, 230)), img, glow.point(lambda v: v * 0.55))
    d = ImageDraw.Draw(img, 'RGBA')
    d.ellipse((510, 160, 650, 300), fill=(255, 235, 245, 255))
    for layer, (col, h0, h1) in enumerate([((70, 24, 100), 230, 400), ((36, 14, 70), 180, 330), ((12, 6, 30), 120, 270)]):
        x = -20
        while x < S:
            w = int(rng.integers(40, 110)); h = int(rng.integers(h0, h1))
            d.rectangle((x, S - h, x + w, S), fill=col)
            if layer == 2:
                for wy in range(S - h + 18, S - 20, 26):
                    for wx in range(x + 10, x + w - 12, 20):
                        if rng.random() < 0.35:
                            d.rectangle((wx, wy, wx + 8, wy + 12), fill=(255, 210, 120, 220) if rng.random() < .7 else (120, 230, 255, 220))
            x += w + int(rng.integers(0, 12))
    # reflexo / linha neon
    d.rectangle((0, S - 40, S, S), fill=(8, 4, 20))
    return img

def sun():  # Aurora 84 — Fita Cassete
    img = Image.fromarray(grad((20, 8, 45), (255, 120, 60)).astype(np.uint8))
    d = ImageDraw.Draw(img, 'RGBA')
    sun = Image.fromarray(grad((255, 230, 90), (255, 40, 140)).astype(np.uint8))
    mask = Image.new('L', (S, S), 0); md = ImageDraw.Draw(mask)
    md.ellipse((200, 120, 600, 520), fill=255)
    for i, y in enumerate(range(330, 520, 26)):
        md.rectangle((0, y, S, y + 4 + i * 2), fill=0)
    img.paste(sun, (0, 0), mask)
    d = ImageDraw.Draw(img, 'RGBA')
    d.rectangle((0, 470, S, S), fill=(25, 5, 45))
    hz = 470
    for i in range(1, 14):
        y = hz + (i ** 1.9) * 2.2
        d.line((0, y, S, y), fill=(255, 60, 200, 200), width=2)
    for x in range(-2000, 2800, 110):
        d.line((S / 2, hz, x, S), fill=(255, 60, 200, 170), width=2)
    d.line((0, hz, S, hz), fill=(255, 140, 230), width=3)
    return img.filter(ImageFilter.SMOOTH)

def seasons():  # Clara Vento — Estações
    rng = np.random.default_rng(9)
    img = Image.new('RGB', (S, S), (238, 232, 222))
    layer = Image.new('RGBA', (S, S), (238, 232, 222, 0))
    d = ImageDraw.Draw(layer)
    cols = [(244, 170, 160), (150, 190, 210), (230, 200, 130), (170, 200, 160), (200, 170, 210)]
    for i in range(16):
        r = int(rng.integers(80, 190)); x, y = rng.integers(-60, S + 60, 2)
        c = cols[i % len(cols)]
        d.ellipse((x - r, y - r, x + r, y + r), fill=c + (int(rng.integers(120, 190)),))
    layer = layer.filter(ImageFilter.GaussianBlur(18))
    img = Image.alpha_composite(img.convert('RGBA'), layer)
    d = ImageDraw.Draw(img)
    # teclas de piano discretas embaixo
    y0 = 640
    for k in range(14):
        x = 40 + k * 52
        d.rectangle((x, y0, x + 48, y0 + 120), fill=(252, 250, 246), outline=(200, 194, 186))
    for k in [0, 1, 3, 4, 5, 7, 8, 10, 11, 12]:
        x = 40 + k * 52 + 34
        d.rectangle((x, y0, x + 28, y0 + 72), fill=(50, 46, 52))
    noise = (np.random.default_rng(1).standard_normal((S, S, 1)) * 5)
    arr = np.clip(np.array(img.convert('RGB')).astype(float) + noise, 0, 255).astype(np.uint8)
    return Image.fromarray(arr)

if __name__ == '__main__':
    out = sys.argv[1]; os.makedirs(out, exist_ok=True)
    for name, f in (('cidade', city), ('cassete', sun), ('estacoes', seasons)):
        f().convert('RGB').save(os.path.join(out, name + '.jpg'), quality=88)
        print(name)
