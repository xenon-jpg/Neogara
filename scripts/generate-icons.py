#!/usr/bin/env python3
"""Regenerates every app icon from the master logo in assets/app-logo.png.

The eye logo is cropped to its content, fitted onto a black square
canvas and masked with rounded corners. Run after replacing the master;
Pillow is required (already declared in the repo dev requirements).

Android/iOS assets stay square and opaque (the platforms apply their
own masks). Adaptive foregrounds keep transparency with the art inside
the 66% safe zone, over a solid black adaptive background layer.
"""

import pathlib

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCE = ROOT / "assets" / "app-logo.png"
ICONS_DIR = ROOT / "src-tauri" / "icons"
MASTER_SIZE = 1024
# Content occupies this share of the square canvas (the rest is black margin).
CONTENT_SHARE = 0.92


def rounded_mask(size: int, radius: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    from PIL import ImageDraw

    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return mask


def load_art() -> Image.Image:
    """Master eye art cropped to its content, transparent background."""
    image = Image.open(SOURCE).convert("RGBA")
    # Crop near-black margins so the mark fills the icon consistently.
    luminance = image.convert("L").point(lambda value: 255 if value > 18 else 0)
    bbox = luminance.getbbox()
    return image.crop(bbox) if bbox else image


def load_master() -> Image.Image:
    image = load_art()
    canvas = Image.new("RGBA", (MASTER_SIZE, MASTER_SIZE), (0, 0, 0, 255))
    scale = (MASTER_SIZE * CONTENT_SHARE) / max(image.size)
    resized = image.resize(
        (max(1, round(image.size[0] * scale)), max(1, round(image.size[1] * scale))),
        Image.LANCZOS,
    )
    canvas.alpha_composite(
        resized,
        ((MASTER_SIZE - resized.size[0]) // 2, (MASTER_SIZE - resized.size[1]) // 2),
    )
    return canvas


def render(master: Image.Image, size: int) -> Image.Image:
    # Supersample x4 for clean edges at small sizes.
    work = master.resize((size * 4, size * 4), Image.LANCZOS)
    mask = rounded_mask(size * 4, int(size * 4 * 0.21875)).resize((size, size), Image.LANCZOS)
    result = work.resize((size, size), Image.LANCZOS)
    result.putalpha(mask)
    return result


def main() -> None:
    master = load_master()
    master_512 = render(master, 512)
    master_512.save(ICONS_DIR / "icon.png")
    master_512.save(ROOT / "public" / "icon.png")
    render(master, 64).save(ROOT / "public" / "favicon.png")
    print("wrote icon.png (512) and public/favicon.png (64)")

    # Every other top-level PNG keeps its existing pixel size.
    for path in sorted(ICONS_DIR.glob("*.png")):
        if path.name == "icon.png":
            continue
        size = Image.open(path).size[0]
        render(master, size).save(path)
        print(f"wrote {path.name} ({size})")

    # Android (legacy mipmaps, adaptive foreground/background) and iOS
    # icons keep their existing pixel sizes. Platforms mask these
    # themselves, so they stay square: legacy/iOS opaque black with
    # the fitted art, adaptive foregrounds transparent with the art
    # inside the central 66% safe zone.
    art = load_art()
    for path in sorted(ICONS_DIR.glob("android/**/*.png")):
        size = Image.open(path).size[0]
        if "foreground" in path.name:
            canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
            scale = (size * 0.66) / max(art.size)
            piece = art.resize(
                (max(1, round(art.size[0] * scale)), max(1, round(art.size[1] * scale))),
                Image.LANCZOS,
            )
            canvas.alpha_composite(piece, ((size - piece.size[0]) // 2, (size - piece.size[1]) // 2))
            canvas.save(path)
        elif "background" in path.name:
            Image.new("RGBA", (size, size), (0, 0, 0, 255)).save(path)
        else:
            master.resize((size, size), Image.LANCZOS).save(path)
        print(f"wrote {path.relative_to(ICONS_DIR)} ({size})")

    # Solid-black adaptive background layer next to every foreground.
    for path in sorted(ICONS_DIR.glob("android/**/ic_launcher_foreground.png")):
        background = path.with_name("ic_launcher_background.png")
        if not background.exists():
            size = Image.open(path).size[0]
            Image.new("RGBA", (size, size), (0, 0, 0, 255)).save(background)
            print(f"wrote {background.relative_to(ICONS_DIR)} ({size})")

    for path in sorted(ICONS_DIR.glob("ios/*.png")):
        size = Image.open(path).size[0]
        master.resize((size, size), Image.LANCZOS).save(path)
        print(f"wrote {path.relative_to(ICONS_DIR)} ({size})")

    # Windows ICO container with the standard size ladder.
    master_512.save(
        ICONS_DIR / "icon.ico",
        format="ICO",
        sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)],
        bitmap_format="png",
    )
    print("wrote icon.ico")

    # macOS ICNS container (best effort; the Windows build does not use it).
    try:
        master_512.save(ICONS_DIR / "icon.icns", format="ICNS")
        print("wrote icon.icns")
    except Exception as error:  # noqa: BLE001
        print(f"skip icon.icns: {error}")


if __name__ == "__main__":
    main()
