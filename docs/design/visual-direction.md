# Noted Binder Visual Direction

## Moonrise

The approved Moonrise design gives the library the character of a collection
of bound scores. Newsreader sets titles and credits. Inter carries the controls.
The selected piece sets the masthead color and the panoramic artwork above the
ivory shelf. The reader keeps its dark surround and unobstructed score.

## Library

- Select a cover or use the previous and next controls to put a piece on the
  stand. The title and the Open score button lead directly to the reader.
- Shelf and list use the same search, filters, ordering, favorites, listening
  links, status and detail actions. Search makes room for the matches by
  hiding the stand. Selecting artwork in search opens its studio.
- Every piece has an automatic edition. The app uses the title, aliases,
  catalogue number, composer and piece ID, with no need to inspect the PDF.
  The original Moonrise illustrations and panoramas ship in
  `web/public/moonrise`. The five landscapes can recur across pieces.
- Cover studio previews the actual shelf binding. Generate changes its cloth,
  illustration, layout and foil while retaining the scene. Scenes can put the
  same panorama on the cover. Cover and scene can be restored separately.
- A confirmed library shuffle or restore spans all statuses. Undo and redo
  cover the last 30 edits in the current library visit. Motion and shelf/list
  preferences stay on the device. Reduced motion always takes precedence.
- Add piece and unfinished drafts still lead to Prepare. Edit details retains
  the PDF download and page preparation actions.

## Reader

- The reader is an immersive `100dvh` route with a dark neutral surround and a
  white PDF page. The actual score is the visual asset.
- A safe-area-aware top bar holds back, title/composer, and page position.
- The top bar and compact dark toolbar auto-hide after three seconds of true
  inactivity. Score taps and genuine fine-pointer movement then reveal only a
  circular, 44px-minimum controls bubble above the lower-right safe area.
  Activating the bubble opens both bars; activity inside them resets the hide
  timer. Scrolling, touch-panning, and auto-scroll motion leave them hidden.
- The full toolbar floats above the bottom safe area and wraps into stable rows
  on narrow phones. The bubble is absent while the toolbar is open, so the two
  affordances never overlap.
- Page mode uses left/right tap zones, horizontal swipes, and keyboard/pedal
  input. Auto-scroll mode uses a green play/pause control, speed slider, and
  zoom controls.
- Forest green indicates the active mode and primary action. There is no in-app
  or synchronized reference audio playback, playback cursor, notation
  highlighting, annotation entry, or practice UI.
- Auto-scroll pages retain clear gaps and render only near the viewport.

## Responsive behavior

- Primary touch targets are at least 44px.
- The target is a 13-inch iPad in portrait, with desktop and phone layouts also
  remaining complete and non-overlapping.
- The library search/filter row stacks on phones.
- Reader controls may wrap but must never hide a required control off-screen.
- Safe-area insets are applied to the reader bars, modal footer, and page shell.

## Excluded visual patterns

- No dashboards, weekly metrics, practice progress, bottom navigation, or
  intermediate piece-detail page.
- Reserve illustration, decorative type and shadows for the library, its
  bindings and sign-in. Keep the preparation and reading surfaces functional.
