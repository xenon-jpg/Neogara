#!/usr/bin/env python3
"""Draws the Neogara master logo (assets/app-logo.png): a minimalist white
eye with a blood-red pupil, supersampled for clean edges.

The iris is a concentric-gradient disc clipped to the inside of the eye
ring, so it reads as a round pupil inside the almond outline at any size.
Run this, then scripts/generate-icons.py to rebuild every icon/favicon.
"""

import pathlib

from PIL import Image, ImageChops, ImageDraw

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "assets" / "app-logo.png"
SIZE = 1760
SS = 3  # supersampling factor
S = SIZE * SS
CX = CY = S // 2


def sc(value):
    return value * SS


def cubic(p0, p1, p2, p3, n=160):
    points = []
    for i in range(n + 1):
        t = i / n
        mt = 1 - t
        x = mt**3 * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t**3 * p3[0]
        y = mt**3 * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t**3 * p3[1]
        points.append((x, y))
    return points


def almond(x_inset_frac, y_scale):
    """Almond polygon scaled toward the center."""
    half_w = sc(645)
    half_h = sc(345) * y_scale
    left = (CX - half_w * (1 - x_inset_frac), CY)
    right = (CX + half_w * (1 - x_inset_frac), CY)
    upper = cubic(left, (CX - sc(320), CY - half_h), (CX + sc(320), CY - half_h), right)
    lower = cubic(right, (CX + sc(320), CY + half_h), (CX - sc(320), CY + half_h), left)
    return upper + lower[1:-1]


def draw_logo():
    # Iris: concentric blood-red gradient disc + deep pupil core.
    iris = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(iris)
    radius = sc(208)
    for i in range(60, 0, -1):
        t = i / 60.0  # 1 at the rim, 0 at the center
        red = int(0xC5 + (0xFF - 0xC5) * t)
        green = int(0x0E + (0x1F - 0x0E) * t)
        blue = int(0x1E + (0x2B - 0x1E) * t)
        rad = radius * t
        draw.ellipse([CX - rad, CY - rad, CX + rad, CY + rad], fill=(red, green, blue, 255))
    pupil_r = sc(92)
    draw.ellipse([CX - pupil_r, CY - pupil_r, CX + pupil_r, CY + pupil_r], fill=(66, 5, 11, 255))

    # Clip the iris to the inside of the eye ring.
    clip = Image.new("L", (S, S), 0)
    ImageDraw.Draw(clip).polygon(almond(0.045, 0.805), fill=255)
    base = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    base.paste(iris, (0, 0), clip)

    # White eye ring: outer almond minus inner almond.
    hole = Image.new("L", (S, S), 0)
    ImageDraw.Draw(hole).polygon(almond(0.045, 0.805), fill=255)
    outer = Image.new("L", (S, S), 0)
    ImageDraw.Draw(outer).polygon(almond(0.0, 1.0), fill=255)
    ring = Image.new("RGBA", (S, S), (246, 241, 241, 255))
    ring.putalpha(ImageChops.subtract(outer, hole))
    base.alpha_composite(ring)

    # Specular highlight.
    hx, hy, hr = CX + sc(80), CY - sc(80), sc(34)
    ImageDraw.Draw(base).ellipse([hx - hr, hy - hr, hx + hr, hy + hr], fill=(255, 255, 255, 235))

    return base.resize((SIZE, SIZE), Image.LANCZOS)


if __name__ == "__main__":
    draw_logo().save(OUTPUT)
    print(f"wrote {OUTPUT}")
