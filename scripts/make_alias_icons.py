#!/usr/bin/env python3
"""Generate launcher icon variants used by real activity-alias entries.

Style 1 uses the existing ic_launcher (book mark). Styles 2-5 are colored
launchers with a single glyph; adaptive + legacy PNGs are written per density.
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "android" / "res"
DENSITIES = {"mdpi": 1.0, "hdpi": 1.5, "xhdpi": 2.0, "xxhdpi": 3.0, "xxxhdpi": 4.0}
STYLES = [
    ("s2", "#B4512F", "卷"),
    ("s3", "#3D7757", "阅"),
    ("s4", "#334155", "读"),
    ("s5", "#B98A2F", "书"),
]
FONT_CANDIDATES = [
    "C:/Windows/Fonts/msyhbd.ttc",
    "C:/Windows/Fonts/msyh.ttc",
    "C:/Windows/Fonts/simhei.ttf",
    "C:/Windows/Fonts/simsun.ttc",
]
FONT_PATH = next((p for p in FONT_CANDIDATES if Path(p).exists()), None)
if not FONT_PATH:
    raise SystemExit("No CJK font found for alias icons")


def font(px: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT_PATH, px)


def draw_glyph(draw: ImageDraw.ImageDraw, size: int, text: str, font_px: int, fill):
    f = font(font_px)
    draw.text((size / 2, size / 2 - font_px * 0.03), text, font=f, fill=fill, anchor="mm")


def hex_rgb(value: str):
    value = value.lstrip("#")
    return tuple(int(value[i:i + 2], 16) for i in (0, 2, 4))


def main():
    anydpi = RES / "mipmap-anydpi-v26"
    anydpi.mkdir(parents=True, exist_ok=True)
    for suffix, color, glyph in STYLES:
        rgb = hex_rgb(color)
        cream = (255, 248, 238, 255)
        for bucket, scale in DENSITIES.items():
            folder = RES / f"mipmap-{bucket}"
            folder.mkdir(parents=True, exist_ok=True)
            # Adaptive foreground: 108dp canvas, glyph inside the 66dp safe circle.
            fg_px = round(108 * scale)
            fg = Image.new("RGBA", (fg_px, fg_px), (0, 0, 0, 0))
            draw_glyph(ImageDraw.Draw(fg), fg_px, glyph, round(44 * scale), cream)
            fg.save(folder / f"ic_launcher_{suffix}_fg.png", optimize=True)
            # Legacy icon: 48dp rounded square.
            icon_px = round(48 * scale)
            icon = Image.new("RGBA", (icon_px, icon_px), (0, 0, 0, 0))
            d = ImageDraw.Draw(icon)
            d.rounded_rectangle((0, 0, icon_px - 1, icon_px - 1), radius=round(11 * scale), fill=rgb + (255,))
            draw_glyph(d, icon_px, glyph, round(24 * scale), cream)
            icon.save(folder / f"ic_launcher_{suffix}.png", optimize=True)
        (anydpi / f"ic_launcher_{suffix}.xml").write_text(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
            f'    <background android:drawable="@color/icon_bg_{suffix}" />\n'
            f'    <foreground android:drawable="@mipmap/ic_launcher_{suffix}_fg" />\n'
            '</adaptive-icon>\n',
            encoding="utf-8",
        )
    print("alias icons written; font:", FONT_PATH)


if __name__ == "__main__":
    main()
