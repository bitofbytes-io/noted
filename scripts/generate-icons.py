#!/usr/bin/env python3
"""Package the shared Moonrise emblem for browsers and Home Screens."""

from io import BytesIO
from pathlib import Path
import shutil
import xml.etree.ElementTree as ET

from PIL import Image
from resvg_py import svg_to_bytes


PUBLIC = Path(__file__).resolve().parents[1] / "web" / "public"
EMBLEM = PUBLIC / "moonrise" / "emblem.svg"
BACKGROUND = "#03252c"
VERSION = "v4"


def icon_svg(side):
    """Center the actual masthead SVG on an opaque square, leaving OS masking to the device."""
    ET.register_namespace("", "http://www.w3.org/2000/svg")
    mark = ET.parse(EMBLEM).getroot()
    _, _, width, height = map(int, mark.attrib["viewBox"].split())
    mark.attrib.update(x=str((side - width) // 2), y=str((side - height) // 2),
                       width=str(width), height=str(height))
    svg = ET.Element("svg", viewBox=f"0 0 {side} {side}")
    ET.SubElement(svg, "rect", width=str(side), height=str(side), fill=BACKGROUND)
    svg.append(mark)
    return ET.tostring(svg, encoding="unicode") + "\n"


def render(svg, size):
    # Supersample each target independently so the small favicon stays crisp.
    png = svg_to_bytes(svg_string=svg, width=size * 8, height=size * 8)
    with Image.open(BytesIO(png)) as image:
        return image.convert("RGB").resize((size, size), Image.Resampling.LANCZOS)


def main():
    # Give the mark more room on Home Screens than in a 16-pixel browser tab.
    favicon = icon_svg(44)
    home = icon_svg(52)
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
