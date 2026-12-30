#!/usr/bin/env python3
"""Draws the Neogara master logo (assets/app-logo.png): the eye rendered
as bold ASCII glyphs — a white almond of dense characters, a blood-red
pupil ring and a dark hole — on a transparent background.

The sclera grid was sampled from the reference ASCII-eye artwork:
each cell's brightness maps onto the ramp " .:-=+*#%$@B8". The pupil
is reconstructed geometrically from measurements on the same artwork
(elliptical ring around (286,191) source px, radii ~97x85, dark hole
inside 0.55R), because raw color sampling smears the ring. Ring
glyphs are drawn in solid #ef263b. Terminal cell aspect is 1.5 (line
spacing / char advance). Rendered with JetBrains Mono Bold (vendored
in assets/fonts/) plus a stroke for extra ink weight, so the mark
stays chunky from the 512px icon down to favicon size. Run this, then
scripts/generate-icons.py.
"""

import pathlib

from PIL import Image, ImageDraw, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "assets" / "app-logo.png"
FONT_CANDIDATES = [
    ROOT / "assets" / "fonts" / "JetBrainsMono-Bold.ttf",
    pathlib.Path("/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf"),
    pathlib.Path("C:/Windows/Fonts/consolas.ttf"),
]
SIZE = 1760
SS = 3  # supersampling factor
S = SIZE * SS
EYE_WHITE = (250, 246, 246, 255)
PUPIL_RED = (0xEF, 0x26, 0x3B, 255)  # #ef263b

GLYPHS = [
    '              =',
    '        =++*++++*+==++== =',
    '    =  =#**#*#*****++++==       ==',
    '  +== =%#%#%%%%####*++=  $$$$$$$++*+==',
    '==++  *%#$#%#%%##*++= $@@@@@@@@@@@$**+++==',
    '+++=  %%%$%%%%%#*++=$@@@BBBBBBBBB@@@$#*+**++',
    '++#  =$%%$%%%%%#*+$@@@BBB88   88BBB@@@$%###*++++=',
    '==+  +%###%%#%%##$@@BBB8         8BB@@@$#%#####**',
    '==*  =#%####%%%%#$@@BB8           8BB@@$#%%%%#%%#   ** =',
    '      %%%%%%%%%##$@BB8             8BB@$#%%%%%%%#=  ##++',
    '     =%%$$$%%%%%#@@BB8             8BB@$*##%%%$%#  =#%#*+=',
    '      +#%%#%%%%##$@@BB8           8BB@@$###%#%%#+  +#%#*=+',
    '        +**%%$%%#$@@BB88         88BB@@$%%%%#%%#+  #%%*+=+',
    '           ##%$%%*$@@BBB88     88BB@@@$%#%%%%%%*  +%%#**+=',
    '             *##%#*$$@@BBBBBBBBBB@@@$$%%#%%%#%#   #%##*===',
    '                *##%%$$@@@@@@@@@@@$$%%%%%%%%%%*  *$%#*++==',
    '                   +#%#%$$$$$$$$$#%%%%%%#%##%+  #%%%**====',
    '                      +**#%$%%%#$$$%%$%%%$$%+  *$%%%*+++ =',
    '                          =+****%#%%%%%%%%*=  *%$##*+=       #',
    '                               =***##%#%#+   *##* =        ##+',
    '                                                             %',
    '                                                             %',
]

RED = [
    '',
    '',
    '',
    '                         $$$$$$$',
    '                      $@@@@@@@@@@@$',
    '                    $@@@BBBBBBBBB@@@$',
    '                  $@@@BBB88   88BBB@@@$',
    '                 $@@BBB8         8BB@@@$',
    '                 $@@BB8           8BB@@$',
    '                 $@BB8             8BB@$',
    '                 @@BB8             8BB@$',
    '                 $@@BB8           8BB@@$',
    '                 $@@BB88         88BB@@$',
    '                  $@@BBB88     88BB@@@$',
    '                   $$@@BBBBBBBBBB@@@$$',
    '                     $$@@@@@@@@@@@$$',
    '                        $$$$$$$$$',
    '',
    '',
    '',
    '',
    '',
]


def load_font(size):
    for path in FONT_CANDIDATES:
        if path.exists():
            return ImageFont.truetype(str(path), size)
    tried = ", ".join(str(p) for p in FONT_CANDIDATES)
    raise SystemExit(f"No bold monospace font found; tried: {tried}")


def draw_logo():
    cols = max(len(row) for row in GLYPHS)
    # Fit the block width to 95% of the canvas, then place it centered.
    probe = load_font(100)
    font_size = max(8, round(100 * (S * 0.95) / (probe.getlength("M") * cols)))
    font = load_font(font_size)
    advance = font.getlength("M")
    stroke = max(1, font_size // 10)
    line_spacing = advance * 1.5
    x0 = (S - advance * cols) / 2
    y0 = (S - line_spacing * len(GLYPHS)) / 2
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    for index, row in enumerate(GLYPHS):
        if row.strip():
            draw.text((x0, y0 + index * line_spacing), row, font=font, fill=EYE_WHITE, stroke_width=stroke, stroke_fill=EYE_WHITE)
    for index, row in enumerate(RED):
        if row.strip():
            draw.text((x0, y0 + index * line_spacing), row, font=font, fill=PUPIL_RED, stroke_width=stroke, stroke_fill=PUPIL_RED)
    return img.resize((SIZE, SIZE), Image.LANCZOS)


if __name__ == "__main__":
    draw_logo().save(OUTPUT)
    print(f"wrote {OUTPUT}")
