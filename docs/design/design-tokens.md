# Noted design tokens

Use the self-hosted Inter Variable font with system fallbacks. Use sentence
case and normal letter spacing. The shared values live in
[`web/src/styles.scss`](../../web/src/styles.scss).

## Color

| Use | Token | Value |
| --- | --- | --- |
| Page | `--paper` | `#f6f1e7` |
| Fields and raised surfaces | `--paper-raised` | `#fcfaf4` |
| Primary text | `--ink` | `#1a1a1a` |
| Secondary text | `--ink-muted` | `#6e6759` |
| Quiet text and field borders | `--ink-faint` | `#736b5c` |
| Dividers | `--line` | `#ddd6c6` |
| Strong dividers | `--line-strong` | `#b9b09e` |
| Actions, selections and focus | `--green` | `#1e4d3b` |
| Hover on primary actions | `--green-dark` | `#163b2d` |
| Highlighted rows | `--green-soft` | `#e7ede6` |
| Destructive actions and errors | `--danger` | `#a63a2e` |
| Error background | `--danger-soft` | `#f5e4e0` |

Use a 3px focus outline with a 2px offset. Use green on light surfaces
and white on dark or green surfaces. Apply hover styles only inside
`@media (hover: hover)` so a tap cannot leave a row highlighted.

## Type

| Element | Size | Weight |
| --- | --- | --- |
| Body | 16px with 1.5 line height | 400 |
| Library title | `clamp(42px, 6.7vw, 68px)` with 1.0 line height | 550 |
| Add and naming headings | `clamp(34px, 4.7vw, 48px)` with 1.1 line height | 600 |
| Piece title | 20px, 19px below 560px wide | 600 |
| Composer | 19px, 17px below 700px wide | 600 |
| Opus and key | 15px in muted ink | 400 |
| Search | 22px, 20px when the Library heading is visually hidden | 400 |

In the reader use 17px for the title, 14px for the composer and 15px for
the page counter. Use white page canvases on a near-black surround.
The translucent controls use forest green for active mode and play.

## Layout and controls

- Center the library, Add and naming screens at up to 1100px wide. On each
  side use the larger of `clamp(16px, 4.7vw, 48px)` and the safe-area inset.
  Use `100dvh` for full-height views.
- Use a 176px composer column, 128px below 700px. Stack headings above
  pieces below 560px. Let titles wrap and give each row at least 56px.
- Give touch controls at least 44px, including notice actions. The draggable
  letter strip needs at least 22px per letter. Hide it when space runs out.
- Use square corners and no shadows. Reserve pill buttons for Add piece,
  Favorites and Save and play. Keep the reader's circular controls bubble.
- The [app icon](app-icons.md) uses a cream N on forest green.
