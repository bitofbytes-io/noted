# Recital app icons

The five quarter rings in `web/public/recital.svg` echo the library readiness
indicator. Three white and two black arcs sit on an opaque `#d4290c` square.
The v5 assets use a tighter crop for tabs and leave room for the Home Screen
mask. Sign-in uses the same generated SVG as browser tabs.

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
