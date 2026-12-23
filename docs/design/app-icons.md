# Moonrise app icons

The icon source is `web/public/moonrise/emblem.svg`, the same gold book and
star used in the masthead and sign-in view. The generator places it on an opaque
midnight teal square (`#03252c`). The mark fills more of the square at tab
sizes. Home Screen artwork leaves room for the operating system's corner mask.

## Regenerate

From the repository root, use a development-only Python environment.

```sh
python3 -m venv /tmp/noted-icons
/tmp/noted-icons/bin/python -m pip install Pillow resvg-py
/tmp/noted-icons/bin/python scripts/generate-icons.py
```

The generated assets are checked in. Production builds need no icon tools.
Keep the version in the script and links in `web/src/index.html` aligned.

- SVG, 32px PNG and multi-size ICO (16, 32, 48px) for browser tabs
- 192px PNG for mobile launchers
- 152, 167 and 180px opaque PNGs for Apple Home Screens
- Unversioned `favicon.svg`, `favicon.ico` and `apple-touch-icon.png` fallbacks

A new versioned URL refreshes icon discovery. An existing iPad Home Screen
shortcut may keep its previously saved image. If needed, add the updated
site to the Home Screen again. Check the appearance on a physical iPad separately.
