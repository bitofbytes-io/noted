# Green library: build plan

Status: design approved by the product owner on 2026-12-26. Nothing here is built yet.

This brings back the cream and forest-green look Noted had before Moonrise and
Recital, tuned so that music is quicker to find and add. It replaces the Recital
library screen, removes practice tracking, and lets PDFs run past 10 pages.

![The library on an upright 13-inch iPad](mockups/library-portrait.png)

## Start here

1. Read `AGENTS.md`, then this plan, then look through `mockups/`.
2. Open `prototype/index.html` in a browser and resize it. Search, favorites, the
   letters and the Add screens work. The library is made up, and there is no reader.
3. This folder starts out uncommitted. Commit it, and only it, before making a new
   worktree, or the worktree will not contain it.
4. Run `npm ci` in `web/`. The owner's `node_modules` is behind `package.json`.
5. **Every merge to `main` deploys to production.** Each step below must be good
   enough to use by itself.

Where the prototype and this plan differ, follow the plan. The prototype is
throwaway code: copy its values and rules, not its structure.

The old green app is the last commit before Moonrise, `300e6a8^`. Read it with, for
example, `git show '300e6a8^:web/src/styles.scss'`. Use it as a reference. **Do not
revert commits or check its files out over the current ones**, because later work
must stay (see [Keep](#keep)).

## What matters, in order

1. **Finding a piece.** Search is always on screen, and one tap on a title opens the score.
2. **Adding a piece.** A good PDF takes three decisions: pick it, check its name, save.
3. **Playing it.** The score fills the iPad and nothing gets in the way.

**The iPad comes first**, in Safari, with touch. Phones must work. Desktop is last.

What the owner has said, and what follows from it:

- Recital "went a little too far to the practicing and keeping track of that". They then
  asked to remove practice from the plan altogether: nothing shown, and nothing recorded.
- Getting music in is a priority, so a long PDF must go in whole.
- They want "simple sleek designs", but three barer mockups were too plain. Do not add
  panels, cards, covers or decoration, and do not strip this design down further.
- Each composer appears once, with their pieces beside the name.
- No page counts in the library list. They were in the mockup and the owner had them
  removed.
- The icon must match the new design.

## Decisions

The first two rows are the owner's own decisions. The others are defaults: build them unless
the owner says otherwise.

| Question | Answer |
| --- | --- |
| Practice tracking | Remove it, including the recording. See [Removing practice](#removing-practice). |
| PDFs longer than 10 pages | Support them, up to 200 pages. See [Long PDFs](#long-pdfs). |
| Practice days already saved | Leave the table in the database, unused. Deleting it cannot be undone, so do that only if the owner asks. |
| Learning, Playing, Shelved | Leave the interface. Saved values stay in the database. Shelved pieces show in the list like any other. |
| Sorting by title or last played | Leave the interface. Composers is the only order, and Recent covers what you just played. |

## The library

### Header

| Space | Layout |
| --- | --- |
| At least 700px wide and 1000px tall | Masthead (Noted, account, Add piece), then the large "Library" title, then search and Favorites. See `library-portrait.png`. |
| At least 760px wide, under 1000px tall | One line: Noted, search, Favorites, account, Add piece. No title. See `library-landscape.png`. |
| Anything else | Masthead, then search and Favorites. No title. See `split-view.png` and `library-phone.png`. |

- The header stays put and the list scrolls beneath it, as now.
- Keep one `h1` reading "Library" at every size. Hide it visually where the title is not shown.
- **Add piece** is the only solid green button.
- The account button shows the display name, shortened with an ellipsis, and opens the
  existing account dialog. Keep the Dev marker in development.
- Below 560px wide, Favorites becomes a heart button with the same accessible name.
- Do not focus search on opening: the on-screen keyboard would cover the list.

### List, top to bottom

1. **Not finished**, only when there are drafts. Newest first, one row each, with
   "Finish it". See `ipad-11-portrait.png`. PDFs sent from Safari with Send to Noted
   arrive as drafts, so the library has to show them.
2. **Recent**: the three most recently opened pieces that have a PDF. Hidden when there are none.
3. **Composers**, by surname. "Composer unknown" goes last. Titles sort numerically
   within a composer, so Invention No. 4 comes before No. 13.

Each row has the title, then the opus or, without one, the key. Then come a heart that
toggles Favorite and a pencil that opens the existing Edit details dialog. The rest of
the row opens the score.

- A piece without a PDF says "No PDF yet" and opens Edit details instead.
- Long titles wrap. Nothing is cut off except the account name.
- Rows are at least 56px tall. The heart and pencil are 44px targets.
- Below 560px wide, the composer sits above their pieces, the opus goes under the title,
  and Recent scrolls sideways.

**Composer names.** Show the surname alone, such as "Chopin", when only one saved spelling
in the library has that surname. Otherwise show the full saved spelling, so C. P. E. Bach
and J. S. Bach stay apart. While searching, also show the full spelling when the match is
in the first names. Use the existing `composerSurname`. Never merge spellings automatically.

**Letters.** One per surname initial, shown for more than 24 pieces, and hidden while
searching or showing favorites. Tap or drag to jump. The letter for the top of the list is
filled green and follows scrolling. Hide the strip when there is under 22px for each letter.

### Search and favorites

- Keep today's matching, ranking, green underlining, keyboard behavior and Similar matches.
  Results stay grouped by composer, in order of each composer's best match, and Enter opens
  the top match. Search covers every
  piece, or only favorites when that toggle is on.
- When a piece matched through another name, show that name in place of the opus.
- After the results, always offer **Look for "…" on IMSLP**. It starts a new draft on the
  IMSLP choice with the search filled in. Wait for Enter or an edit before searching IMSLP.
- Nothing found: "Nothing in your library matches.", then Similar matches, then the IMSLP line.
- **Favorites** is a toggle and combines with search. Hide Not finished and Recent while either is on.
- An empty library says "Your library is empty" and offers Add a piece.

### Address

- Keep `?q=` and `?show=favorites`, so coming back from a score restores the search,
  favorites and list position.
- Ignore any other `show`, and any `sort`, in old links and drop them from the address.
- A bare address always opens the whole library. Stop reading and saving the remembered
  filter and sort in the web app. Leave the API and columns alone.

## Adding music

![Adding a piece](mockups/add.png)

### Choose

| Row | Behavior |
| --- | --- |
| Photograph your book | Opens the photo input for JPEG and PNG, several at once, without `capture`. iPadOS and iOS should then offer both the camera and the photo library. **Check this on a real iPhone and iPad.** If the camera is not offered, keep separate Take a photo and Choose photos buttons. |
| Choose a PDF | Opens the PDF input. |
| Find it on IMSLP | Opens the existing IMSLP panel in place. |

- PDFs and photos can be dropped anywhere on this screen. Today only the IMSLP panel takes drops.
- **Not finished yet** lists the other drafts. "Finish it" resumes one.
- Keep "Add details without a PDF" as a quiet link, for new pieces only.
- Remove the numbered steps, the instructions and the line of limits. Show a limit only when it is hit.

### Which screen comes next

Use one function for uploads, for opening a draft and for the source screen's Continue:

| Draft | Next screen |
| --- | --- |
| Has no pages | Choose |
| Belongs to an existing piece (Edit or replace PDF) | Pages |
| Has any photo | Pages, because edges and straightening are set by hand |
| Had pages left out by a limit | Pages, with a message saying so |
| New piece, PDF only, any length up to 200 pages | What is it? |

Files added from the Pages screen stay on Pages. After an IMSLP download is added, go to
"What is it?" and show the existing "check it is an edition of the chosen work" note there.

The earlier mockup said Noted straightens photos for you. It does not, so that wording is gone.

### Name and save

![Checking the title and composer](mockups/name.png)

- Left: the first page, the page count and **Edit pages**, which opens the existing Pages
  screen. The count stays here so people can check that every page arrived.
- Right: Title, Composer, Favorite, More details, then the buttons. On a phone the form comes first.
- Composer uses the existing `app-composer-field`, which suggests saved spellings. That keeps
  one composer from splitting into two.
- **More details** is closed at first and holds source link, listening link and notes.
- **Save and play** opens the score. **Just save** goes back to the library, scrolled to the
  new piece, with its row tinted for a moment.
- For an existing piece, the heading is "Save your changes".
- Keep the "Already in your library" screen for duplicate PDFs, after either button.

### Leaving

| Situation | Top-right button | What it does |
| --- | --- | --- |
| Nothing added or typed | Cancel | Deletes the empty draft, then goes to the library |
| Anything added or typed | Finish later | Saves the draft, as "Save draft & close" does now |

- **Discard** sits below the save buttons and in the Pages footer, and still asks first.
- Leaving with the browser's Back button can still strand an empty draft. Do not list drafts
  that have no files, title or composer.
- A draft's second line is "3 photos", "4 pages" or, for a chosen IMSLP work with no file yet,
  "No pages yet". Without a title it is "Untitled score".

## Playing

Keep the reader's layout, modes, gestures, pedal support, saved position, wake lock and
metronome as they are. Change only:

- Green back to `#1e4d3b`. The reader has its own color overrides in `:host`; remove those that
  repeat the shared values.
- Title 17px, composer 14px and page counter 15px, so they can be read from the bench.

## The look

Start from the current `styles.scss` and change its values. Rename tokens as you go: `--red`
and `--red-text` become `--green`, and `--subtle` becomes `--green-soft`. Danger stays red.

| Token | Value |
| --- | --- |
| `--paper`, `--paper-raised` | `#f6f1e7`, `#fcfaf4` |
| `--ink`, `--ink-muted` | `#1a1a1a`, `#6e6759` |
| `--ink-faint` | `#736b5c`. The old `#948c7c` was too pale for small text (2.96:1). |
| `--line`, `--line-strong` | `#ddd6c6`, `#b9b09e` |
| `--green`, `--green-dark`, `--green-soft` | `#1e4d3b`, `#163b2d`, `#e7ede6` |
| `--danger`, `--danger-soft` | `#a63a2e`, `#f5e4e0` |
| Focus outline | 3px solid `--green`, 2px offset. White on dark and green surfaces. |

| Item | Value |
| --- | --- |
| Font | Inter variable, self-hosted, already a dependency. Remove Archivo. |
| Body, line height | 16px, 1.5 |
| "Library" title | `clamp(42px, 6.7vw, 68px)`, weight 550, line height 1 |
| Add and naming headings | `clamp(34px, 4.7vw, 48px)`, weight 600 |
| Row title | 20px, weight 600 (19px below 560px) |
| Composer | 19px, weight 600 (17px below 700px) |
| Opus, key | 15px, `--ink-muted` |
| Search text | 22px (20px where the large title is hidden) |
| Page width | 1100px at most, centered. Side padding `clamp(16px, 4.7vw, 48px)` or the safe area, whichever is larger. |
| Composer column | 176px (128px below 700px) |
| Shape | Square corners. Only Add piece, Favorites and Save and play are pills. |

Sentence case, no letter spacing, no shadows. Put hover colors inside `@media (hover: hover)`,
because otherwise they stick after a tap on iPad.

Apply the look to sign-in, Prepare, Composers, the dialogs and the icon in the same release, so
the app never looks half red and half green.

## The icon

![The icon at Home Screen and tab sizes](mockups/icon.png)

A forest-green tile with a cream N, the same pairing as the Add button. The source is
`icon/noted-icon.svg`. It replaces the red Recital rings everywhere.

| Output | Crop of the 64×64 source |
| --- | --- |
| Browser tabs: SVG, 32px PNG, ICO (16, 32, 48) | `viewBox="7 7 50 50"`, so the N stays readable at 16px |
| Home Screen: 152, 167, 180px, and 192px | The whole square, which leaves room for the device's rounded mask |

- Save the source as `web/public/noted-icon.svg`. Update `scripts/generate-icons.py` to read it,
  use the two crops and write version `v6`. Do not reuse v3, v4 or v5: browsers cache icons by name.
- Keep the tile opaque with square corners. The device rounds it.
- Regenerate the unversioned `favicon.svg`, `favicon.ico` and `apple-touch-icon.png` too.
- Point `web/src/index.html` and the sign-in mark in `web/src/app/app.html` at v6, and set
  `theme-color` to `#f6f1e7`.
- Delete the v5 files and `recital.svg`, and rewrite `docs/design/app-icons.md`.
- An iPad Home Screen shortcut keeps its old icon until it is removed and added again. Tell the owner.

## Removing practice

Do this in two releases. A Noted page left open on the iPad keeps running the old code until it is
reloaded, and that code expects the practice fields in the library list.

**With step 1, in the web app:**

- Remove the poster, rings, paintings, reward, details sheet, and mark and undo.
- Remove the recording: `PracticeService.opened` and `take`, the reader's `leavePractice` and
  `scoreShown` hook, and `recordPractice` and `undoPractice` in `api.service.ts`.
- Remove `practiceCount` and `practiceDays` from `models.ts`, and `reader/practice.spec.ts`.
- **Keep `readerSaved`.** It lives in `PracticeService` but has nothing to do with practice. Move it to
  a small service with a fitting name.
- Keep the reader saving its state on leaving. That is what puts a piece in Recent.

**With step 4, in the API, once step 1 is live:**

- Remove `practices.go` in `internal/app` and `internal/httpapi`, its two routes, and `SetPractice` in
  the backend interface and test fake.
- Remove `practiceCount` and `practiceDays` from the library list, its query and `types.go`.
- Remove `practicedOn` from the JSON and CSV export. Leave `schemaVersion` at 1: that field was added
  without changing it.
- Remove the practice tests. Keep the parts that check something else, such as ownership.

**Leave alone:** the `piece_practices` table and its rows, migrations 15 to 17, and `pieces.appearance`
with its route. Add no migration.

## Long PDFs

Today a draft holds 10 pages. A 14-page sonata loses its last four, and a saved score over 10 pages
cannot be edited or replaced. The limit protects memory while pages are redrawn, but most PDFs are
never redrawn, so split it in two:

| Limit | Value | Counts |
| --- | --- | --- |
| Pages in a score | 200 | Every page |
| Reworked pages | 10 | Photos, and PDF pages with any adjustment other than a quarter turn |

Moving, removing and quarter-turning PDF pages only copies them, so those work at any length.

**API** (`internal/app`)

- `imports.go`: `MaxPreparedPages` becomes 200. Add `MaxReworkedPages = 10`. Reword `ErrTooManyPages`,
  which still applies above 200.
- `import_validation.go`: `validateManifest` checks both limits. A PDF page counts as reworked when it has
  an angle, crop, margins, position, output size, fitted edges, or a scale other than 0 or 1. This must
  match `needsGeometry` in `processing-algorithms.ts`. Test both against the same cases.
- `imports_sources.go`: PDF pages fill up to 200. A photo is added only while under 10 reworked pages.
- Nothing changes in the database, the 50 MiB default file limit or the 200 MiB draft limit.

**Web app** (`web/src/app`)

- `models.ts`: mirror both limits. The page range and the Edit details message then follow the new one.
- `processing-build.ts`: **copy all of a PDF's untouched pages in one `copyPages` call.** It copies one page
  per call today, which repeats shared fonts on every page. In a test with one shared 300 KB font, 200
  pages grew from 0.3 MB to 57 MB, and stayed at 0.3 MB when copied together. Without this, turning one
  page of a long typeset score can push it over the file limit. Handle a page that appears twice.
- An unedited PDF already saves its original bytes. Keep that path, and test it at 60 pages.
- `prepare-page-edits.ts` and the edge handles: refuse an 11th reworked page **before** changing the draft,
  or every autosave after it will be rejected. Say "You can adjust up to 10 pages in one score. Moving,
  removing and turning pages has no limit."
- `prepare-transfer.ts`: say which limit was hit. "This PDF has 240 pages. Noted took the first 200. Use
  Choose source pages to pick others." or "A score can hold 10 photos, so some were not added."

Check the time to the first page in the reader. `PdfDocument.load` reads the size of every page before
showing any, and PDFs over 8 MiB load in pieces, so a long scan could open slowly. If a 60-page scan
takes over 3 seconds on the owner's iPad, show the first page before the other sizes are read, and keep
the saved position correct.

Rolling back is safe for reading. The older version would open long scores but refuse to edit them, and
could not save an unfinished draft of over 10 pages.

## Keep

Later commits improved these. A straight revert would lose them.

- PDF loading without extra range requests, and fewer session writes (#217).
- `readerSaved`, moved out of `PracticeService`. It makes a piece appear in Recent as soon as you leave the
  score, even when the list loads first.
- Restoring the list position after closing a score (`LibraryPosition`).
- Grouping by composer in best-match order (`recital/groups.ts`), and numeric title order.
- Safe-area padding, hover only on devices that hover, and 44px notice buttons.
- The link to Browse composers in the account dialog.
- Migrations 15 to 17. Never roll them back: undoing 16 deletes the saved practice days.

## Where the code goes

Paths are under `web/src/app/` unless they start with `web/`, `scripts/` or `docs/`.

| Area | Files |
| --- | --- |
| Shared look | `web/src/styles.scss`, `web/src/index.html`, `web/package.json` and its lock file, `app.html`, `app.scss` |
| Library screen | `features/library/library.component.*`, `library-toolbar.component.*`, `library-list-item.component.*`, `library-account.component.scss` |
| Library state | `library.store.ts`: remove readiness, midnight refresh, practice, status changes and preferences. `library.utils.ts`: simplify the address helpers, and rename `recitalFilter` and `recitalSort` or remove them. |
| Grouping | Move `recital/groups.ts` to `features/library/groups.ts`, composers only. Delete the rest of `recital/`. |
| Edit details | In `library.component.html`: remove Status, and add a Listen link beside the listening URL when one is saved. It replaces the one in the details sheet. |
| Adding | `features/prepare/`: `prepare.component.*`, `prepare.store.ts` (`load`, `continue`, `close`, the next-screen rule, `q` from the address), `prepare-transfer.ts` (`uploadFiles`, and `save` with or without opening), `prepare-source.component.*`, `prepare-details.component.*`, `prepare-file-inputs.component.html`, `prepare-imslp.*` |
| Colors only | The other `prepare-*.scss` files, `features/composers/*`, `features/suggestions/suggestions.component.ts` |
| Reader | `features/reader/reader.component.scss`, and `reader.component.ts` and `reader-renderer.ts` to remove the practice hook |
| Long PDFs | The files named in [Long PDFs](#long-pdfs) |
| Practice in the API | `internal/app/practices.go`, `pieces_list.go`, `types.go`, `export.go`, and `internal/httpapi/practices.go`, `router.go` |
| Icon | `scripts/generate-icons.py`, `web/public/` |

Easy to get wrong:

- `library-dom.ts` finds rows by `.results .piece-row .open-piece`. Update it with the markup, or
  the arrow keys and Enter stop working without an error.
- `persistEditor()` sends only changed fields, so removing Status from the form leaves saved
  statuses alone. Keep it that way, and test it.
- `beginImport()` creates the draft before Prepare opens. Do not list that new draft under
  "Not finished yet" on its own Add screen.
- Open the photo and PDF pickers directly from the tap. Safari blocks them after an `await`.

## Steps

Each step is one pull request. Track them in Linear (BOB team).

### 1. The look, the icon and the library

Everything in [The library](#the-library), [Playing](#playing), [The look](#the-look),
[The icon](#the-icon) and the web app part of [Removing practice](#removing-practice). Prepare changes color here but keeps its
current steps. The IMSLP line in search also belongs here, with `q` passed to Prepare.

Done when:

- It matches the mockups at every size in [Sizes](#sizes), with no sideways page scrolling.
- `git grep -niE "recital|archivo|--red|--subtle" web scripts` finds nothing, apart from the lock file
  if another package needs it.
- No practice, ring, painting or status wording appears anywhere, including screen reader labels.
- Opening, playing and leaving a score sends no practice request.
- A database copy with practice days, shelved pieces and saved filters opens with every piece
  listed. Editing a shelved piece's title leaves it shelved.
- Old links with `show=learning`, `show=shelved` or `sort=recent` open the whole library.
- Leaving a score restores the search, favorites and list position, and puts that piece first in Recent.
- With 100 pieces, typing feels immediate and the letters jump to the right place.
- It works by keyboard and VoiceOver.
- The tab icon is readable at 16px in light and dark browsers.
- **The owner has tried it on their own iPad, both ways round, before it merges.**

### 2. Long PDFs

Everything in [Long PDFs](#long-pdfs). It works with the current Prepare screens, so it does not wait
for step 3.

Done when:

- A 14-page and a 60-page PDF save whole, byte for byte the same as the original, and play in page and
  scroll mode.
- A 60-page score can have one page removed, one turned and one straightened, and its file does not balloon.
- A saved score of 11 to 200 pages can be edited and have its PDF replaced.
- A long PDF sent with Send to Noted arrives whole.
- Tests cover 10, 11, 200 and 201 pages, 10 and 11 photos, and 10 and 11 reworked pages, in the API and
  the web app.
- Existing drafts and scores behave as before.
- The 60-page score opens and scrolls smoothly on the owner's iPad, without the page reloading.

### 3. Adding

Everything in [Adding music](#adding-music).

Done when:

- A new PDF of up to 200 pages goes from the library to playing in four taps: Add piece,
  Choose a PDF, the file, Save and play.
- Photos always stop at Pages first.
- No page is ever left out without saying so.
- Tests cover every row of the next-screen table, both save buttons, duplicates, Cancel, Finish
  later, Discard, and replacing the PDF of an existing piece.
- Tapping Add piece and then Cancel leaves no draft behind.
- A PDF sent with Send to Noted shows in the library and can be finished from there.
- Dropping PDFs and photos works, and other files explain why they were refused.

### 4. Practice API and documents

The API part of [Removing practice](#removing-practice), after step 1 has been live long enough for the
owner to have reopened Noted on each device. The document changes can go in earlier, with the behavior
they describe.

- `docs/product/requirements.md`: rewrite BND-019, BND-030, BND-035, BND-036, the Prepare sections and the
  page limits. Remove BND-044 to BND-046, and say that saved practice days stay in the database, unused.
- `docs/design/visual-direction.md` and `design-tokens.md`: replace Recital with this design.
- `AGENTS.md`: replace the Recital bullet, and add practice tracking to the list of things out of scope.
- `README.md`: remove "Recital library" and the practice fields under "Library export".

Done when:

- `git grep -niE "practic(e|ed)" internal web/src` finds only ordinary uses of the word.
- The export opens, and its other columns are unchanged and in the same order.
- `piece_practices` has the same number of rows before and after the release.

## Sizes

| Device | Size | Image |
| --- | --- | --- |
| 13-inch iPad, portrait | 1024×1292 | `library-portrait.png` |
| 13-inch iPad, landscape | 1366×954 | `library-landscape.png`, `search.png` |
| 11-inch iPad, portrait | 834×1120 | `ipad-11-portrait.png` |
| 11-inch iPad, landscape | 1194×760 | Same layout as 13-inch landscape |
| iPad mini, portrait | 744×1059 | Same layout as 11-inch portrait |
| Split View, half and third | 678×954, 375×954 | `split-view.png`. A third looks like a phone. |
| iPhone, portrait | 390×664 | `library-phone.png`, `name-phone.png` |
| iPhone, landscape | 844×340 | `phone-landscape.png` |

The images come from desktop Chrome at these sizes, not from real devices. Rotating or changing
Split View must keep the search, list position and any open dialog. Use `100dvh`, not `100vh`.

## Checks

For every step, run `make test`, `make lint` and `make build`. Steps 2, 3 and 4 change
score intake or the API, so they also need `make test-integration` and `make test-migrations`.

The library specs for sorting, filters, preferences and addresses, and `recital.spec.ts`, test
behavior that is going away. Rewrite them for the new rules. Do not delete their coverage of
grouping, ranking, favorites, drafts and coming back from a score.

Record these separately on a real 13-inch iPad:

- Find and open five known pieces, both ways round.
- Add a PDF of over 10 pages from Files, one from IMSLP, one with Send to Noted, and two photographed pages.
- Play through a piece with the Bluetooth pedal.
- Open Noted from the Home Screen, with the new icon.
- Read the list from the piano bench in evening light.

## In this folder

| Path | What it is |
| --- | --- |
| `mockups/` | The approved design at each size, the Add screens and the icon |
| `prototype/index.html` | The library and Add screens, resizable. Add `?q=prel`, `?fav` or `?draft` to the address to see those states. |
| `icon/noted-icon.svg` | The icon source |

The prototype loads Inter from Google Fonts. The app must not: it hosts its own. The page in
`name.png` is a drawn placeholder, not a score.
