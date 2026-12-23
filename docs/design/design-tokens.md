# Noted Binder Design Tokens

Moonrise library and binder controls

## Color

| Token | Value | Use |
| --- | --- | --- |
| `--paper` | `#FBF8EF` | Library background |
| `--paper-raised` | `#FCFAF4` | Modal surface |
| `--ink` | `#182E2D` | Primary type and icons |
| `--ink-muted` | `#6E6759` | Composer and secondary metadata |
| `--ink-faint` | `#948C7C` | Placeholders and tertiary metadata |
| `--line` | `#DDD6C6` | Row and section hairlines |
| `--line-strong` | `#B9B09E` | Inputs, PDF marks, modal border |
| `--green` | `#134849` | Primary action and selected reader mode |
| `--green-dark` | `#163B2D` | Hover and pressed action |
| `--green-soft` | `#E7EDE6` | Selected or hovered library row |
| `--danger` | `#A63A2E` | Destructive action and errors |
| `--danger-soft` | `#F5E4E0` | Error surface |
| `--focus-ring` | `rgba(30, 77, 59, 0.25)` | Focus outline |

The library uses champagne gold (`--gilt`, `#FADD99`) against the selected
selected cover cloth's darkened `--sky` color. The cloth, foil and scene palettes live in
`web/src/app/core/appearance.ts`. Reader chrome stays neutral near-black.

## Typography

Controls and metadata use the following stack.

```css
'Inter Variable', Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif
```

Inter is self-hosted through the `@fontsource-variable/inter` package and
imported once in `web/src/styles.scss`. No font is fetched from a third-party
CDN. The variable font is what makes the 550 and 600 weights render exactly.

| Role | Specification |
| --- | --- |
| Library title | Newsreader, `clamp(36px, 4.3vw, 48px)`, weight 450, line-height 1 |
| Page heading (Prepare) | `clamp(30px, 4vw, 40px)`, weight 600 |
| Section heading | `22–26px`, weight 600 |
| List title | `19px`, weight 600, line-height 1.25 |
| Body | `15px`, weight 400, line-height 1.6 |
| Metadata and field labels | `13px`, weight 500–600, sentence case |

The `--book` family uses self-hosted Newsreader Variable in regular and italic
with Georgia and serif fallbacks. Display titles use tight tracking. The stand
label and composer stamps use small tracked capitals. Long titles wrap and
clamp on covers, with full titles available in list view and piece details.
Counters use tabular numerals.

## Space and shape

| Token | Value |
| --- | --- |
| `--space-1` | `4px` |
| `--space-3` | `12px` |
| `--space-5` | `24px` |
| `--page-max-wide` | `1100px` |
| `--page-pad` | `clamp(20px, 5vw, 48px)` |
| `--tap-min` | `44px` |

- The library content spans up to 1140px. A shelf has two to five columns.
- Reserve rounded pills for stand actions, view selectors and primary commands.
- Bindings have a cloth texture, foil rules, a spine and a paper-edge shadow.
- Dialogs use `--paper-raised` and a `--line-strong` border.

## Interaction

- Controls transition in 150ms. The panorama fades over 650ms.
- Reader chrome reveal/hide uses `250ms ease`.
- `prefers-reduced-motion` removes movement while retaining immediate state
  changes and all position feedback.
- Focus uses a 3px `--focus-ring` with 2px offset.
- Pointer and keyboard interactions must expose the same commands.

## Component recipes

### Search

Transparent background, search icon, 17px input text, and one
`--line-strong` bottom rule. The filter sits beside it on wide layouts and
below it on phones.

### Piece row

At least 112px high on large screens, with a miniature binding, page count,
title, composer, and 44px favorite and edit icon buttons
in `--ink-muted` that turn `--green` on hover. A labeled Listen link appears
only when a listening URL exists. Rows use `--line`; hover/focus uses
`--green-soft`. Unfinished drafts use the same row with a dashed mark and a
Resume button.

### Buttons

Shared recipes live in `web/src/styles.scss` and are used by every screen:

| Class | Recipe |
| --- | --- |
| `.btn-primary` | Green fill, white label, 48px, pill radius, `--green-dark` hover |
| `.btn-secondary` | Transparent, 1px `--ink` border, square, `--green-soft` hover |
| `.btn-quiet` | Transparent, no border, `--ink-muted` text; `.accent` for green, `.danger` for red |
| `.icon-button` | 44px square, icon only, requires `aria-label` |

The masthead Add piece control uses a gold outline on the cover color.

### Fields

`.field` wraps a 13px/600 sentence-case label above a square input on
`--paper-raised` with a `--line-strong` border that turns `--green` on focus.

### Reader

Near-black full viewport, white page canvases, fixed top bar, and bottom toolbar
with 44px controls. Active mode and play use `--green`. Reader bars use
translucent neutral black and subtle white borders. On phone widths the toolbar
wraps so zoom remains visible without horizontal scrolling.
