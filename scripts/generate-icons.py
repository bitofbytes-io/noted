#!/usr/bin/env python3
"""Package the green N for browsers and Home Screens."""

from io import BytesIO
from pathlib import Path
import shutil
import xml.etree.ElementTree as ET

from PIL import Image
from resvg_py import svg_to_bytes


PUBLIC = Path(__file__).resolve().parents[1] / "web" / "public"
EMBLEM = PUBLIC / "noted-icon.svg"
VERSION = "v6"


def render(svg, size):
    # Supersample each target independently so the small favicon stays crisp.
    png = svg_to_bytes(svg_string=svg, width=size * 8, height=size * 8)
    with Image.open(BytesIO(png)) as image:
        return image.convert("RGB").resize((size, size), Image.Resampling.LANCZOS)


def main():
    # Give the mark more room on Home Screens than in a 16-pixel browser tab.
    home = EMBLEM.read_text(encoding="utf-8")
    ET.register_namespace("", "http://www.w3.org/2000/svg")
    tile = ET.fromstring(home)
    tile.set("viewBox", "7 7 50 50")
    favicon = ET.tostring(tile, encoding="unicode") + "\n"
    name = f"noted-favicon-{VERSION}"
    touch = f"noted-apple-touch-icon-{VERSION}"
    (PUBLIC / f"{name}.svg").write_text(favicon, encoding="utf-8")
    render(favicon, 32).save(PUBLIC / f"{name}-32.png")
    render(favicon, 48).save(PUBLIC / f"{name}.ico", format="ICO",
                             sizes=[(16, 16), (32, 32), (48, 48)],
                             append_images=[render(favicon, 16), render(favicon, 32)])
    render(home, 192).save(PUBLIC / f"{name}-192.png")
    for size in (152, 167, 180):
        suffix = "" if size == 180 else f"-{size}"
        render(home, size).save(PUBLIC / f"{touch}{suffix}.png")

    for source, fallback in [
        (f"{name}.svg", "favicon.svg"),
        (f"{name}.ico", "favicon.ico"),
        (f"{touch}.png", "apple-touch-icon.png"),
    ]:
        shutil.copyfile(PUBLIC / source, PUBLIC / fallback)


if __name__ == "__main__":
    main()
