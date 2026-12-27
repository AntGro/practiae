# AGENTS.md — Practiae Operating Manual

Practiae is a generalized practice-routine platform: pieces, frequencies or
gaps, tags, groups, and a generated routine. It is not piano-specific, even
though the seed program is musical. The app is front-only — vanilla
JavaScript ES modules, no framework, and no build step — and it stores data
in the user's Google Drive, in local storage, or in an isolated demo store.

Read the comments at the top of the module you are about to change. They carry
the local invariants and the bugs that produced them, and they are more
precise than any summary here. `docs/gap-scheduling.md` specifies gap mode.

## Architecture

- `js/app.js` owns the UI and one document-level `data-action` handler.
  Business logic talks to a storage adapter, never directly to Drive or to
  storage keys.
- `js/store.js` owns the document model and normalisation. The in-memory
  document is always `{ schema_version, programs[], current_program_id }`.
- `js/parts.js` splits that document for persistence. `settings.json` is the
  commit point and is written last; each program has `program.json`,
  `pieces.json`, `routine.json`, and `day_to_day.json`. Adapters write only
  changed parts, while JSON import and export stay one assembled file.
- `js/adapters/drive.js` and `js/adapters/local.js` implement the same
  load/save/flush/delete/destroy/status surface. Demo mode is the local
  adapter under a different key base, so demo data cannot touch real data.
- `js/generate.js` and `js/optimize.js` build frequency routines;
  `js/session.js` builds gap sessions. Keep them pure where they already are,
  because the Node suite tests their invariants directly.
- `app.html` and `demo.html` duplicate the app markup. A static UI change
  normally belongs in both, and the smoke suite should cover the surface
  that changed.

## Data invariants

- App version and data version are separate tracks. `VERSION` drives
  `js/version.js` and the service-worker cache; `SCHEMA_VERSION` in
  `js/config.js` describes the data format. Every schema bump needs a local
  key-generation migration in `js/adapters/local.js`, and the fuzz state
  reader's hardcoded key generation must move with it.
- `normaliseDoc` repairs and sanitises on load. Do not add a second
  normalisation path in an adapter or a view.
- Fixed custom days are authoritative for frequency. `setCustomDays()` is the
  single path that sets or clears them and derives `perc` from their count;
  generation also applies the invariant defensively, so stale data cannot
  resurrect a contradictory slider value.
- Pinned routine labels are generation snapshots. Later title edits do not
  rewrite label text. Tag edits are the exception: a tag's name, colour and
  short name (`tag_short_names`, the `[chip]` it shows in the routine;
  presence is an override, `''` hides it, chapter/module and Répertoire
  keep their historical defaults) apply at once — the save rewrites pinned
  labels and done keys by old-to-new label pairs, skipping ambiguous ones,
  and chips and colours resolve live at render.
- `selected_day` and the current program are document state and sync through
  Drive. Theme, language, table versus day-by-day view, and collapsed panels
  are per-device preferences and stay out of the document.
- Frequency ticks live on the pinned routine, and gap ticks live in the play
  log. Regeneration, unpinning, and mode conversion clear the relevant ticks
  deliberately; do not preserve them by accident.

## Google Drive

- The scope is `drive.file` only. That scope can still see other apps' files
  created under the shared OAuth client, so every listing is filtered to the
  Practiae subtree before anything is read or touched.
- Sign-in is a direct OAuth redirect with a fail-closed state check. Google
  Identity Services is used only for silent renewal. A renewal invalidated by
  sign-out must settle and must not fall through to the interactive redirect.
- Saves are debounced and serialised. Upload responses may omit
  `md5Checksum`, so the adapter re-reads it; trusting the response once made
  every second save conflict with the app's own first save. Identical remote
  content is adopted, and only genuine divergence is a conflict.
- A legacy single-file account migrates automatically, with settings written
  last and the old file kept as `practiae.backup-v1.json`. If migration fails,
  that session stays on the legacy path and the next load retries.
- Production hostnames use the `Practiae/` folder and other hosts use
  `PractiaeDev/`. Check `js/config.js` before adding a hostname, because the
  wrong answer points a real user at development data.

## Offline and read-only

The service worker precaches the whole app shell, and Google requests are
never intercepted. In Drive mode, every Drive-confirmed document is mirrored
to local storage. Local and demo modes remain fully editable offline because
their data already lives in the browser.

Read-only mode has two reasons, and the banner must not confuse them: the
network is unreachable, or the Google session expired. It engages on a cold
start or reload, and it also engages in place when the browser goes offline,
a save or exit flush cannot reach Drive, Drive answers 401, silent renewal
cannot produce a token, or two consecutive polls cannot reach the network.
One failed poll may be a blip; a Drive 500 or a conflict is not read-only.

- Editing is refused at the mutation funnels, before generation touches the
  selected day, and for drag reorder, sliders, inline editing, and JSON
  import. The adapter refuses saves and flushes as a second line. A new
  mutation path must go through the same guard and gain a smoke check.
- Browsing still works. Day navigation, search, filters, view switches, and
  program switching are view state while read-only, so they never change the
  cached document. On recovery, the program the user is viewing becomes the
  synced current program.
- A change made just before the network or session died is kept as a pending
  record: the failed document plus the last confirmed base. It survives a
  reload and the full-page sign-in redirect. Every live entry point goes
  through `recoverLive()`, which loads Drive first and merges per storage
  part — pending-only parts are kept, Drive-only parts are adopted, and Drive
  wins a part both sides changed.
- Recovery comes from the online event, the 30-second poll probe, or Retry.
  Retry forces interactive sign-in and bypasses the cached fallback, because
  an ordinary load prefers cached data over navigating away.
- Sign-out, Delete my data, and a live Drive account with no Practiae data
  clear the mirror and the pending record together. The cached email remains
  only as a sign-in hint after ordinary sign-out.
- The mirror is deliberately not bound to an account. One person per browser
  profile is the owner's settled decision, so do not reintroduce account
  isolation as an open problem. Practiae also keeps one small document in
  local storage rather than copying DeLaClaw's IndexedDB table cache; the app
  requests persistent storage at boot instead.

## UI rules

- All user-visible strings go through `t()` in `js/prefs.js`, with English,
  French, and Spanish together. The Node suite fails on a missing translation.
- Use Lucide icons through `js/icons.js`, never emoji in the interface. Reuse
  the existing CSS variables and components, and check both themes.
- Escape every user field interpolated into HTML with `esc()`. Do not add
  inline `onclick` handlers; the content security policy blocks them and the
  delegated handler already owns clicks.
- Inline edits save only on Enter, Tab, or an explicit Save. Tab commits and
  opens the next editable field (title, composer, duration, next piece);
  blur and Escape cancel.
- Never use the browser's raw `prompt`, `confirm`, or `alert`. Every
  question, confirmation, and notice goes through `uiDialog()` /
  `uiConfirm()` / `uiAlert()` in `js/app.js`, in the app's style and
  language, with a danger button for deletions. A Node test rejects the
  raw calls.
- Guard mutating actions against duplicate invocation until the async work
  settles. Ask what a double click does before the first promise resolves.
- Desktop tables and phone cards render the same data through the same
  handlers. A new action ships on every surface where its item appears, in
  frequency and gap modes alike, unless the owner explicitly scopes it down.
- Drag reorder uses a 150 ms hold and neighbour-based splicing so it stays
  correct under filters. Do not replace it with index arithmetic over the
  visible rows.

## PWA

`sw.js` is cache-first for same-origin requests and falls back to the cached
app for navigations. Its precache list must be exact: the install fails as a whole if one entry
returns 404, and it fetches with `cache: 'reload'` because Cloudflare's zone
TTL gives `.js` files four hours in the HTTP cache whatever `_headers` says —
a new worker precaching from that cache wraps stale code in a fresh name, and a Node test pins the list against
the files on disk. Cloudflare redirects `/app.html` to `/app`, so the worker
rebuilds redirected cached responses before answering a navigation. Chromium
checks do not verify iOS standalone behaviour; the owner's live phone test is
the acceptance criterion there.

## Tests

```sh
node tests/tests.js
node serve.mjs
node tests/browser-smoke.mjs
node tests/fuzz.mjs <seed> <steps> [--mobile] [--local]
```

The smoke suite's fake Drive deliberately omits `md5Checksum` from upload
responses, uses synthetic MD5 counters, and echoes OAuth state. Removing the
Google API routes also removes the fake Drive, so a recovery scenario must
install it again. A token inside the 60-second safety margin already counts
as expired; use a one-shot 401 for mid-session expiry. Report test results
from the final run on the tree being shipped, and say plainly when a check was
stub-verified rather than exercised against real Drive or a real phone.

## Git, versioning, and hosting

- Work on a feature branch, pull the latest `main` before merging, and never
  force-push. Commits use Antoine's configured git identity, never an AI
  identity, with dry messages.
- Bump `latest` in `VERSION` on every commit: patch for fixes, minor for
  features, major for a breaking schema. `git config core.hooksPath .githooks`
  enables the hook, which requires the increase and regenerates
  `js/version.js` and the service-worker cache name. If the environment
  disables repository hooks, run the hook by hand before committing.
- Never push personal information, workspace configuration, memory, or setup
  files. Verify the staged list before every push.
- Cloudflare Pages deploys `main` to practiae.com with no build command.
  After shipping, verify the live `sw.js` with a cache-busting query and
  check the actual `CACHE_VERSION`, because comments also contain the prefix.
- Keep `README.md`, `ATTRIBUTIONS.md`, and this file in sync with behaviour
  changes in the same commit. Do not hardcode counts that the code or tests
  already own, and do not leave a stale architecture claim beside a correct
  one.
