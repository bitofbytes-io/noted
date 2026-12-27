# Noted app icons

The source in `web/public/noted-icon.svg` is a cream N on an opaque forest-green
64×64 tile. The v6 tab icons and sign-in mark use a tighter crop
(`viewBox="7 7 50 50"`) for legibility at 16px. Home Screen icons use the full
tile. Keep square corners so each device can apply its own mask.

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

Update both `web/src/index.html` and `web/src/app/app.html` with a fresh version
when changing the artwork. Remove the old iPad Home Screen shortcut and add
the site again in Safari to refresh its cached icon.
