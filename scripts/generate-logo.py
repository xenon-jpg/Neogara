#!/usr/bin/env python3
"""Draws the Neogara master logo (assets/app-logo.png): a filled white
almond eye, slightly tilted, with a solid blood-red pupil.

Geometry is defined in a 48-unit box — the same system as
assets/mark.svg and LogoMark in src/components/Logo.tsx: the almond
spans x=4..44 (44 units wide, so the pupil is ~4px across at a 16px
icon), the pupil is a solid #ef263b disc of radius 6.5 at the center,
and the whole mark is tilted -8 degrees. The background stays
transparent; scripts/generate-icons.py puts the art on the black
rounded substrate. Supersampled for clean edges.

Run this, then scripts/generate-icons.py to rebuild every icon.
"""

import math
import pathlib

from PIL import Image, ImageDraw

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "assets" / "app-logo.png"
SIZE = 1760
SS = 3  # supersampling factor
S = SIZE * SS
CX = CY = S // 2
UNIT = S / 48.0
TILT = math.radians(-8)
EYE_WHITE = (250, 246, 246, 255)
PUPIL_RED = (0xEF, 0x26, 0x3B, 255)  # #ef263b


def cubic(p0, p1, p2, p3, n=160):
    points = []
    for i in range(n + 1):
        t = i / n
        mt = 1 - t
        x = mt**3 * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t**3 * p3[0]
        y = mt**3 * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t**3 * p3[1]
        points.append((x, y))
    return points


def pt(x, y):
    """48-unit box coordinates -> supersampled pixels, tilted -8 degrees
    around the center so the mark keeps its slight lean."""
    dx = (x - 24) * UNIT
    dy = (y - 24) * UNIT
    rx = dx * math.cos(TILT) - dy * math.sin(TILT)
    ry = dx * math.sin(TILT) + dy * math.cos(TILT)
    return (CX + rx, CY + ry)


def draw_logo():
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    # Filled almond: two curves meeting at x=4 and x=44.
    left, right = pt(4, 24), pt(44, 24)
    upper = cubic(left, pt(12, 9), pt(36, 9), right)
    lower = cubic(right, pt(36, 39), pt(12, 39), left)
    draw.polygon(upper + lower[1:-1], fill=EYE_WHITE)
    # Solid pupil (rotation-invariant, so no tilt math needed).
    r = 6.5 * UNIT
    draw.ellipse([CX - r, CY - r, CX + r, CY + r], fill=PUPIL_RED)
    return img.resize((SIZE, SIZE), Image.LANCZOS)


if __name__ == "__main__":
    draw_logo().save(OUTPUT)
    print(f"wrote {OUTPUT}")
