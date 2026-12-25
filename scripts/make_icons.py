#!/usr/bin/env python3
"""Draw the Mojuan app icon as PNG (no external art assets)."""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"
SCALE = 4
BASE = 512


def scaled(points):
    return [(round(x * SCALE), round(y * SCALE)) for x, y in points]


def draw_icon(maskable: bool) -> Image.Image:
    size = BASE * SCALE
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0) if not maskable else (33, 29, 24, 255))
    draw = ImageDraw.Draw(img)

    if not maskable:
        draw.rounded_rectangle(
            (32 * SCALE, 32 * SCALE, 480 * SCALE, 480 * SCALE),
            radius=112 * SCALE,
            fill=(33, 29, 24, 255),
        )

    cream = (247, 240, 227, 255)
    cream_soft = (174, 168, 158, 255)
    rust = (180, 81, 47, 255)

    # Left page (cream) and right page (soft cream on the dark ground).
    draw.polygon(scaled([(110, 154), (164, 145), (214, 158), (249, 186), (249, 366), (214, 345), (164, 331), (110, 341)]), fill=cream)
    draw.polygon(scaled([(402, 154), (348, 145), (298, 158), (263, 186), (263, 366), (298, 345), (348, 331), (402, 341)]), fill=cream_soft)

    # Spine.
    draw.line(scaled([(256, 186), (256, 368)]), fill=rust, width=18 * SCALE)

    # Reading lines.
    for offset in (0, 48, 96):
        draw.line(scaled([(150, 220 + offset), (209, 239 + offset)]), fill=rust, width=12 * SCALE)
    draw.line(scaled([(362, 220), (303, 239)]), fill=rust, width=12 * SCALE)
    draw.line(scaled([(362, 268), (303, 287)]), fill=rust, width=12 * SCALE)

    return img.resize((BASE, BASE), Image.Resampling.LANCZOS)


def main():
    icon_any = draw_icon(maskable=False)
    icon_maskable = draw_icon(maskable=True)

    ASSETS.mkdir(parents=True, exist_ok=True)
    icon_any.resize((512, 512), Image.Resampling.LANCZOS).save(ASSETS / "icon-512.png", optimize=True)
    icon_any.resize((192, 192), Image.Resampling.LANCZOS).save(ASSETS / "icon-192.png", optimize=True)
    icon_maskable.resize((512, 512), Image.Resampling.LANCZOS).save(ASSETS / "icon-maskable-512.png", optimize=True)
    print("icons written to", ASSETS)


if __name__ == "__main__":
    main()
