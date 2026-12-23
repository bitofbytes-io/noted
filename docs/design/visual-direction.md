# Recital

## Library

Keep the music easy to find at the piano. Search, Add and account stay above
the scrollable list. Keep the background white and the headings bold. Use
red for the poster, selected tabs and ready rings. The same square controls,
Archivo type and black primary buttons carry through sign-in, Prepare,
Composers and dialogs.

Show the most recently opened scores with a PDF above the list, followed by
unfinished drafts. Each recent tile has one painting. Only draw visible
paintings and let long titles wrap. Keep artwork out of the list. A row has
five quarter rings, a title, optional heart, supporting details and recent
practice text. The row opens the score directly. A piece without a PDF opens
the editor.

Each exact composer spelling gets one heading. Keep the best search result
black with white text. Enter opens it. Group matching pieces under the
composer of each successive best match. The details button opens a sheet
with a painting, completed paintings, six months of daily marks and actions.
Show actions first on phones. Account links to the composer merge tool.

## Tonight you could play

List ready scores that have a PDF, strongest first. Include Shelved pieces.
Show piece and page totals. From the innermost ring outward, seven rings
represent Monday through Sunday. For a practiced day, the black arc covers
the smaller of 82% and 16% plus 11% per distinct piece. Other rings stay
faint white. Describe only recent practice. Avoid grades, streaks and warnings.

The poster stays on the right above 900px. At narrower widths it starts as a
red bar before the list. Show all expands it. A new arrival expands it too.
The first day shows pencil sketches and an empty poster without sample history.

## Returning from a score

For a newly recorded day, dim the library and grow the painting for 400ms.
Draw its next stroke from 500 to 1350ms. Shrink back from 1700 to 2100ms,
then fill the rings over 900ms. A new poster entry arrives at 2950ms.
Taps and keys dismiss the animation and still perform their normal action.
Reduced motion skips directly to the result. Never show the reward over music.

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

## Device verification

Touch WebKit checks cover 1366×954, 1024×1292, 1194×760, 834×1120,
1133×670, 744×1059, 678×954, 375×954, 390×664 and 844×340. They cover
the responsive layout. A fixture PDF checks reader return and practice.

The following physical checks remain unverified on a 13-inch iPad.

- Find five pieces in Safari in both orientations and Split View. Repeat
  from the Home Screen and check VoiceOver navigation and readiness labels.
- Rotate while searching, viewing details and reading a score.
- Turn pages with a Bluetooth pedal. Confirm one practice for the day.
- Lock the device or close Safari after opening a score and verify persistence.
- Judge the brightness of the red poster at the piano in evening light.
