# Practiae — front-only, Google Drive storage

Live: **https://practiae.com** — a welcome page offering the demo, Google
Drive, or local storage. Practiae is a generalized practice-routine platform,
not a piano-specific app, even though the seed program is musical.

Single-page app, no build step, no framework, vanilla JS (ES modules).
Drive data lives in the user's own Google Drive, split into small files so a
save moves only what changed. The old Flask app remains a separate reference.

## Hosting

Cloudflare Pages deploys `main` to practiae.com and `www.practiae.com` with
no build command and the repository root as output. GitHub Pages also serves
the static files. Google sign-in works only on origins and redirect paths
registered on the OAuth client, so a new hostname needs that registration as
well as a check of the production-folder list in `js/config.js`.

## Run locally

```sh
node serve.mjs
# open http://localhost:8000
```

No Flask, no Python, no dependencies at all: the app is static files,
served by the zero-dependency Node script `serve.mjs` (Node 18+).
`npm start` does the same thing.

Local mode works immediately, no sign-in: data in `localStorage`, seeded
from `data/default_routine.json` (the 98-piece "Toutes les pièces" program
from the Flask app).

## Demo version (no sign-in, localStorage only)

`demo.html` — same UI, Drive controls hidden, no Google code loaded at
all. Data lives in `localStorage` under its own
`practiae-gdrive:demo` key base, split by schema version, so demo edits never
touch the real local data
or Drive. `index.html?demo=1` does the same thing.

## Google Drive mode

Choose **Google Drive** on the welcome page, or connect it from local mode. That signs in with a direct OAuth
redirect (`drive.file` scope only — the app can only see files it created)
and stores the document split into small files in a Drive folder named
`PractiaeDev` on localhost / `Practiae` on practiae.com: `settings.json`
at the root (schema version, program list, current program) and one
subfolder per program holding `program.json`, `pieces.json`,
`routine.json` and `day_to_day.json` (selected day, done marks, play
log). A v1 single `practiae.json` is migrated automatically on first
load and kept as `practiae.backup-v1.json`.

- Saves are debounced 2s after the last change, and only the parts that
  changed are uploaded — ticking a piece saves the tiny `day_to_day.json`,
  not the whole document.
- Before overwriting a part, its md5 is re-checked: if it changed in Drive
  since it was last read (another tab/device), identical content is
  adopted and only a genuinely different part is refused with a conflict
  instead of being overwritten.
- Drive is polled every 30s; parts that changed remotely are downloaded
  and the document is reloaded.
- The token lives in `sessionStorage` only. The account address is cached
  as a sign-in hint, never as an identity check.

### Offline and read-only

The installed app precaches its whole shell, and every Drive-confirmed
document is mirrored on the device. Losing the network or the Google session
— at startup or while the page is open — switches Drive mode to read-only
instead of falling back to different local data. Programs, days, search, and
filters remain browsable, the banner says when Drive last synced, and edits
are refused until recovery.

A change made just before its save failed is kept as a pending record. It
survives a reload and the full-page sign-in redirect; when Drive returns, the
app merges it per storage part against the live document and syncs the
result. Local and demo modes stay fully editable offline.

Default OAuth client id is DeLaClaw's. It works only if the current origin
is an authorised JavaScript origin on that client. If Google answers with
an origin error, create a Web OAuth client for Practiae in Google Cloud
Console (enable the Drive API, add the origin), and paste its client id in
Settings — or pass `?client_id=...`.

## What was ported from the Flask app (faithfully)

- Data model: Program (name, num_days, day_names, pieces, exclusion /
  inclusion groups, pinned routine) and Piece (title, composer, perc,
  tags, custom_days, notes, duration_min).
- Generation (`js/generate.js` ← `utils.py`): fixed day patterns first,
  least-loaded-day placement, lowest perc first, `k = round(perc × days / 100)`,
  exclusion / inclusion post-passes, tag distribution + tag colours,
  `Piece.__str__` display labels.
- One deliberate change: groups store piece **ids**, not ranks (Flask ranks
  break on reorder/delete). Flask rank groups are converted on import,
  and back to ranks at generation time.

## What is NOT ported (yet)

- Accounts, email confirmation, plans, Brevo — there is no server at all.
- Sharing a program with another user (DeLaClaw-style sharing would be the
  route for that, not in scope here).
- Infinity-day mode, checkpoints, PDF/Excel export, phone app — see
  `routine_render/ROADMAP.md`.
- The Flask app's htmx UI details (Tagify, Sortable tabs, floating add
  button). Tabs here are a plain list; pieces are edited inline
  (double-click, Enter saves, Esc/blur cancels).

## Tests

```sh
node tests/tests.js   # generation invariants (counts, fixed days, groups, tags) + store import
# with the server running (node serve.mjs):
node tests/browser-smoke.mjs   # headless Chromium, including a fake Drive and offline recovery
node tests/fuzz.mjs 12 150     # seeded interaction fuzz; add --mobile or --local as needed
```

Chromium checks do not verify iOS standalone behaviour; that needs a live
phone test.

## Files

- `index.html` — welcome page: SVG logo, demo vs Drive choice, live stats
  + tag chart generated from the seed program
- `app.html`, `demo.html`, `style.css` — the app + theme (dark/light via
  CSS variables); demo is the same app with Drive hidden, no sign-in
- `serve.mjs` — zero-dependency Node static server for local dev (no Flask, no Python)
- `logo.svg` — the original Practiae logo (purple grid + checkmarks),
  reused from the Flask app's favicon; also the favicon for all pages
- `icons/brand/googledrive.svg` — Google Drive brand logo (thesvg, via DeLaClaw)
- `js/icons.js` — Lucide icons (embedded path data, same source as DeLaClaw)
- `js/chart.js` — tag distribution chart (vertical stacked bars, Pieces /
  Duration toggle, ported from the Flask app)
- `js/welcome.js` — welcome page: live stats + chart from the seed
- `ATTRIBUTIONS.md` — third-party sources (DM Sans, Lucide, Google Identity, thesvg)

## Ported from the Flask app

- **Routine highlighting**: hovering a routine cell highlights the same
  piece across all days (blue); pieces it must never share a day with
  (warm) and pieces it must share days with (green), from the program's
  exclusion / inclusion groups. Click pins the highlight (touch has no
  hover); Esc clears it.
- **Tag chart**: vertical stacked bars per day with a Pieces / Duration
  toggle and hover tooltips. Totals show pieces (or minutes), never the
  sum of tag occurrences.
- **Tag short names**: each tag can carry the short name it shows as a
  `[chip]` on routine pieces (empty hides it), edited beside its name and
  colour in the tag panel and applied to the pinned routine immediately.
- **Navigation**: the program list in the sidebar is the port of the
  Flask program tabs (switch, rename, duplicate, delete, add).

## Mobile (≤800px) — a different layout, same data
Desktop keeps the dense tables. On a phone the app swaps in:
- **piece cards** instead of the 9-column table (big title, full-width slider,
  tap-to-edit — no double-click on touch — actions in one thumb row);
- **a day-by-day routine view** instead of the 8-column grid (day chips +
  prev/next, one day's list at a time);
- **a sticky Generate bar** at the bottom, with a live piece count, so the
  action is always in reach while scrolling through 98 pieces;
- **search** (title/composer/tags), programs as a horizontal chip row,
  tag filters as tap-sized pills, 44px minimum touch targets.
Cards and table render from the same data and share the same `data-action`
handlers, so one delegated handler serves both.
- `js/app.js` — UI, one document-level click handler (`data-action`)
- `js/generate.js` — routine generation (pure, tested)
- `js/store.js` — document model, normalisation, Flask import
- `js/config.js` — client id, Drive folder naming, scope
- `js/adapters/local.js` — localStorage
- `js/adapters/drive.js` — redirect sign-in, silent renewal, split Drive storage, offline mirror and pending saves
- `js/parts.js` — the document's storage parts, with settings as the commit point
- `AGENTS.md` — the operating manual and invariants for coding agents
- `data/default_routine.json` — seed program, copied from the Flask app
