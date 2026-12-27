#!/usr/bin/env python3
"""Regenerates every app icon from one symmetric eye mark.

The eye is drawn on a 4x supersampled canvas with exact left/right and
top/bottom symmetry, then downscaled. Run after changing the mark;
Pillow is required (already declared in the repo dev requirements).
"""

from PIL import Image, ImageDraw

SS = 4
SIZE = 1024


def rounded_mask(size: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return mask


def eye(size: int) -> Image.Image:
    s = size
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    cx = cy = s / 2
    half_w, half_h = s * 0.39, s * 0.234
    # Sclera: symmetric almond (upper cubic + mirrored lower cubic).

    def cubic(p0, p1, p2, p3, steps=128):
        points = []
        for i in range(steps + 1):
            t = i / steps
            mt = 1 - t
            points.append(
                (
                    mt**3 * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t**3 * p3[0],
                    mt**3 * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t**3 * p3[1],
                )
            )
        return points

    # Upper bezier mirrored to form the lower half: exactly symmetric.
    upper = cubic(
        (cx - half_w, cy),
        (cx - half_w * 0.45, cy - half_h),
        (cx + half_w * 0.45, cy - half_h),
        (cx + half_w, cy),
        192,
    )
    lower = [(x, 2 * cy - y) for x, y in reversed(upper)]
    outline = upper + lower[1:]
    draw.polygon(outline, fill=(244, 246, 248, 255))
    iris_r = s * 0.156
    draw.ellipse([cx - iris_r, cy - iris_r, cx + iris_r, cy + iris_r], fill=(107, 114, 128, 255))
    pupil_r = s * 0.078
    draw.ellipse([cx - pupil_r, cy - pupil_r, cx + pupil_r, cy + pupil_r], fill=(217, 45, 32, 255))
    return img


def render(size: int) -> Image.Image:
    work = size * SS
    canvas = Image.new("RGBA", (work, work), (17, 19, 24, 255))
    base = eye(SIZE * SS).resize((work, work), Image.LANCZOS)
    canvas.alpha_composite(base, (0, 0))
    mask = rounded_mask(work, int(work * 0.21875)).resize((size, size), Image.LANCZOS)
    canvas = canvas.resize((size, size), Image.LANCZOS)
    canvas.putalpha(mask)
    return canvas


def main() -> None:
    import pathlib

    icons_dir = pathlib.Path("src-tauri/icons")
    master = render(512)
    master.save(icons_dir / "icon.png")
    master.save("public/icon.png")
    print("wrote icon.png (512)")

    # Every other top-level PNG keeps its existing pixel size.
    for path in sorted(icons_dir.glob("*.png")):
        if path.name == "icon.png":
            continue
        size = Image.open(path).size[0]
        render(size).save(path)
        print(f"wrote {path.name} ({size})")

    # Windows ICO container with the standard size ladder.
    ico_sizes = [(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)]
    master.save(
        icons_dir / "icon.ico",
        format="ICO",
        sizes=ico_sizes,
        bitmap_format="png",
    )
    print("wrote icon.ico")

    # macOS ICNS container (best effort; the Windows build does not use it).
    try:
        master.save(icons_dir / "icon.icns", format="ICNS")
        print("wrote icon.icns")
    except Exception as error:  # noqa: BLE001
        print(f"skip icon.icns: {error}")


if __name__ == "__main__":
    main()
