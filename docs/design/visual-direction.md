# Noted visual direction

Design for a pianist reading across a music stand. The cream page, dark ink
and forest-green actions carry through sign-in, the library, Prepare,
Composers and dialogs. Use the [design tokens](design-tokens.md) and
[approved mockups](green/mockups/) for layout and type.

## Library

Keep search, Favorites, Add piece and the account button above the scrolling
list. Add piece is the only solid green button in this header. Leave search
unfocused on arrival so the keyboard stays closed. Account opens the existing
dialog with Browse composers. Show the Dev marker in development.

| Viewport in CSS pixels | Header |
| --- | --- |
| At least 700 wide and 1000 tall | Masthead, large Library heading, then search and Favorites |
| At least 760 wide and under 1000 tall | One line with Noted, search, Favorites, account and Add piece |
| Other sizes | Masthead, then search and Favorites |

Keep a single accessible Library heading even when visually hidden. Below
560px show Favorites as a heart with its accessible name. Only the account
name may truncate.

Show unfinished drafts first, with a short description and Finish it.
Recent shows up to three scores with PDFs, ordered by the latest reader
save. On phones the tiles scroll sideways. Omit empty sections and hide
both sections during search or while filtering favorites.

Group the full list by composer surname, with unknown composers last. Use
the surname alone unless spellings would collide or the search matched a
given name. Within each composer, sort titles numerically. For more than
24 pieces, offer a letter strip when there is room. Tap or drag to jump.
Mark the current initial in green as the list scrolls. Hide the strip
during search or while filtering favorites.

Each row shows the title and an opus or key. On phones put the composer
above the group and the supporting text below the title. The heart toggles
Favorite and the pencil opens Edit details. The rest opens the score.
A piece marked “No PDF yet” opens Edit details. Put Listen beside the saved
listening URL inside that dialog.

Underline matches in green and show a matching alias in place of the opus
or key. Order composer groups by their strongest match. Arrow keys move
through displayed rows and Enter opens the best match. If there are no
exact results, say “Nothing in your library matches.” Show Similar matches
when available and offer an IMSLP search after the results. Returning from
a score restores search, Favorites and the visible list position.

## Adding music

Give each source one large row with an icon and brief explanation. Offer
photographs, PDF files and IMSLP. Allow drops across the screen. Keep
Add details without a PDF quiet. Show limits when reached.

New PDFs normally go straight to “What is it?”. Photos, existing pieces
with pages and incomplete selections go through Pages. On the naming
screen place the first page, page count and Edit pages on the left. On
the right place Title, Composer, Favorite, collapsed More details and
the save actions. Below 700px put the form first. Use “Save your changes”
for an existing piece.

Save and play opens the reader. Just save scrolls to the row and tints it
briefly. If a duplicate is found, show both saved copies before leaving.
Use Cancel for empty drafts and Finish later for work in progress.
Keep Discard separate and ask for confirmation.

## Reader

- The reader is an immersive `100dvh` route with a dark neutral surround and a
  white PDF page. The actual score is the visual asset.
- A safe-area-aware top bar holds back, title/composer, and page position.
- The top bar and compact dark toolbar auto-hide after three seconds of true
  inactivity. Score taps and genuine fine-pointer movement then reveal only a
  circular, 44px-minimum controls bubble above the lower-right safe area.
  Activating the bubble opens both bars. Activity inside them resets the hide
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

## Device verification

Use the [viewport matrix](green/PLAN.md#sizes) for Chromium and touch WebKit.
Check rotation and Split View with a search, a scrolled list and an open
dialog. Keep the viewport free of sideways scrolling. Reader controls may
wrap and must stay reachable above the safe area.

Record physical checks separately on a 13-inch iPad.

- Find and open five known pieces in both orientations. Check VoiceOver,
  the Home Screen icon and legibility from the bench in evening light.
- Add a PDF longer than ten pages from Files, an IMSLP download, a shared
  PDF through Send to Noted and two photographed pages. Check the camera
  and photo library choices on iPhone and iPad.
- Turn pages with a Bluetooth pedal. Leave the score, check Recent and
  reopen it to verify the saved position.
