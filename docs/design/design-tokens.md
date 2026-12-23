# Recital design tokens

## Type and color

Use self-hosted Archivo Variable at normal width and weights 400–900.
Use system fallback glyphs for ♯ and ♭. Keep search text at least 16px.

| Use | Value |
| --- | --- |
| Paper and ink | `#fff` and `#111` |
| Secondary text | `#505050` |
| Search field and placeholder | `#f0f0ee` and `#5c5c5c` |
| Poster, ready arcs and selected underlines | `#d4290c` |
| Red text on white | `#b3210a` |
| Empty arcs and quiet dividers | `#dfdfdb` |
| Keyboard focus | 3px `#1b4fd8` outline with 2px offset |
| Poster heading | `clamp(36px, 3.5vw, 50px)` at 800 |
| Section and composer headings | 21px at 800 |
| Piece and supporting text | 19px at 600 and 15px at 500 |

## Layout

- Use square corners and 44px minimum tap targets. The draggable index uses
  approximately 40×34px targets. Hide it when fewer than 22px per letter fit.
- Give the library a `100dvh` shell. Keep search and Add visible. Respect
  safe-area insets and apply hover styles only when hover is available.
- The fixed poster is `clamp(330px, 31vw, 430px)` wide. At 900px and below
  show the expandable bar. Hide the fixed poster footer at 720px height or less.
- Use three columns above 840px of list space, two above 560px and one
  otherwise. Share a row between short groups when space permits.
- Fit three to five recent tiles at 132px minimum. At widths of 700px or
  less show up to six in a horizontally scrollable strip.
- Paint canvases at their displayed size times the device pixel ratio.
  Decorative artwork and rings are hidden from assistive technology.
  Give each score its readiness in the accessible name.

### Reader

Near-black full viewport, white page canvases, fixed top bar, and bottom toolbar
with 44px controls. Active mode and play use `--green`. Reader bars use
translucent neutral black and subtle white borders. On phone widths the toolbar
wraps so zoom remains visible without horizontal scrolling.
