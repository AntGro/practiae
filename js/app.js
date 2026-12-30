// Practiae (front-only) — UI. Vanilla JS, ES modules, no build.
// All user strings rendered through esc(). Inline edits save only on
// Enter / explicit Save; blur / Esc cancels (same rule as DeLaClaw).
// Mutations go through mutate() -> persist (adapter.save) -> render().
// One document-level click handler (data-action) — no per-element onclick.

import { esc, uid, guard, download, clamp, formatDuration, freqDays, snapPerc, freqLabel, durationFromMinSec } from './utils.js';
import { resolveClientId, SCHEMA_VERSION } from './config.js';
import { blankPiece, blankProgram, normaliseDoc, seedFromDefault, currentProgram,
  renumber, groupsAsRanks, generationPieces, piecesPerDay, convertMode, setCustomDays } from './store.js';
import { buildSession, todayStr, dueLabel, lastPlayedById, playedIdsOn, formatDayLabel } from './session.js';
import { pieceLabel, tagColor, mixHex, parseDayPattern, defaultTagShortName, tagShortName, sanitizeTagShortName, TAG_SHORT_NAME_MAX } from './generate.js';
import { generateOptimizedRoutine } from './optimize.js';
import { createLocalAdapter, DEMO_BASE, clearLocalData } from './adapters/local.js';
import { createDriveAdapter, getDriveToken, clearDriveToken, clearDriveEmail, clearDriveMirror, clearDrivePending, getStoredDriveEmail, driveRedirectPending } from './adapters/drive.js';
import { tagChartHTML, tagChartLegendHTML, orientTagCharts } from './chart.js';
import { t, getLang, LOCALES, setLang, getTheme, setTheme, applyTheme, applyStaticI18n, dayParts } from './prefs.js';
import { lucideIcon } from './icons.js';
import { APP_VERSION } from './version.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// Demo mode: no sign-in, no Drive, data only in localStorage under its own
// key (so demo edits never touch the real local data or Drive).
// Entered via demo.html (window.PRACTIAE_DEMO) or index.html?demo=1.
export const DEMO = window.PRACTIAE_DEMO === true
  || new URLSearchParams(location.search).get('demo') === '1';

let doc = null;
// The welcome page links here with ?drive=1 ("Connect Google Drive") or
// ?mode=local ("Keep it in this browser"): the mode is chosen on the
// hero page, not in the dashboard header. A ?mode= param beats the
// stored mode; otherwise the stored mode wins.
const params = new URLSearchParams(location.search);
const wantDrive = params.get('drive') === '1';
const modeParam = params.get('mode');
let storedMode = null; try { storedMode = localStorage.getItem('practiae:mode'); } catch {}
let mode = DEMO ? 'local'
  : (modeParam === 'drive' || wantDrive) ? 'drive'
  : modeParam === 'local' ? 'local' : (storedMode || 'local');
// Hero "Open in local mode" while Drive was the stored mode: load the
// Drive doc first, then switch to local (saving the doc there) — like the
// old header Local button did — instead of showing a stale local copy.
const heroLocalSwitch = !DEMO && modeParam === 'local' && storedMode === 'drive';
if (heroLocalSwitch) mode = 'drive';
// A sign-in redirect return lands on the bare app page (no ?drive=1): the
// token in the fragment IS the sign-in, so the mode is Drive.
if (!DEMO && driveRedirectPending()) mode = 'drive';
let adapter = DEMO ? createLocalAdapter(DEMO_BASE) : createLocalAdapter();
let clientId = resolveClientId();
let saveState = { state: 'saved', detail: '' };
let generated = null; // { days, tagDistribution } in memory for current program
let filterTags = [];
let searchQuery = '';
let routineDay = 0; // day-by-day routine view: which day is shown (mirrors prog.selected_day, which is saved)
let routineProgId = null; // program routineDay was loaded from
let browsingProgramId = null; // read-only program selection: view state, never document state
let mobileView = 'pieces'; // phone view toggle: 'pieces' (edit) or 'routine' (day view)
// Frequency mode: done marks live on the pinned routine itself
// (keys "day::label"), so they are saved in the document — Drive-synced
// and kept across reloads. A new routine replaces the pinned one and
// starts fresh. Gap mode does not use this: its ticks are the play log.
const doneKey = (day, label) => `${day}::${label}`;
function doneSet(p) { return new Set(p?.pinned_routine?.done || []); }
let chartMode = 'count'; // tag chart: 'count' (pieces) or 'duration' (minutes)
let pinnedPiece = null; // routine cell highlight pinned by click (touch)
let groupDraft = { kind: null, selected: new Set() };
let groupSearch = ''; // group picker filter — view state, kept across re-renders
let groupSearchFocusPending = false; // the picker re-renders on each keystroke; refocus like the tag editor does

function setStatus(state, detail = '') {
  saveState = { state, detail };
  const el = $('#save-status');
  if (el) {
    const drive = mode === 'drive' && !DEMO;
    let icon = '';
    let text;
    if (state === 'saving') { icon = 'loader-circle'; text = detail || t('statusSaving'); }
    else if (state === 'error') { icon = 'circle-alert'; text = t('saveFailed', { detail }); }
    // Read-only is a state, not a failed save: the banner carries the
    // explanation, the badge just names the state.
    else if (state === 'readonly') { icon = 'circle-alert'; text = t('readOnlyBadge'); }
    else {
      icon = 'check';
      text = detail || t('statusSaved');
      // A Drive save is async (debounce + upload), so "done" needs to
      // be unmistakable: a check, a green badge, a completion flash
      // (CSS) and the time the save landed.
      if (drive) text += ` · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    }
    el.innerHTML = `${icon ? lucideIcon(icon, 14) : ''}<span>${esc(text)}</span>`;
    el.dataset.state = state === 'readonly' ? 'error' : state;
    el.classList.remove('save-flash');
    if (state === 'saved' && drive) { void el.offsetWidth; el.classList.add('save-flash'); }
  }
  const badge = $('#mode-badge');
  if (badge) badge.textContent = DEMO ? t('badgeDemo') : mode === 'drive' ? t('badgeDrive') : t('badgeLocal');
}

function persist() {
  if (!doc) return;
  setStatus('saving');
  Promise.resolve(adapter.save(doc)).then(() => {
    if (adapter.kind === 'local') setStatus('saved', t('statusSavedLocally'));
  }).catch((e) => setStatus('error', String(e.message || e)));
}
// Drive read-only mode (offline mirror): every mutation path —
// mutate, mutateNoRender, the frequency sliders, JSON import —
// refuses through this guard before touching the document, so
// nothing diverges from the last synced state. The adapter's
// save/flush refuse as a second line.
function readOnlyMessage(source = adapter) {
  const parts = [t(source?.readOnlyReason === 'auth' ? 'sessionExpiredReadOnly' : 'offlineReadOnly')];
  if (source?.mirrorSavedAt) {
    const time = new Date(source.mirrorSavedAt).toLocaleString(LOCALES[getLang()] || 'en-GB',
      { dateStyle: 'medium', timeStyle: 'short' });
    parts.push(t('lastSynced', { time }));
  }
  if (source?.hasPending) parts.push(t('pendingKept'));
  return parts.join(' ');
}
function editRefused() {
  if (adapter?.readOnly) { showDriveError(readOnlyMessage()); setStatus('readonly'); return true; }
  return false;
}
function mutate(fn) {
  if (editRefused()) return;
  fn(); renumber(currentProgram(doc)); persist(); render();
}
// State update without a render. Used by change handlers on plain inputs
// (#num-days, #day-names): a `change` event fires on blur, and a full
// render there would replace the element under the cursor between
// mousedown and mouseup — the click that follows never fires (the user
// has to click twice). The input already shows what was typed, so the
// handler syncs the affected input values directly instead; the next
// mutate() renders everything.
function mutateNoRender(fn) {
  if (editRefused()) return;
  fn(); renumber(currentProgram(doc)); persist();
}

function prog() {
  if (adapter?.readOnly && browsingProgramId) {
    return doc?.programs.find((p) => p.id === browsingProgramId) || currentProgram(doc);
  }
  return currentProgram(doc);
}

// Adopt a document Drive has just confirmed. A program chosen while
// read-only was only view state, so the cached document never changed;
// once Drive is live again, keep the user where they are by making
// that selection the synced current program.
function adoptDriveDoc(remoteDoc, drive = adapter) {
  doc = normaliseDoc(remoteDoc);
  let selectionChanged = false;
  if (browsingProgramId && doc.current_program_id !== browsingProgramId
      && doc.programs.some((p) => p.id === browsingProgramId)) {
    doc.current_program_id = browsingProgramId;
    doc.programs.forEach((x) => { x.is_current = x.id === browsingProgramId; });
    selectionChanged = true;
  }
  browsingProgramId = null;
  render();
  if (!drive?.readOnly) hideDriveError();
  if (selectionChanged) persist();
  else setStatus('saved', t('statusUpdatedFromDrive'));
}

function makeDriveAdapter() {
  let drive;
  drive = createDriveAdapter(clientId,
    (ev) => setStatus(ev.state, ev.detail || ''),
    (remoteDoc) => adoptDriveDoc(remoteDoc, drive),
    (readOnly) => {
      // A Drive adapter still being loaded for a mode switch is not
      // the app's adapter yet; switchMode shows its state once it is.
      if (adapter !== drive) return;
      if (readOnly) {
        const message = readOnlyMessage(drive);
        showDriveError(message);
        setStatus('readonly');
      } else hideDriveError();
    });
  return drive;
}

// ---------- rendering ----------
function renderPrograms() {
  $('#program-list').innerHTML = doc.programs.map((p) => `
    <li><button class="program-item ${p.id === prog()?.id ? 'active' : ''}" data-action="switch-program" data-id="${esc(p.id)}">
      <span class="program-name">${esc(p.name)}</span>
      <span class="program-meta">${t('programMeta', { n: p.pieces.length, d: p.num_days })}</span>
    </button></li>`).join('');
  // The rename/duplicate/delete buttons act on the current program —
  // the caption says which one, so they are not a detached trio.
  const cap = $('#program-actions-caption');
  if (cap) cap.textContent = prog() ? `${t('currentProgramLabel')}: ${prog().name}` : '';
  // The collapsed rail keeps program switching one click away:
  // initial tiles with the full name as tooltip.
  const rail = $('#program-rail');
  if (rail) rail.innerHTML = doc.programs.map((p) => `
    <li><button class="program-rail-item ${p.id === prog()?.id ? 'active' : ''}" data-action="switch-program" data-id="${esc(p.id)}" title="${esc(p.name)}" aria-label="${esc(p.name)}">${esc(programInitials(p.name))}</button></li>`).join('');
}

function programInitials(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '?';
  return words.slice(0, 2).map((w) => w[0]).join('').toUpperCase();
}

// Gap cell (gap mode): number input for the gap in days + "every N days"
// + the due status from the play log. The frequency slider is the
// frequency-mode equivalent (see pieceRow / pieceCard).
function gapCell(x, lastById) {
  const every = x.gap === 0 ? t('gapEveryDay') : t('gapEveryNDays', { n: x.gap + 1 });
  const due = dueLabel(x, lastById.get(x.id), todayStr());
  return `<span class="gap-wrap"><input type="number" min="0" max="30" step="1" value="${x.gap}" data-piece-gap="${esc(x.id)}" aria-label="${esc(t('gapAria'))}">
    <span class="gap-val">${every} · ${esc(due)}</span></span>`;
}

function daysButtonLabel(x) {
  return x.custom_days?.length
    ? t('daysFixed', { list: x.custom_days.map((d) => d + 1).join(', ') })
    : t('daysAny');
}
// Fixed days as a strip of cycle dots, filled where the piece sits:
// the pattern reads at a glance and the column keeps one height
// whatever the cycle. Exact numbers live in the tooltip and dialog.
function daysButtonContent(x, prog) {
  if (!x.custom_days?.length) return esc(t('daysAny'));
  const fixed = new Set(x.custom_days);
  return `<span class="day-dots" aria-hidden="true">${Array.from({ length: prog.num_days },
    (_, d) => `<i class="${fixed.has(d) ? 'on' : ''}"></i>`).join('')}</span>`;
}
function daysButton(x, prog, cls) {
  return `<button class="${cls}" data-action="edit-days" data-id="${esc(x.id)}" title="${esc(daysButtonLabel(x))}" aria-label="${esc(daysButtonLabel(x))}">${daysButtonContent(x, prog)}</button>`;
}

function pieceRow(x, prog, lastById, isFirst = false) {
  const tags = (x.tags || []).map((t) => `<span class="tag" style="--tag-color:${esc(colorOf(t))}">${esc(t)}</span>`).join(' ');
  const freqCell = prog.mode === 'gap' ? gapCell(x, lastById)
    : `<span class="perc-wrap"><input type="range" min="0" max="100" step="1" value="${x.perc}" data-piece-slider="${esc(x.id)}" aria-label="${esc(t('freqAria'))}">
        <span class="perc-val">${freqLabel(x.perc, prog.num_days)}</span></span>`;
  // Fixed days are ignored in gap mode (a gap schedule has no fixed
  // program days), so the Days button is hidden there.
  const daysCell = prog.mode === 'gap' ? '<td class="days-cell"></td>'
    : `<td class="days-cell">${daysButton(x, prog, 'btn small days-btn')}</td>`;
  return `<tr data-piece-id="${esc(x.id)}">
    <td class="rank">${x.rank + 1}${isFirst ? `<button class="insert-piece insert-before" data-action="insert-piece" data-where="before" data-id="${esc(x.id)}" aria-label="${esc(t('insertPieceBeforeAria'))}" title="${esc(t('insertPieceBeforeAria'))}">${lucideIcon('plus', 13)}</button>` : ''}<button class="insert-piece" data-action="insert-piece" data-id="${esc(x.id)}" aria-label="${esc(t('insertPieceAria'))}" title="${esc(t('insertPieceAria'))}">${lucideIcon('plus', 13)}</button></td>
    <td class="editable" data-action="edit-text" data-field="title" data-id="${esc(x.id)}" title="${esc(t('editTitle'))}">${esc(x.title) || `<span class="muted">${esc(t('untitled'))}</span>`}</td>
    <td class="editable" data-action="edit-text" data-field="composer" data-id="${esc(x.id)}" title="${esc(t('editTitle'))}">${esc(x.composer)}</td>
    <td>${freqCell}</td>
    <td class="editable" data-action="edit-tags" data-id="${esc(x.id)}" title="${esc(t('editTagsTitle'))}">${tags || '<span class="muted">—</span>'}</td>
    <td class="editable" data-action="edit-text" data-field="duration_min" data-id="${esc(x.id)}" title="${esc(t('editTitle'))}">${formatDuration(x.duration_min)}</td>
    ${daysCell}
    <td><button class="btn small" data-action="edit-notes" data-id="${esc(x.id)}">${x.notes ? esc(t('notesBtn')) : esc(t('addNoteBtn'))}</button></td>
    <td><button class="btn small danger" data-action="delete-piece" data-id="${esc(x.id)}" aria-label="${esc(t('deletePieceAria'))}">${esc(t('deleteBtn'))}</button></td>
  </tr>`;
}

// Mobile card for one piece — same data-actions as the desktop table row,
// so one delegated handler serves both. On a phone the table is hidden
// and these cards are shown instead: big title, full-width slider,
// tap-to-edit (no double-click on touch), actions in one thumb row.
function pieceCard(x, prog, lastById, isFirst = false) {
  const tags = (x.tags || []).map((t) => `<span class="tag" style="--tag-color:${esc(colorOf(t))}">${esc(t)}</span>`).join(' ');
  const freqBlock = prog.mode === 'gap'
    ? `<div class="card-freq">${gapCell(x, lastById)}</div>`
    : `<label class="card-freq"><span class="perc-wrap"><input type="range" min="0" max="100" step="1" value="${x.perc}" data-piece-slider="${esc(x.id)}" aria-label="${esc(t('freqAria'))}">
      <span class="perc-val">${freqDays(x.perc, prog.num_days)} / ${prog.num_days}</span></span><span class="card-freq-hint">${esc(t('daysHint'))}</span></label>`;
  const daysBtn = prog.mode === 'gap' ? ''
    : daysButton(x, prog, 'btn days-btn');
  return `<article class="piece-card" data-piece-id="${esc(x.id)}">
    <div class="card-head">
      <div class="card-titles">
        <div class="card-title editable" data-action="edit-text" data-field="title" data-id="${esc(x.id)}">${esc(x.title) || `<span class="muted">${esc(t('untitled'))}</span>`}</div>
        <div class="card-composer editable" data-action="edit-text" data-field="composer" data-id="${esc(x.id)}">${esc(x.composer) || `<span class="muted">${esc(t('noComposer'))}</span>`}</div>
      </div>
      <span class="card-rank">#${x.rank + 1}</span>
    </div>
    ${freqBlock}
    ${`<div class="card-tags editable" data-action="edit-tags" data-id="${esc(x.id)}">${tags || `<span class="muted">${esc(t('addTags'))}</span>`}</div>`}
    <div class="card-meta"><button class="btn small" data-action="edit-text" data-field="duration_min" data-id="${esc(x.id)}">${formatDuration(x.duration_min) || esc(t('addDuration'))}</button>${daysBtn}</div>
    <div class="card-actions">
      <button class="btn" data-action="edit-notes" data-id="${esc(x.id)}">${x.notes ? esc(t('notesBtn')) : esc(t('addNoteBtn'))}</button>
      <button class="btn danger" data-action="delete-piece" data-id="${esc(x.id)}" aria-label="${esc(t('deletePieceAria'))}">${esc(t('deleteBtn'))}</button>
    </div>
    ${isFirst ? `<button class="insert-piece card-insert insert-before" data-action="insert-piece" data-where="before" data-id="${esc(x.id)}" aria-label="${esc(t('insertPieceBeforeAria'))}">${lucideIcon('plus', 14)}</button>` : ''}
    <button class="insert-piece card-insert" data-action="insert-piece" data-id="${esc(x.id)}" aria-label="${esc(t('insertPieceAria'))}">${lucideIcon('plus', 14)}</button>
  </article>`;
}

// The colour a tag renders with, everywhere (pieces, routine chips,
// tag chart): the program's own override when one is set; a chapter
// override shades its Mod. N tags exactly as the derived palette
// does; otherwise the derived colour.
function colorOf(tag) {
  const overrides = prog()?.tag_colors || {};
  if (overrides[tag]) return overrides[tag];
  const m = /^(.*)\s+Mod\.\s*(\d+)$/.exec(tag);
  if (m && overrides[m[1]]) return mixHex(overrides[m[1]], Math.min(0.6, +m[2] * 0.1));
  return tagColor(tag);
}

// A piece's routine label under its program's tag short names.
const labelOf = (pc, p = prog()) => pieceLabel(pc, p?.tag_short_names);

let editingTag = null; // tag being renamed in the filter panel
let tagEditFocusPending = false;

// The tag panel is collapsible and collapsed by default (27 tags
// crowd the filters row); the choice is a per-device preference.
// The toggle button carries the active-filter count so a collapsed
// panel never hides the fact that a filter is on.
let filterTagsCollapsed = true;
try { filterTagsCollapsed = localStorage.getItem('practiae:filter-tags-collapsed') !== '0'; } catch {}
function applyFilterTagsCollapsed() {
  const panel = $('#filter-tags');
  if (panel) panel.hidden = filterTagsCollapsed;
  $$('[data-action="toggle-filter-tags"]').forEach((b) => b.setAttribute('aria-expanded', String(!filterTagsCollapsed)));
}

// The filter panel doubles as the program's tag manager: each tag
// filters (checkbox), takes a colour (swatch) and renames in place
// (pencil). Renaming follows the inline-edit rule — Enter or the
// check confirms, Esc or clicking away cancels.
function renderFilterTags(p) {
  const fc = $('#filter-tags-count');
  if (fc) fc.textContent = filterTags.length ? ` (${filterTags.length})` : '';
  const allTags = [...new Set(p.pieces.flatMap((x) => x.tags || []))].sort();
  if (editingTag && !allTags.includes(editingTag)) editingTag = null;
  $('#filter-tags').innerHTML = allTags.map((tag) => {
    if (tag === editingTag) return `<span class="filter-tag editing">
      <input type="text" class="tag-rename-input" value="${esc(tag)}" aria-label="${esc(t('tagNameAria'))}">
      <span class="tag-short-wrap">[<input type="text" class="tag-short-input" maxlength="${TAG_SHORT_NAME_MAX}" value="${esc(tagShortName(tag, p.tag_short_names))}" placeholder="${esc(t('tagShortName'))}" aria-label="${esc(t('tagShortNameAria'))}" title="${esc(t('tagShortNameAria'))}">]</span>
      <button class="tag-mini-btn" data-action="confirm-tag-rename" aria-label="${esc(t('confirmRenameAria'))}">${lucideIcon('check', 13)}</button>
      <button class="tag-mini-btn" data-action="cancel-tag-rename" aria-label="${esc(t('cancelBtn'))}">${lucideIcon('x', 13)}</button>
      ${p.tag_colors?.[tag] ? `<button class="tag-reset-color" data-action="reset-tag-color" data-tag="${esc(tag)}">${esc(t('resetTagColor'))}</button>` : ''}
    </span>`;
    return `<span class="filter-tag">
      <label><input type="checkbox" data-filter-tag="${esc(tag)}" ${filterTags.includes(tag) ? 'checked' : ''}> ${esc(tag)}</label>
      <input type="color" class="tag-color-input" data-tag-color="${esc(tag)}" value="${esc(colorOf(tag))}" aria-label="${esc(t('tagColorAria', { tag }))}" title="${esc(t('tagColorAria', { tag }))}">
      <button class="tag-mini-btn" data-action="edit-tag" data-tag="${esc(tag)}" aria-label="${esc(t('editTagAria', { tag }))}" title="${esc(t('editTagAria', { tag }))}">${lucideIcon('pencil', 12)}</button>
    </span>`;
  }).join('');
  if (editingTag && tagEditFocusPending) {
    tagEditFocusPending = false;
    const inp = $('.tag-rename-input');
    if (inp) { inp.focus(); inp.select(); }
  }
}

function cancelTagRename() {
  if (!editingTag) return;
  editingTag = null;
  if (prog()) renderFilterTags(prog());
}

// Rewrite the pinned routine after a tag edit, so chips change now,
// not at the next generation. Labels are snapshots with no piece ids
// (frequency), so each piece contributes an old -> new label pair; an
// old label two pieces would rewrite differently is ambiguous and is
// left alone. Done keys follow their label. A label already stale
// (title edited since generation) matches no pair and stays as it was.
function rewriteRoutineLabels(p, before) {
  const r = p.pinned_routine; if (!r) return;
  const map = new Map(); const ambiguous = new Set();
  p.pieces.forEach((pc, i) => {
    const next = labelOf(pc, p);
    if (map.has(before[i]) && map.get(before[i]) !== next) ambiguous.add(before[i]);
    else map.set(before[i], next);
  });
  for (const l of ambiguous) map.delete(l);
  const swap = (l) => map.get(l) ?? l;
  if (Array.isArray(r.data)) r.data = r.data.map((row) => (Array.isArray(row) ? row.map((c) => (c ? swap(c) : c)) : row));
  if (Array.isArray(r.done)) {
    r.done = [...new Set(r.done.map((k) => {
      const m = /^(\d+)::(.*)$/s.exec(k);
      return m ? `${m[1]}::${swap(m[2])}` : k;
    }))];
  }
  if (pinnedPiece) pinnedPiece = swap(pinnedPiece);
}

// The tag chart's snapshot names its tags too: a rename renames (or,
// onto an existing tag, merges by summing) its series.
function renameInTagDistribution(p, oldName, name) {
  const td = p.pinned_routine?.tag_distribution;
  if (!td?.tags?.includes(oldName) || oldName === name) return;
  const merge = td.tags.includes(name);
  for (const key of ['by_count', 'by_duration']) {
    if (!td[key]?.[oldName]) continue;
    td[key][name] = merge && Array.isArray(td[key][name])
      ? td[key][name].map((v, i) => v + (td[key][oldName][i] || 0))
      : td[key][oldName];
    delete td[key][oldName];
  }
  if (td.tag_colors?.[oldName]) {
    if (!merge) td.tag_colors[name] = td.tag_colors[oldName];
    delete td.tag_colors[oldName];
  }
  td.tags = [...new Set(td.tags.map((tg) => (tg === oldName ? name : tg)))].sort();
}

// One save for the whole edit row: name and short name together.
// Only an override that differs from the (new) name's default is
// stored — '' included, when the default would show a chip.
function saveTagEdit(oldName, newName, shortRaw) {
  const p = prog(); if (!p || !oldName) return;
  const name = String(newName || '').trim();
  const short = sanitizeTagShortName(shortRaw);
  editingTag = null;
  if (!name || (name === oldName && short === tagShortName(oldName, p.tag_short_names))) {
    renderFilterTags(p); return;
  }
  const merging = name !== oldName && p.pieces.some((pc) => (pc.tags || []).includes(name));
  const before = p.pieces.map((pc) => labelOf(pc, p));
  mutate(() => {
    if (name !== oldName) {
      for (const pc of p.pieces) {
        if ((pc.tags || []).includes(oldName)) {
          pc.tags = [...new Set(pc.tags.map((tg) => (tg === oldName ? name : tg)))];
        }
      }
      filterTags = [...new Set(filterTags.map((tg) => (tg === oldName ? name : tg)))];
      // The colour follows the rename, unless the target tag already
      // has one of its own (renaming onto an existing tag merges them).
      if (p.tag_colors?.[oldName]) {
        if (!p.tag_colors[name]) p.tag_colors[name] = p.tag_colors[oldName];
        delete p.tag_colors[oldName];
      }
      renameInTagDistribution(p, oldName, name);
    }
    p.tag_short_names = { ...(p.tag_short_names || {}) };
    delete p.tag_short_names[oldName];
    // Merging: the target's own short name (or its default) wins, like
    // its colour — the typed value belonged to the tag that went away.
    if (!merging) {
      if (short !== defaultTagShortName(name)) p.tag_short_names[name] = short;
      else delete p.tag_short_names[name];
    }
    rewriteRoutineLabels(p, before);
  });
  // Read-only refused the mutate without a render: put the row back.
  if (adapter?.readOnly) renderFilterTags(p);
}
function confirmTagEdit() {
  saveTagEdit(editingTag, $('.tag-rename-input')?.value, $('.tag-short-input')?.value);
}

function setTagColor(tag, value) {
  const p = prog(); if (!p || !/^#[0-9a-fA-F]{6}$/.test(value)) return;
  mutate(() => { p.tag_colors = { ...(p.tag_colors || {}), [tag]: value.toLowerCase() }; });
}

function resetTagColor(tag) {
  const p = prog(); if (!p?.tag_colors?.[tag]) return;
  editingTag = null;
  mutate(() => { delete p.tag_colors[tag]; });
}

// ---------- drag reorder (pieces) ----------
// DeLaClaw's interaction model: press-and-hold (150 ms) lifts the
// row/card — a ghost clone follows the pointer under the grabbing
// cursor while the original stays in the list as a dimmed
// placeholder and is re-inserted live at the drop position, with a
// FLIP glide on the siblings it passes. Moving before the hold
// fires cancels, so clicks, inline edits and scrolling are
// untouched; interactive children (sliders, buttons, inputs) never
// start a drag.
const DRAG_HOLD_MS = 150;
const DRAG_THRESHOLD = 8;
let pieceDrag = null;

function setupPieceDrag(container, itemSelector) {
  if (!container) return;
  container.addEventListener('contextmenu', (e) => { if (pieceDrag) e.preventDefault(); });
  container.addEventListener('pointerdown', (e) => {
    if (pieceDrag || e.button > 0) return;
    const item = e.target.closest(itemSelector);
    if (!item || !container.contains(item) || !item.dataset.pieceId) return;
    if (e.target.closest('input, button, select, a, textarea, [contenteditable]')) return;
    const state = pieceDrag = {
      id: item.dataset.pieceId, item, container, itemSelector,
      programId: prog()?.id, pointerId: e.pointerId,
      startX: e.clientX, startY: e.clientY, lastY: e.clientY,
      active: false, ghost: null, raf: 0, timer: 0,
    };
    state.timer = setTimeout(() => activatePieceDrag(state), DRAG_HOLD_MS);
    state.onMove = (ev) => {
      if (!state.active) {
        if (Math.abs(ev.clientX - state.startX) > DRAG_THRESHOLD
          || Math.abs(ev.clientY - state.startY) > DRAG_THRESHOLD) cancelPieceDrag(state);
        return;
      }
      ev.preventDefault();
      movePieceDrag(state, ev.clientY);
    };
    state.onUp = () => { if (state.active) finishPieceDrag(state); else cancelPieceDrag(state); };
    state.onKey = (ev) => { if (ev.key === 'Escape') cancelPieceDrag(state); };
    state.onTouchMove = (ev) => { if (state.active) ev.preventDefault(); };
    window.addEventListener('pointermove', state.onMove, { passive: false });
    window.addEventListener('pointerup', state.onUp);
    window.addEventListener('pointercancel', state.onUp);
    window.addEventListener('keydown', state.onKey);
    item.addEventListener('touchmove', state.onTouchMove, { passive: false });
  });
}

function activatePieceDrag(state) {
  if (pieceDrag !== state) return;
  if (editRefused()) { cancelPieceDrag(state); return; }
  const { item } = state;
  if (!item.isConnected) { cancelPieceDrag(state); return; }
  const rect = item.getBoundingClientRect();
  state.active = true;
  state.offsetY = state.startY - rect.top;
  // The ghost is a clone, so it keeps the item's exact styling; a
  // table row is cloned inside a table shell so its row CSS applies.
  let ghost;
  if (item.tagName === 'TR') {
    ghost = document.createElement('table');
    ghost.className = `${item.closest('table').className} drag-ghost-table`;
    const tbody = document.createElement('tbody');
    tbody.appendChild(item.cloneNode(true));
    ghost.appendChild(tbody);
  } else {
    ghost = item.cloneNode(true);
  }
  ghost.classList.add('piece-drag-ghost');
  Object.assign(ghost.style, { width: `${rect.width}px`, left: `${rect.left}px`, top: `${rect.top}px` });
  document.body.appendChild(ghost);
  state.ghost = ghost;
  item.classList.add('drag-source');
  document.body.classList.add('piece-drag-active');
  document.body.style.userSelect = 'none';
  try { item.setPointerCapture(state.pointerId); } catch {}
  const scrollLoop = () => {
    if (pieceDrag !== state || !state.active) return;
    const edge = 48;
    if (state.lastY < edge) window.scrollBy(0, -7);
    else if (state.lastY > window.innerHeight - edge) window.scrollBy(0, 7);
    state.raf = requestAnimationFrame(scrollLoop);
  };
  state.raf = requestAnimationFrame(scrollLoop);
}

function movePieceDrag(state, clientY) {
  if (!state.item.isConnected) { cancelPieceDrag(state); return; }
  state.lastY = clientY;
  state.ghost.style.top = `${clientY - state.offsetY}px`;
  const { container, item, itemSelector } = state;
  const siblings = [...container.querySelectorAll(itemSelector)].filter((el) => el !== item);
  let before = null;
  for (const sib of siblings) {
    const r = sib.getBoundingClientRect();
    if (clientY < r.top + r.height / 2) { before = sib; break; }
  }
  if ((before && item.nextSibling === before) || (!before && !item.nextSibling)) return;
  // FLIP: siblings glide to their new spots instead of snapping.
  const rects = new Map(siblings.map((el) => [el, el.getBoundingClientRect()]));
  if (before) container.insertBefore(item, before); else container.appendChild(item);
  for (const el of siblings) {
    const dy = rects.get(el).top - el.getBoundingClientRect().top;
    if (Math.abs(dy) < 1) continue;
    el.style.transition = 'none';
    el.style.transform = `translateY(${dy}px)`;
    requestAnimationFrame(() => {
      el.style.transition = 'transform 150ms ease';
      el.style.transform = '';
    });
  }
}

function cleanupPieceDrag(state) {
  clearTimeout(state.timer);
  cancelAnimationFrame(state.raf);
  window.removeEventListener('pointermove', state.onMove);
  window.removeEventListener('pointerup', state.onUp);
  window.removeEventListener('pointercancel', state.onUp);
  window.removeEventListener('keydown', state.onKey);
  state.item.removeEventListener('touchmove', state.onTouchMove);
  state.ghost?.remove();
  state.item.classList.remove('drag-source');
  document.body.classList.remove('piece-drag-active');
  document.body.style.userSelect = '';
  if (pieceDrag === state) pieceDrag = null;
}

function cancelPieceDrag(state) {
  const wasActive = state.active;
  cleanupPieceDrag(state);
  if (wasActive) renderPieces(); // restore the pre-drag DOM order
}

function finishPieceDrag(state) {
  const { container, itemSelector, id, programId } = state;
  const order = [...container.querySelectorAll(itemSelector)].map((el) => el.dataset.pieceId);
  cleanupPieceDrag(state);
  mutate(() => {
    const p = doc.programs.find((x) => x.id === programId);
    if (!p) return;
    const from = p.pieces.findIndex((pc) => pc.id === id);
    if (from < 0) return;
    const [moved] = p.pieces.splice(from, 1);
    // Splice back between the visible neighbours, so reordering
    // under a tag/search/zero filter lands in the right place in
    // the full list.
    const idx = order.indexOf(id);
    const prevId = order[idx - 1];
    const nextId = order[idx + 1];
    let insertAt = p.pieces.length;
    if (prevId) insertAt = p.pieces.findIndex((pc) => pc.id === prevId) + 1;
    else if (nextId) insertAt = p.pieces.findIndex((pc) => pc.id === nextId);
    p.pieces.splice(insertAt, 0, moved);
    p.pieces.forEach((pc, i) => { pc.rank = i; });
  });
}

setupPieceDrag($('#pieces-body'), 'tr[data-piece-id]');
setupPieceDrag($('#pieces-cards'), '.piece-card[data-piece-id]');

function renderPieces() {
  const p = prog();
  if (!p) { $('#pieces-body').innerHTML = ''; $('#pieces-cards').innerHTML = ''; return; }
  const lastById = lastPlayedById(p.play_log);
  let pieces = [...p.pieces].sort((a, b) => a.rank - b.rank);
  const hz = $('#hide-zero'); if (hz) hz.checked = !!p.hide_zero;
  if (p.hide_zero && p.mode === 'frequency') pieces = pieces.filter((x) => (x.perc || 0) > 0);
  if (filterTags.length) pieces = pieces.filter((x) => filterTags.every((t) => (x.tags || []).includes(t)));
  if (searchQuery) pieces = pieces.filter((x) =>
    `${x.title} ${x.composer} ${(x.tags || []).join(' ')}`.toLowerCase().includes(searchQuery));
  // An empty program gets the button where the eye already is, not
  // only in the toolbar; a filter that matches nothing is a different
  // state and says so.
  const emptyState = p.pieces.length ? esc(t('noPiecesMatch'))
    : `${esc(t('noPiecesYet'))} <button class="btn small primary" data-action="add-piece">${lucideIcon('plus', 14)} ${esc(t('addPiece'))}</button>`;
  $('#pieces-body').innerHTML = pieces.map((x, i) => pieceRow(x, p, lastById, i === 0)).join('') ||
    `<tr><td colspan="9" class="empty">${emptyState}</td></tr>`;
  $('#pieces-cards').innerHTML = pieces.map((x, i) => pieceCard(x, p, lastById, i === 0)).join('') ||
    `<p class="empty">${emptyState}</p>`;
  const perDay = p.mode === 'gap' ? t('sessionSummary', { n: p.pieces.length, m: p.session_minutes })
    : t('perDayApprox', { x: piecesPerDay(p).toFixed(2) });
  $('#pieces-per-day').textContent = perDay;
  const mobileSummary = p.mode === 'gap' ? t('sessionSummary', { n: p.pieces.length, m: p.session_minutes })
    : t('mobileSummary', { n: p.pieces.length, x: piecesPerDay(p).toFixed(0) });
  $('#mobile-pieces-per-day').textContent = pieces.length === p.pieces.length ? mobileSummary
    : t('piecesOf', { a: pieces.length, b: p.pieces.length });
  $('#pieces-count').textContent = pieces.length === p.pieces.length ? '' : t('piecesShown', { a: pieces.length, b: p.pieces.length });
  $('#program-title').textContent = p.name;
  syncModeUI(p);
  renderFilterTags(p);
}

// Program settings live behind one compact summary row: they're touched
// a few times per program, and inline they ate most of a phone screen
// before the first piece. The dialog applies every change live — there
// is no Save step to forget — and the summary always says what the
// program currently does.
function syncModeUI(p) {
  const isGap = p.mode === 'gap';
  $('#hide-zero-wrap').hidden = isGap;
  $('#freq-header').textContent = isGap ? t('gapHeader') : t('freqHeader');
  // Fixed days mean nothing in gap mode, so the whole column goes,
  // header included — an empty Days column reads as a broken control.
  document.querySelector('.pieces-table')?.classList.toggle('gap-mode', isGap);
  $('#pieces-hint').textContent = isGap ? t('hintGap') : t('hintFrequency');
  $$('[data-action="generate"]').forEach((b) => {
    b.textContent = isGap ? t('generateSession') : t('generateRoutine');
  });
  $('#program-settings-text').textContent = isGap
    ? `${t('gapOption')} · ${t('sessionSummaryMin', { m: p.session_minutes })}`
    : `${t('cycleSummary', { n: p.num_days })} · ${t('freqOption')} · ${t('balanceSummary', { x: t(p.balance_by === 'duration' ? 'balanceDuration' : 'balancePieces') })}`;
}

function segmented(action, current, options) {
  return `<span class="segmented" role="group">${options.map(([value, label]) => `
    <button type="button" class="${value === current ? 'active' : ''}"
      data-action="${action}" data-value="${value}" aria-pressed="${value === current}">${esc(label)}</button>`).join('')}</span>`;
}

// The names a preset gives a cycle. Weekdays start on Monday and carry
// their week number past the first week, so a 16-day cycle doesn't get
// three columns all called Monday.
function presetDayNames(kind, n) {
  if (kind === 'weekdays') {
    const w = dayParts().weekdays; // Sunday first
    const mondayFirst = [1, 2, 3, 4, 5, 6, 0].map((d) => w[d]);
    return Array.from({ length: n }, (_, i) =>
      i < 7 ? mondayFirst[i] : `${mondayFirst[i % 7]} ${Math.floor(i / 7) + 1}`);
  }
  const key = kind === 'short' ? 'dayNameShort' : 'dayFallback';
  return Array.from({ length: n }, (_, i) => t(key, { n: i + 1 }));
}

function renderProgramSettings() {
  const p = prog(); if (!p) return;
  syncModeUI(p);
  const schedule = `<div class="setting-row"><span>${esc(t('scheduleBy'))}</span>
    ${segmented('set-schedule-mode', p.mode, [['frequency', t('freqOption')], ['gap', t('gapOption')]])}</div>`;
  if (p.mode === 'gap') {
    $('#program-settings-body').innerHTML = `${schedule}
      <div class="setting-row"><span>${esc(t('sessionMin'))}</span>
        <span class="stepper">
          <button type="button" data-action="session-step" data-delta="-5" aria-label="-5">${lucideIcon('minus', 15)}</button>
          <input id="session-minutes" type="number" min="5" max="480" step="5" value="${p.session_minutes}">
          <button type="button" data-action="session-step" data-delta="5" aria-label="+5">${lucideIcon('plus', 15)}</button>
        </span></div>`;
    return;
  }
  const presets = [
    ['short', `${t('dayNameShort', { n: 1 })}, ${t('dayNameShort', { n: 2 })}…`],
    ['full', `${t('dayFallback', { n: 1 })}, ${t('dayFallback', { n: 2 })}…`],
    ['weekdays', t('dayNameWeekdays')],
  ].map(([kind, label]) =>
    `<button type="button" class="btn small" data-action="day-name-preset" data-preset="${kind}">${esc(label)}</button>`).join('');
  // One numbered field per day: an empty field falls back to its own
  // default instead of shifting every later name a place left, which is
  // what the old comma-separated input did with a missing entry.
  const grid = p.day_names.map((name, i) => `
    <label class="day-name-field"><span>${i + 1}</span>
      <input type="text" data-day-name="${i}" value="${esc(name)}"
        aria-label="${esc(t('dayFallback', { n: i + 1 }))}"></label>`).join('');
  $('#program-settings-body').innerHTML = `${schedule}
    <div class="setting-row"><span>${esc(t('daysInCycle'))}</span>
      <span class="stepper">
        <button type="button" data-action="cycle-step" data-delta="-1" aria-label="${esc(t('fewerDays'))}">${lucideIcon('minus', 15)}</button>
        <input id="num-days" type="number" min="1" max="31" value="${p.num_days}">
        <button type="button" data-action="cycle-step" data-delta="1" aria-label="${esc(t('moreDays'))}">${lucideIcon('plus', 15)}</button>
      </span></div>
    <div class="setting-row"><span>${esc(t('balanceBy'))}</span>
      ${segmented('set-balance-by', p.balance_by || 'pieces', [['pieces', t('balancePieces')], ['duration', t('balanceDuration')]])}</div>
    <div class="day-names-head"><span>${esc(t('dayNames'))}</span><span class="day-name-presets">${presets}</span></div>
    <div class="day-names-grid">${grid}</div>`;
}

// Resize the cycle: names that still fit are kept, free frequencies
// snap to the new day grid, and fixed frequencies derive from the days
// still in range. No full render — the dialog and the visible frequency
// controls sync in place, so a blur-triggered change can't swallow the
// click that caused it.
function setCycleDays(raw) {
  const p = prog(); if (!p) return;
  const n = clamp(Number.isNaN(raw) ? 8 : raw, 1, 31);
  mutateNoRender(() => {
    p.num_days = n;
    p.day_names = Array.from({ length: n }, (_, i) => p.day_names[i] || t('dayFallback', { n: i + 1 }));
    p.pieces.forEach((pc) => {
      if (pc.custom_days?.length) {
        const kept = pc.custom_days.filter((d) => d < n);
        setCustomDays(pc, kept, n);
        if (!kept.length) pc.perc = snapPerc(pc.perc, n);
      } else {
        pc.perc = snapPerc(pc.perc, n);
      }
    });
  });
  syncFreqSliders();
  renderProgramSettings();
}

// Update the visible frequency controls in place (slider step, value and
// label, plus fixed-day buttons) after the day count changed — that path
// does not re-render (see the num-days handler), so they would otherwise
// keep the old grid and day list.
function syncFreqSliders() {
  const p = prog(); if (!p) return;
  $$('[data-piece-slider]').forEach((s) => {
    const piece = p.pieces.find((x) => x.id === s.dataset.pieceSlider);
    if (!piece) return;
    s.step = '1'; // native step is 1% — the grid snaps in JS (see utils.js)
    s.value = String(piece.perc);
    const val = s.closest('.perc-wrap')?.querySelector('.perc-val');
    if (val) val.textContent = s.closest('.piece-card')
      ? `${freqDays(piece.perc, p.num_days)} / ${p.num_days}`
      : freqLabel(piece.perc, p.num_days);
  });
  $$('[data-action="edit-days"]').forEach((b) => {
    const piece = p.pieces.find((x) => x.id === b.dataset.id);
    if (piece) { b.innerHTML = daysButtonContent(piece, p);
      b.title = daysButtonLabel(piece); b.setAttribute('aria-label', b.title); }
  });
  $('#pieces-per-day').textContent = t('perDayApprox', { x: piecesPerDay(p).toFixed(2) });
}

// Phone view toggle (Pieces edit vs Routine day view). CSS does the
// showing/hiding inside the ≤800px media query; on desktop the toggle is
// hidden and both views are always shown, so the class is inert there.
function setMobileView(view) {
  mobileView = view;
  document.body.classList.toggle('mobile-view-routine', view === 'routine');
  $$('.view-toggle-btn').forEach((b) => { if (b.dataset.action === 'switch-view') b.setAttribute('aria-selected', String(b.dataset.view === view)); });
  if (view === 'routine') revealActiveDayChip();
}

// Desktop routine view: the full table, or the same day-by-day view the
// phone uses. A per-device display preference (screens differ), so it
// lives in localStorage — unlike the selected day, which is saved in
// the document and follows the user across devices.
let routineView = 'table';
try { routineView = localStorage.getItem('practiae:routine-view') === 'day' ? 'day' : 'table'; } catch {}
function setRoutineView(view) {
  routineView = view === 'day' ? 'day' : 'table';
  document.body.classList.toggle('routine-view-day', routineView === 'day');
  $$('.routine-view-btn').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === routineView)));
  try { localStorage.setItem('practiae:routine-view', routineView); } catch {}
  if (routineView === 'day') revealActiveDayChip();
}

// The chip strip scrolls horizontally when the cycle has more days
// than fit (16 days overflow even a laptop width): keep the selected
// day's chip in view, scrolling the strip the minimum needed. Called
// after every routine render AND on every view switch — a render
// that happens while the day view is hidden (page load in the phone
// Pieces view, desktop table view) measures all-zero rects and can
// do nothing, so the switch itself must re-run it once the view is
// actually on screen.
function revealActiveDayChip() {
  const strip = document.querySelector('#routine-mobile .day-chips');
  const activeChip = strip?.querySelector('.day-chip.active');
  if (!strip || !activeChip) return;
  const sr = strip.getBoundingClientRect();
  const cr = activeChip.getBoundingClientRect();
  if (cr.left < sr.left) strip.scrollLeft -= sr.left - cr.left + 4;
  else if (cr.right > sr.right) strip.scrollLeft += cr.right - sr.right + 4;
}

// Programs panel: anchored (sticky) on desktop and collapsible to a
// slim rail; on the phone collapsing hides everything under its
// header. Per-device preference, like the routine view above.
let programsCollapsed = false;
try { programsCollapsed = localStorage.getItem('practiae:programs-collapsed') === '1'; } catch {}
function applyProgramsCollapsed() {
  document.body.classList.toggle('programs-collapsed', programsCollapsed);
  const btn = $('#programs-toggle');
  if (btn) {
    btn.innerHTML = lucideIcon(programsCollapsed ? 'chevron-right' : 'chevron-left', 18);
    btn.setAttribute('aria-expanded', String(!programsCollapsed));
  }
}
function setProgramsCollapsed(v) {
  programsCollapsed = !!v;
  applyProgramsCollapsed();
  try { localStorage.setItem('practiae:programs-collapsed', programsCollapsed ? '1' : '0'); } catch {}
}

function renderRoutine() {
  const p = prog();
  // Switching programs adopts the newly current program's saved day.
  if (p && p.id !== routineProgId) { routineProgId = p.id; routineDay = p.selected_day || 0; }
  const box = $('#routine-box');
  const mob = $('#routine-mobile');
  if (!p?.pinned_routine) {
    box.innerHTML = p?.mode === 'gap'
      ? `<p class="muted">${esc(t('noSessionGap'))}</p>`
      : `<p class="muted">${esc(t('noRoutineFreq'))}</p>`;
    mob.innerHTML = p?.mode === 'gap'
      ? `<p class="muted">${esc(t('noSessionGapMobile'))}</p>`
      : `<p class="muted">${esc(t('noRoutineFreqMobile'))}</p>`;
    $('#tag-chart').innerHTML = '';
    return;
  }
  const r = p.pinned_routine;
  const isGap = p.mode === 'gap';
  // Pieces by their routine label: the views style title/composer from
  // the piece's real fields and show its duration, not label text alone.
  const pieceByLabel = new Map(p.pieces.map((pc) => [labelOf(pc), pc]));
  const today = todayStr();
  // Gap mode: an item is done iff the play log has it for today (the log
  // is the record). Frequency mode reads the marks stored on the pinned
  // routine. The session's ids rows give the piece id per cell.
  const playedToday = isGap ? playedIdsOn(p.play_log, today) : null;
  const freqDone = isGap ? null : doneSet(p);
  // Day-by-day view: one day at a time beats a wide table squeezed onto
  // a phone; on desktop it is the Table / Day by day switch's day side.
  const day = Math.max(0, Math.min(routineDay, r.columns.length - 1));
  routineDay = day;
  const isDone = (item) => isGap
    ? (item.id ? playedToday.has(item.id) : false)
    : freqDone.has(doneKey(day, item.label));
  const items = r.data.map((row, rIdx) => ({ label: row[day], id: r.ids?.[rIdx]?.[day] || null, n: r.indices[rIdx] || '', dur: pieceByLabel.get(row[day])?.duration_min || 0 })).filter((x) => x.label);
  const doneCount = items.reduce((n, item) => n + (isDone(item) ? 1 : 0), 0);
  // Gap mode: a session generated on another day is stale — the user
  // practices today, so the session should be today's.
  const staleNote = isGap && r.date && r.date !== today
    ? `<p class="muted">${esc(t('staleSession', { date: formatDayLabel(r.date) }))}</p>` : '';
  const warningsHtml = isGap && r.warnings?.length
    ? r.warnings.map((w) => `<p class="muted">${esc(w)}</p>`).join('') : '';
  const freqMinutes = isGap ? 0 : items.reduce((s, it) => s + (it.dur || 0), 0);
  const minutes = isGap
    ? (r.totalMinutes != null ? ` · ${r.totalMinutes} min` : '')
    : (freqMinutes > 0 ? ` · ${formatDuration(freqMinutes)}` : '');
  // A piece label renders as tag chips + title + a muted composer
  // sub-line, from the piece's real fields (found by label) rather
  // than by splitting the label text.
  const labelHTML = (label) => {
    const pc = pieceByLabel.get(label);
    if (pc) {
      // Chips render live from the piece's tags, each in its tag's
      // colour — a short name or colour edit shows without regenerating.
      const chips = (pc.tags || []).map((tg) => {
        const short = tagShortName(tg, p.tag_short_names);
        return short ? `<span class="cell-tag" style="--tag-color:${esc(colorOf(tg))}">[${esc(short)}]</span> ` : '';
      }).join('');
      const composer = pc.composer ? `<span class="piece-composer">${esc(pc.composer)}</span>` : '';
      return `${chips}<span class="piece-title">${esc(pc.title || '')}</span>${composer}`;
    }
    // Snapshot with no live piece (deleted, or title edited since
    // generation): leading [chips] parse as they were written, neutral.
    let rest = label; let chips = '';
    for (let m; (m = /^(\[[^\]]+\])\s+(\S.*)$/s.exec(rest)); ) {
      chips += `<span class="cell-tag">${esc(m[1])}</span> `; rest = m[2];
    }
    return chips + esc(rest);
  };
  // The same action sits above and below a long day list, so clearing
  // the day never means scrolling to the other end first.
  const untickAllButton = doneCount > 0
    ? `<button class="btn small" data-action="routine-clear-done" data-day="${day}">${esc(t('untickAll'))}</button>` : '';
  mob.innerHTML = `${staleNote}<div class="day-nav">
      <button class="btn" data-action="routine-day" data-day="${day - 1}" ${day === 0 ? 'disabled' : ''} aria-label="${esc(t('prevDayAria'))}">←</button>
      <div class="day-chips">${r.columns.map((c, i) => `<button class="day-chip ${i === day ? 'active' : ''}" data-action="routine-day" data-day="${i}">${esc(c)}</button>`).join('')}</div>
      <button class="btn" data-action="routine-day" data-day="${day + 1}" ${day === r.columns.length - 1 ? 'disabled' : ''} aria-label="${esc(t('nextDayAria'))}">→</button>
    </div>
    <div class="day-summary-row">
      <p class="muted">${esc(items.length === 1 ? t('daySummaryOne', { day: r.columns[day], minutes }) : t('daySummaryN', { n: items.length, day: r.columns[day], minutes }))}</p>
      ${untickAllButton}
    </div>
    ${warningsHtml}
    <ol class="day-list">${items.map((item) => {
      const done = isDone(item);
      return `<li class="${done ? 'done' : ''}" data-action="routine-day-item" data-day="${day}" data-piece="${esc(item.label)}" data-piece-id="${esc(item.id || '')}"><span class="day-num">${esc(item.n)}</span><span class="day-tick" aria-hidden="true">${done ? '✓' : ''}</span><span class="day-label">${labelHTML(item.label)}</span>${item.dur ? `<span class="day-dur">${esc(formatDuration(item.dur))}</span>` : ''}</li>`;
    }).join('')}</ol>
    ${untickAllButton}
    <p class="muted small">${esc(t('tapToMarkDone'))}</p>`;
  revealActiveDayChip();
  const maxRows = r.data.length;
  // data-piece on each non-empty cell powers the hover/click highlighting
  // below (same attribute the Flask app used).
  const footer = isGap
    ? `<p class="muted">${esc(maxRows === 1 ? t('routineFooterGapOne', { m: r.totalMinutes ?? 0, day: r.columns[0] || '' }) : t('routineFooterGapN', { n: maxRows, m: r.totalMinutes ?? 0, day: r.columns[0] || '' }))}</p>${warningsHtml}`
    : `<p class="muted">${esc(t('routineFooterFreq', { n: maxRows, pinned: p.is_routine_pinned ? t('yes') : t('no') }))}</p>`;
  // Cells render via labelHTML (chip + title + composer sub-line);
  // the data-piece attribute keeps the full label — highlighting
  // matches on it.
  box.innerHTML = `${staleNote}<table class="routine-table"><thead><tr><th></th>${r.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
    <tbody>${r.data.map((row, i) => `<tr><th>${esc(r.indices[i] || '')}</th>${row.map((cell) => cell ? `<td data-piece="${esc(cell)}" data-action="routine-cell">${labelHTML(cell)}</td>` : '<td></td>').join('')}</tr>`).join('')}</tbody></table>
    ${footer}`;
  // Chart colours resolve at render time (not generation time), so a
  // colour picked in the filter panel recolours the pinned routine's
  // chart without regenerating it.
  const tdRaw = r.tag_distribution;
  const td = tdRaw?.tags?.length
    ? { ...tdRaw, tag_colors: Object.fromEntries(tdRaw.tags.map((tg) => [tg, colorOf(tg)])) }
    : tdRaw;
  if (td?.tags?.length) {
    // Durations by label, for the Duration view of the chart.
    const durByLabel = new Map(p.pieces.map((pc) => [labelOf(pc), pc.duration_min || 0]));
    const dayTotals = r.columns.map((_, d) => {
      const labels = r.data.map((row) => row[d]).filter(Boolean);
      return { pieces: labels.length, minutes: labels.reduce((s, l) => s + (durByLabel.get(l) || 0), 0) };
    });
    $('#tag-chart').innerHTML = `<h3>${esc(t('tagDistribution'))}</h3>
      <label class="chart-mode"><span>${esc(t('chartPieces'))}</span><input type="checkbox" id="tag-dist-mode" ${chartMode === 'duration' ? 'checked' : ''} aria-label="${esc(t('chartDurationsAria'))}"><span>${esc(t('chartDuration'))}</span></label>
      ${tagChartHTML({ tagDistribution: td, columns: r.columns, mode: chartMode, dayTotals })}
      ${tagChartLegendHTML(td, chartMode)}`;
    orientTagCharts($('#tag-chart'));
  } else { $('#tag-chart').innerHTML = ''; }
  // A re-render rebuilds the table and with it the highlight classes —
  // re-apply the pin, or the pin would silently stop showing while
  // pinnedPiece is still set (clicking the cell again then looks dead,
  // and the highlight classes stop reflecting the pin state).
  // applyHighlight is a no-op without a table and clears when unpinned.
  applyHighlight(pinnedPiece);
}

// ---------- routine cell highlighting (port of the Flask app) ----------
// Hovering a routine cell highlights every cell with the same piece
// (blue), cells of pieces it must never share a day with (warm/red) and
// cells of pieces it must share days with (green) — from the program's
// exclusion/inclusion groups. Clicking pins the highlight (touch has no
// hover); Esc or clicking the same cell again clears the pin.
function groupLabelMaps(p) {
  const byId = new Map(p.pieces.map((pc) => [pc.id, labelOf(pc)]));
  const build = (groups) => {
    const m = new Map();
    for (const g of groups || []) {
      const labels = g.map((id) => byId.get(id)).filter(Boolean);
      for (const l of labels) m.set(l, new Set(labels.filter((x) => x !== l)));
    }
    return m;
  };
  return { exclusion: build(p.exclusion_groups), inclusion: build(p.inclusion_groups) };
}
let hovered = { piece: [], exclusion: [], inclusion: [] };
function applyHighlight(piece) {
  [...hovered.piece, ...hovered.exclusion, ...hovered.inclusion].forEach((el) =>
    el.classList.remove('piece-highlight', 'exclusion-highlight', 'inclusion-highlight'));
  hovered = { piece: [], exclusion: [], inclusion: [] };
  if (!piece) return;
  const table = document.querySelector('.routine-table');
  if (!table) return;
  const cells = (label) => [...table.querySelectorAll(`td[data-piece="${CSS.escape(label)}"]`)];
  hovered.piece = cells(piece);
  hovered.piece.forEach((el) => el.classList.add('piece-highlight'));
  const maps = groupLabelMaps(prog());
  for (const [kind, map] of [['exclusion', maps.exclusion], ['inclusion', maps.inclusion]]) {
    const others = map.get(piece);
    if (!others) continue;
    hovered[kind] = [...others].flatMap(cells);
    hovered[kind].forEach((el) => el.classList.add(kind === 'exclusion' ? 'exclusion-highlight' : 'inclusion-highlight'));
  }
}
document.addEventListener('mouseover', (e) => {
  const td = e.target.closest('.routine-table td[data-piece]');
  if (td) applyHighlight(td.dataset.piece);
});
document.addEventListener('mouseout', (e) => {
  const td = e.target.closest('.routine-table td[data-piece]');
  if (!td) return;
  if (e.relatedTarget?.closest?.('.routine-table td[data-piece]')) return;
  applyHighlight(pinnedPiece);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && pinnedPiece) { pinnedPiece = null; applyHighlight(null); }
});
document.addEventListener('keydown', (e) => {
  if (!e.target.classList?.contains('tag-rename-input')
    && !e.target.classList?.contains('tag-short-input')) return;
  if (e.key === 'Enter') { e.preventDefault(); confirmTagEdit(); }
  if (e.key === 'Escape') { e.preventDefault(); cancelTagRename(); }
  e.stopPropagation();
});
document.addEventListener('focusout', (e) => {
  if (!e.target.classList?.contains('tag-rename-input')
    && !e.target.classList?.contains('tag-short-input')) return;
  // Moving between the row's own fields (name, short name, buttons)
  // is still the same edit; only leaving the row cancels.
  if (e.relatedTarget?.closest?.('.filter-tag.editing')) return;
  cancelTagRename();
});
// The rename row's own buttons must not blur the input first (blur
// cancels the edit) — swallowing pointerdown keeps focus put and
// the click still lands.
document.addEventListener('pointerdown', (e) => {
  if (e.target.closest('.filter-tag.editing button')) e.preventDefault();
});

// One piece as the routine shows it: live tag chips in their colours,
// the title, and the composer as a muted sub-line. Shared by the group
// cards and the group picker so a piece reads the same everywhere.
function pieceLineHTML(pc, p) {
  const chips = (pc.tags || []).map((tg) => {
    const short = tagShortName(tg, p.tag_short_names);
    return short ? `<span class="cell-tag" style="--tag-color:${esc(colorOf(tg))}">[${esc(short)}]</span> ` : '';
  }).join('');
  const composer = pc.composer ? `<span class="piece-composer">${esc(pc.composer)}</span>` : '';
  return `${chips}<span class="piece-title">${esc(pc.title || '')}</span>${composer}`;
}

// Tick/untick in the picker updates the count and the Save gate in
// place — a full re-render per checkbox would lose the list's scroll
// position and the search field's focus.
function updateDraftBar() {
  const n = groupDraft.selected.size;
  const count = $('#group-draft .group-selected-count');
  if (count) count.textContent = t('groupSelectedCount', { n });
  const save = $('#group-draft [data-action="save-group"]');
  if (save) save.disabled = n < 2;
}

function renderGroups() {
  const p = prog();
  if (!p) return;
  const renderList = (key, title) => {
    const groups = p[key];
    const cards = groups.map((g, i) => `
      <div class="group-card">
        <div class="group-card-pieces">${g.map((id) => {
          const pc = p.pieces.find((x) => x.id === id);
          return `<div class="group-piece">${pc ? pieceLineHTML(pc, p) : esc(id)}</div>`;
        }).join('')}</div>
        <button class="btn icon-btn group-delete" data-action="delete-group" data-kind="${key}" data-index="${i}" aria-label="${esc(t('deleteGroupAria'))}" title="${esc(t('deleteGroupAria'))}">${lucideIcon('trash-2', 15)}</button>
      </div>`).join('');
    return `<section class="groups-section"><h3>${esc(title)}${groups.length ? ` <span class="groups-count">(${groups.length})</span>` : ''}</h3>
      ${groups.length ? `<div class="group-cards">${cards}</div>` : `<p class="muted">${esc(t('groupsNone'))}</p>`}
      <button class="btn" data-action="start-group" data-kind="${key}">${esc(key === 'exclusion_groups' ? t('addExclusion') : t('addInclusion'))}</button></section>`;
  };
  $('#groups-box').innerHTML = renderList('exclusion_groups', t('groupsExclusion')) + renderList('inclusion_groups', t('groupsInclusion'));
  const box = $('#group-draft');
  if (groupDraft.kind) {
    box.hidden = false;
    // Selected pieces stay listed even when the search filters them
    // out, so a tick is never hidden from the person who made it.
    const q = groupSearch.trim().toLowerCase();
    const matches = (pc) => !q || `${pc.title} ${pc.composer} ${(pc.tags || []).join(' ')}`.toLowerCase().includes(q);
    const visible = p.pieces.filter((pc) => groupDraft.selected.has(pc.id) || matches(pc));
    const n = groupDraft.selected.size;
    box.innerHTML = `<h3>${esc(groupDraft.kind === 'exclusion_groups' ? t('newExclusionGroup') : t('newInclusionGroup'))}</h3>
      <div class="group-draft-bar">
        <input type="search" id="group-search" placeholder="${esc(t('searchPlaceholder'))}" aria-label="${esc(t('searchPlaceholder'))}" value="${esc(groupSearch)}">
        <span class="group-selected-count">${esc(t('groupSelectedCount', { n }))}</span>
        <span class="group-draft-actions"><button class="btn primary" data-action="save-group" ${n < 2 ? 'disabled' : ''}>${esc(t('saveGroup'))}</button>
        <button class="btn" data-action="cancel-group">${esc(t('cancelBtn'))}</button></span>
      </div>
      <div class="group-draft-list">
        ${visible.length ? visible.map((pc) => `<label class="draft-piece"><input type="checkbox" data-draft-piece="${esc(pc.id)}" ${groupDraft.selected.has(pc.id) ? 'checked' : ''}> <span class="draft-piece-text">${pieceLineHTML(pc, p)}</span></label>`).join('')
        : `<p class="muted">${esc(t('noPiecesMatch'))}</p>`}
      </div>`;
    if (groupSearchFocusPending) {
      groupSearchFocusPending = false;
      const gs = $('#group-search');
      if (gs) { gs.focus(); gs.setSelectionRange(gs.value.length, gs.value.length); }
    }
  } else { box.hidden = true; box.innerHTML = ''; }
}

function render() {
  if (!doc) return;
  renderPrograms(); renderPieces(); renderRoutine(); renderGroups(); renderFooter(); syncModeLabel();
}

// DeLaClaw-style footer: a tech row (library size, storage backend)
// over an identity row (project links, copyright).
// The Google Drive logo (official full-colour mark, paths from the
// Wikimedia Commons asset) — the footer's backend indicator in Drive
// mode, linking to the user's own Practiae folder.
const DRIVE_LOGO_SVG = '<svg viewBox="0 0 192 192" xmlns="http://www.w3.org/2000/svg" fill="none" aria-hidden="true"><mask id="a" width="168" height="154" x="12" y="18" maskUnits="userSpaceOnUse" style="mask-type:alpha"><path fill="#b43333" d="M63.09 37c14.626-25.333 51.193-25.334 65.819 0l45.033 78c14.626 25.334-3.657 57.001-32.91 57.001H50.967c-29.253 0-47.536-31.667-32.91-57.001z"/></mask><g mask="url(#a)"><path fill="url(#b)" d="M206.905 172.02h-91.888l-19.015-32.934 45.944-79.578z"/><path fill="url(#c)" d="M-14.919 172.006 50.04 59.494v.002L31.032 92.422h38.02L115 172.004l-129.918.001z"/><path fill="url(#d)" d="M96.007-20.085 141.954 59.5l-19.011 32.928H31.048z"/></g><defs><linearGradient id="b" x1="193.6" x2="103.09" y1="165.6" y2="111.21" gradientUnits="userSpaceOnUse"><stop offset=".09" stop-color="#ffe921"/><stop offset="1" stop-color="#fec700"/></linearGradient><linearGradient id="c" x1="114.4" x2="15.53" y1="181.61" y2="121.8" gradientUnits="userSpaceOnUse"><stop offset=".15" stop-color="#a9a8ff"/><stop offset=".33" stop-color="#6d97ff"/><stop offset=".48" stop-color="#3186ff"/></linearGradient><linearGradient id="d" x1="128.88" x2="28.7" y1="37.88" y2="84.64" gradientUnits="userSpaceOnUse"><stop offset=".55" stop-color="#0ebc5f"/><stop offset=".85" stop-color="#78c9ff"/></linearGradient></defs></svg>';

function renderFooter() {
  const fv = $('#footer-version'); if (fv) fv.textContent = `v${APP_VERSION}`;
  const fs = $('#footer-schema'); if (fs) fs.textContent = t('footerData', { v: SCHEMA_VERSION });
  const fp = $('#footer-programs'); if (!fp || !doc) return;
  const n = doc.programs.length;
  fp.textContent = t(n === 1 ? 'footerProgramOne' : 'footerPrograms', { n });
  const m = prog()?.pieces.length || 0;
  $('#footer-pieces').textContent = t(m === 1 ? 'footerPieceOne' : 'footerPieces', { n: m });
  const fb = $('#footer-backend');
  const folderUrl = !DEMO && mode === 'drive' ? adapter?.folderUrl?.() : null;
  if (folderUrl) {
    fb.innerHTML = `<a class="footer-drive-link" href="${esc(folderUrl)}" target="_blank" rel="noopener" title="${esc(t('footerBackendDrive'))}" aria-label="${esc(t('footerBackendDrive'))}">${DRIVE_LOGO_SVG}</a>`;
  } else {
    fb.textContent = DEMO ? t('footerBackendDemo')
      : mode === 'drive' ? t('footerBackendDrive') : t('footerBackendLocal');
  }
}

// ---------- inline editing (Enter saves, blur/Esc cancels) ----------
// A piece just created opens its title, selected, on whichever layout
// is showing — creating and naming are one gesture.
function editPieceTitle(id) {
  const cell = $$('[data-action="edit-text"][data-field="title"]')
    .find((el) => el.dataset.id === id && el.offsetParent);
  if (cell) { cell.scrollIntoView({ block: 'nearest' }); startTextEdit(cell, 'title', id); }
}

function startTextEdit(cell, field, id) {
  if (editRefused()) return;
  const p = prog(); const piece = p.pieces.find((x) => x.id === id);
  if (!piece || cell.querySelector('input')) return;
  const originalHTML = cell.innerHTML; // restore on cancel (no full render — see below)
  let done = false;
  // Cancel runs on blur — a full render here would replace the element
  // under the cursor between mousedown and mouseup and swallow the click
  // that caused the blur, so just put the cell back as it was.
  const cancel = () => { if (done) return; done = true; cell.innerHTML = originalHTML; };
  // Tab is a deliberate commit everywhere, spreadsheet-style: save,
  // then open the next editable field in this layout (title, composer,
  // duration, then the next piece), Shift-Tab the previous. The save
  // re-renders, so the target is remembered by field and piece and
  // found again. At either end it simply saves and stays.
  const tabCommit = (save, shift) => {
    const container = cell.closest('#pieces-body, #pieces-cards');
    const fields = container ? [...container.querySelectorAll('[data-action="edit-text"]')] : [];
    const target = fields[fields.indexOf(cell) + (shift ? -1 : 1)];
    const where = target && { field: target.dataset.field, id: target.dataset.id, cards: container.id === 'pieces-cards' };
    save();
    if (!where) return;
    const next = [...document.querySelectorAll(`#${where.cards ? 'pieces-cards' : 'pieces-body'} [data-action="edit-text"]`)]
      .find((el) => el.dataset.field === where.field && el.dataset.id === where.id);
    if (next) { next.scrollIntoView({ block: 'nearest' }); startTextEdit(next, where.field, where.id); }
  };
  if (field === 'duration_min') {
    // Two boxes (minutes + seconds), like Flask — a single "m:ss" text
    // entry was easy to mistype and awkward on a phone.
    const total = piece.duration_min || 0;
    const oldMin = total ? Math.floor(total) : '';
    const oldSec = total ? Math.round((total - Math.floor(total)) * 60) : '';
    cell.innerHTML = `<span class="duration-edit"><input type="number" class="inline-edit edit-duration-min" min="0" step="1" placeholder="min" value="${oldMin}" aria-label="Minutes"><span aria-hidden="true">min</span><input type="number" class="inline-edit edit-duration-sec" min="0" step="1" placeholder="sec" value="${oldSec}" aria-label="Seconds"><span aria-hidden="true">sec</span></span>`;
    const minInput = cell.querySelector('.edit-duration-min');
    const secInput = cell.querySelector('.edit-duration-sec');
    const save = () => { if (done) return; done = true;
      mutate(() => { piece.duration_min = durationFromMinSec(parseInt(minInput.value, 10), parseInt(secInput.value, 10)); });
    };
    // Enter in either box saves; Esc cancels. Blur cancels only when
    // focus leaves both boxes — tabbing min -> sec must not cancel.
    // Tab out of the pair commits through tabCommit, above.
    [minInput, secInput].forEach((input) => {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') save();
        if (e.key === 'Escape') cancel();
        if (e.key === 'Tab' && ((input === secInput && !e.shiftKey) || (input === minInput && e.shiftKey))) {
          e.preventDefault(); tabCommit(save, e.shiftKey);
        }
        e.stopPropagation();
      });
    });
    cell.addEventListener('focusout', (e) => { if (!cell.contains(e.relatedTarget)) cancel(); });
    minInput.focus(); minInput.select();
    return;
  }
  const old = String(piece[field] || '');
  cell.innerHTML = `<input class="inline-edit" value="${esc(old)}" aria-label="Edit ${field}">`;
  const input = cell.querySelector('input');
  input.focus(); input.select();
  const save = () => { if (done) return; done = true;
    const v = input.value.trim();
    mutate(() => { piece[field] = v; });
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') save();
    if (e.key === 'Escape') cancel();
    if (e.key === 'Tab') { e.preventDefault(); tabCommit(save, e.shiftKey); }
    e.stopPropagation();
  });
  input.addEventListener('blur', cancel);
}
// Tags editor (Notion-style): a dialog listing the program's tags with a
// search box. Tap a tag to toggle it on this piece; type a new name and
// tap "Create" (or Enter) to add it. Changes apply live — no Save step —
// so the dialog rebuilds its own content after every toggle while the
// background list re-renders behind it.
function openTagsDialog(id) {
  const dlg = $('#tags-dialog');
  dlg.dataset.pieceId = id;
  const piece = prog().pieces.find((x) => x.id === id);
  $('#tags-dialog-title').textContent = t('tagsFor', { title: piece?.title || t('pieceWord') });
  $('#tags-search').value = '';
  renderTagsDialog();
  dlg.showModal();
}

function renderTagsDialog() {
  const dlg = $('#tags-dialog');
  const p = prog(); const piece = p?.pieces.find((x) => x.id === dlg.dataset.pieceId);
  if (!piece) return;
  const q = ($('#tags-search').value || '').trim();
  const qLower = q.toLowerCase();
  // Current tags as chips; × removes the tag from this piece only.
  $('#tags-chips').innerHTML = (piece.tags || []).map((tag) =>
    `<span class="tag" style="--tag-color:${esc(colorOf(tag))}">${esc(tag)} <button class="tag-remove" data-tag-remove="${esc(tag)}" aria-label="${esc(t('removeTagAria', { tag }))}">×</button></span>`).join('')
    || `<span class="muted small">${esc(t('noTagsYet'))}</span>`;
  // All program tags, filtered by the search; ticked when on this piece.
  const allTags = [...new Set(p.pieces.flatMap((x) => x.tags || []))].sort();
  const shown = allTags.filter((t) => !qLower || t.toLowerCase().includes(qLower));
  const createRow = q && !allTags.some((t) => t.toLowerCase() === qLower)
    ? `<button class="tag-option tag-create" data-tag-create="${esc(q)}">${esc(t('createTag', { name: q }))}</button>` : '';
  $('#tags-options').innerHTML = shown.map((t) =>
    `<button class="tag-option${(piece.tags || []).includes(t) ? ' selected' : ''}" data-tag-toggle="${esc(t)}"><span class="tag-tick" aria-hidden="true">${(piece.tags || []).includes(t) ? '✓' : ''}</span><span class="tag" style="--tag-color:${esc(colorOf(t))}">${esc(t)}</span></button>`).join('')
    + createRow || `<span class="muted small">${esc(t('noMatchingTag'))}</span>`;
}

function createTagInDialog(name) {
  const piece = prog()?.pieces.find((x) => x.id === $('#tags-dialog').dataset.pieceId);
  if (!piece || !name) return;
  // Case-insensitive dedup: creating "chap. iii." must not spawn a second
  // tag next to the existing "Chap. III.".
  mutate(() => { if (!(piece.tags || []).some((t) => t.toLowerCase() === name.toLowerCase())) piece.tags = [...(piece.tags || []), name]; });
  $('#tags-search').value = '';
  renderTagsDialog();
  $('#tags-search').focus();
}
function openDaysDialog(id) {
  const p = prog(); const piece = p.pieces.find((x) => x.id === id);
  const dlg = $('#days-dialog');
  $('#days-dialog-title').textContent = t('daysFor', { title: piece.title || t('pieceWord'), n: p.num_days });
  $('#days-grid').innerHTML = Array.from({ length: p.num_days }, (_, d) =>
    `<label><input type="checkbox" value="${d}" ${(piece.custom_days || []).includes(d) ? 'checked' : ''}> ${esc(p.day_names[d] || t('dayFallback', { n: d + 1 }))}</label>`).join('');
  dlg.dataset.pieceId = id;
  dlg.showModal();
}
function openNotesDialog(id) {
  const p = prog(); const piece = p.pieces.find((x) => x.id === id);
  $('#notes-text').value = piece.notes || '';
  $('#notes-dialog').dataset.pieceId = id;
  $('#notes-dialog').showModal();
}

// ---------- actions ----------
async function doGenerate(btn) {
  const p = prog(); if (!p) return;
  // Read-only (offline mirror): refuse BEFORE the assignments below
  // touch the document — mutate() refusing afterwards would leave
  // selected_day already reset in memory.
  if (editRefused()) return;
  await guard(btn, async () => {
    routineDay = 0; // a new routine/session opens on day 1 in the day view
    p.selected_day = 0; // persisted by the mutate() below, like the routine
    if (p.mode === 'gap') {
      // Gap mode: one session for today, from the gaps and the play log.
      const session = buildSession(p, todayStr());
      mutate(() => { p.pinned_routine = session; p.is_routine_pinned = true; });
    } else {
      const { exclusion, inclusion } = groupsAsRanks(p);
      // Generation is a time-boxed multi-start search and can hold the
      // thread for over a second on a large program; let the disabled
      // button paint first, or the click looks like it did nothing.
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
      const gen = generateOptimizedRoutine({ num_days: p.num_days, pieces: generationPieces(p) }, exclusion, inclusion, { balanceBy: p.balance_by || 'pieces' });
      generated = gen;
      const maxRows = Math.max(0, ...gen.days.map((d) => d.length));
      const data = Array.from({ length: maxRows }, (_, r) =>
        gen.days.map((day) => (day[r] ? pieceLabel(day[r], p.tag_short_names) : '')));
      mutate(() => {
        p.pinned_routine = { columns: p.day_names, indices: Array.from({ length: maxRows }, (_, i) => `${i + 1}.`), data, tag_distribution: gen.tagDistribution };
        p.is_routine_pinned = true;
      });
    }
    // Take the user to the routine they just generated.
    document.getElementById('generated-routine')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    // On a phone, switch to the routine view they just generated.
    if (window.matchMedia('(max-width: 800px)').matches) setMobileView('routine');
  });
}

async function switchMode(next) {
  if (DEMO) return; // demo has no Drive at all
  if (next === mode && !adapter?.readOnly) return;
  if (next === 'drive') {
    try {
      setStatus('saving', t('statusSigningIn'));
      const drive = makeDriveAdapter();
      const remote = await drive.load();
      if (remote) { doc = normaliseDoc(remote); }
      else { await drive.flush(doc); setStatus('saved', t('statusCreatedInDrive')); }
      if (adapter.destroy) adapter.destroy();
      adapter = drive; mode = 'drive';
      localStorage.setItem('practiae:mode', 'drive');
      setStatus('saved', remote ? t('statusLoadedFromDrive') : t('statusCreatedInDrive'));
    } catch (e) { const msg = String(e.message || e); setStatus('error', msg); return msg; }
  } else {
    if (adapter.destroy) adapter.destroy();
    adapter = createLocalAdapter(); mode = 'local';
    localStorage.setItem('practiae:mode', 'local');
    await adapter.save(doc);
    setStatus('saved', t('statusSavedLocally'));
  }
  syncModeLabel();
  render();
  if (adapter?.readOnly) { showDriveError(readOnlyMessage()); setStatus('readonly'); }
}

function syncModeLabel() {
  // The top badge already names the mode; the foot only reassures
  // Drive users where the data sits, and says nothing otherwise.
  const mn = $('#mode-note');
  if (mn) { mn.hidden = DEMO || mode !== 'drive'; mn.textContent = t('modeNote'); }
  // The installed PWA opens the app directly (no hero), so local mode
  // must offer the Drive connection in-app — the sidebar button is
  // that path. It exists only in local mode: Drive mode is already
  // connected, the demo has no Drive at all.
  const cb = $('#connect-drive-btn');
  if (cb) cb.style.display = (!DEMO && mode === 'local') ? '' : 'none';
}

// Drive sign-in failure at boot: show the reason in a persistent banner
// above the app instead of silently falling back to local mode. The
// banner survives renders and later saves; it hides only on dismiss or
// a successful Drive sign-in.
function showDriveError(detail) {
  const el = $('#drive-error');
  if (!el) return;
  $('#drive-error-detail').textContent = detail || '';
  el.hidden = false;
  syncReadOnlyBar();
}
function hideDriveError() {
  const el = $('#drive-error'); if (el) el.hidden = true;
  syncReadOnlyBar();
}
// The full banner explains read-only once, at the top. It scrolls
// away, and a dismissed banner is gone entirely, so a compact bar
// takes over whenever the banner is not on screen: read-only must
// never be something the user discovers by trying to edit.
let driveBannerOnScreen = false;
function syncReadOnlyBar() {
  const bar = $('#readonly-bar'); const banner = $('#drive-error');
  if (!bar) return;
  bar.hidden = !(adapter?.readOnly && (banner?.hidden || !driveBannerOnScreen));
}
if (typeof IntersectionObserver !== 'undefined') {
  const banner = $('#drive-error');
  if (banner) new IntersectionObserver(([entry]) => {
    driveBannerOnScreen = entry.isIntersecting;
    syncReadOnlyBar();
  }).observe(banner);
}


// One dialog for what prompt/confirm/alert used to do: the browser's
// own "practiae.com says" box is off-brand, untranslated buttons and
// all. Promise-based; Esc and backdrop behave as Cancel.
function uiDialog({ title = '', message = '', input = null, confirmLabel, danger = false, cancel = true }) {
  let dlg = $('#ui-dialog');
  if (!dlg) {
    dlg = document.createElement('dialog'); dlg.id = 'ui-dialog';
    dlg.innerHTML = `<h3 id="ui-dialog-title"></h3><p id="ui-dialog-message"></p>
      <input id="ui-dialog-input" type="text">
      <div class="row ui-dialog-actions"><button class="btn" id="ui-dialog-cancel"></button>
      <button class="btn primary" id="ui-dialog-ok"></button></div>`;
    document.body.append(dlg);
  }
  return new Promise((resolve) => {
    const titleEl = $('#ui-dialog-title'), msgEl = $('#ui-dialog-message'),
      inputEl = $('#ui-dialog-input'), ok = $('#ui-dialog-ok'), cancelBtn = $('#ui-dialog-cancel');
    titleEl.textContent = title; titleEl.hidden = !title;
    msgEl.textContent = message; msgEl.hidden = !message;
    inputEl.hidden = input == null; inputEl.value = input ?? '';
    ok.textContent = confirmLabel || t('saveBtn');
    ok.classList.toggle('danger', danger); ok.classList.toggle('primary', !danger);
    cancelBtn.textContent = t('cancelBtn'); cancelBtn.hidden = !cancel;
    let done = false;
    const finish = (value) => { if (done) return; done = true; dlg.close(); resolve(value); };
    ok.onclick = () => finish(input == null ? true : inputEl.value);
    cancelBtn.onclick = () => finish(input == null ? false : null);
    dlg.oncancel = () => finish(input == null ? false : null);
    inputEl.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); ok.click(); } };
    dlg.showModal();
    if (input != null) { inputEl.focus(); inputEl.select(); } else ok.focus();
  });
}
const uiConfirm = (message, opts = {}) => uiDialog({ message, confirmLabel: opts.label || t('deleteBtn'), danger: true });
const uiAlert = (message) => uiDialog({ message, confirmLabel: t('closeBtn'), cancel: false });

// Delete my data (Settings danger zone): Drive file (if connected) and
// the local copy, then back to the welcome page. Two-step confirm —
// there is no account here, the data is the account.
async function deleteMyData() {
  if (!(await uiConfirm(t('deleteDataConfirm')))) return;
  try {
    if (mode === 'drive' && adapter.deleteData) await adapter.deleteData();
  } catch (e) { setStatus('error', t('deleteFailed', { detail: String(e.message || e) })); return; }
  if (adapter.destroy) adapter.destroy();
  clearDriveToken();
  clearDriveEmail();
  clearDriveMirror();
  clearDrivePending();
  clearLocalData();
  try { localStorage.removeItem('practiae:mode'); } catch {}
  location.href = 'index.html';
}

// Tapping the dimmed area around any dialog closes it, as Cancel
// would; a backdrop click targets the dialog element itself.
document.addEventListener('click', (e) => {
  if (e.target instanceof HTMLDialogElement) e.target.close();
});
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-action]');
  if (!el) return;
  // The static buttons are clickable while the document is still
  // loading (in Drive mode that window spans the sign-in round trip):
  // ignore those clicks instead of crashing on a null doc.
  if (!doc) return;
  const action = el.dataset.action;
  const id = el.dataset.id;
  const p = prog();
  switch (action) {
    // Switching programs clears the tag filter: tag checkboxes are built
    // from the current program's tags only, so a filter from another
    // program would keep filtering with no checkbox to clear it — the
    // list showed 0 pieces and even Add piece stayed invisible.
    case 'switch-program': filterTags = [];
      if (adapter?.readOnly) { browsingProgramId = id; render(); }
      else mutate(() => { doc.current_program_id = id; doc.programs.forEach((x) => { x.is_current = x.id === id; }); });
      break;
    case 'add-program': { const np = blankProgram({ name: t('programN', { n: doc.programs.length + 1 }), order_index: doc.programs.length });
      filterTags = []; mutate(() => { doc.programs.push(np); doc.current_program_id = np.id; }); break; }
    case 'rename-program': { const name = await uiDialog({ title: t('programNamePrompt'), input: p.name }); if (name?.trim()) mutate(() => { p.name = name.trim(); }); break; }
    case 'duplicate-program': { const copy = JSON.parse(JSON.stringify(p));
      copy.id = uid(); copy.name = t('programCopy', { name: p.name }); copy.pieces.forEach((pc) => { pc.id = uid(); });
      // group ids must follow the new piece ids
      const oldToNew = new Map(p.pieces.map((pc, i) => [pc.id, copy.pieces[i].id]));
      for (const k of ['exclusion_groups', 'inclusion_groups']) copy[k] = p[k].map((g) => g.map((x) => oldToNew.get(x)).filter(Boolean));
      filterTags = []; mutate(() => { doc.programs.push(copy); doc.current_program_id = copy.id; }); break; }
    case 'delete-program': if (doc.programs.length > 1 && await uiConfirm(t('deleteProgramConfirm', { name: p.name, n: p.pieces.length }))) {
      filterTags = []; mutate(() => { doc.programs = doc.programs.filter((x) => x.id !== p.id); doc.current_program_id = doc.programs[0].id; }); } break;
    case 'toggle-filter-tags':
      filterTagsCollapsed = !filterTagsCollapsed;
      try { localStorage.setItem('practiae:filter-tags-collapsed', filterTagsCollapsed ? '1' : '0'); } catch {}
      applyFilterTagsCollapsed();
      break;
    case 'add-piece': {
      const np = blankPiece({ title: t('newPieceTitle'), rank: p.pieces.length, perc: 100 });
      mutate(() => { p.pieces.push(np); });
      editPieceTitle(np.id);
      break; }
    case 'insert-piece': {
      // Between two rows, not at the end of a hundred. A half rank puts
      // it under its neighbour and renumber() settles the integers; no
      // tags come with it (the owner's call — a chapter boundary is
      // exactly where you insert, and inheriting would guess wrong
      // half the time). The title opens for editing straight away.
      const above = p.pieces.find((x) => x.id === id);
      if (!above) break;
      const np = blankPiece({ title: t('newPieceTitle'), rank: above.rank + (el.dataset.where === 'before' ? -0.5 : 0.5), perc: 100 });
      mutate(() => { p.pieces.push(np); });
      editPieceTitle(np.id);
      break; }
    case 'delete-piece': if (await uiConfirm(t('deletePieceConfirm'))) mutate(() => {
      p.pieces = p.pieces.filter((x) => x.id !== id);
      for (const k of ['exclusion_groups', 'inclusion_groups']) p[k] = p[k].map((g) => g.filter((x) => x !== id)).filter((g) => g.length >= 2);
    }); break;
    // Double-click to edit on desktop; single tap on touch (no double-tap
    // on a phone). `el` is the field itself — a table cell on desktop,
    // a card element on mobile.
    case 'edit-text': { const tap = window.matchMedia('(max-width: 800px)').matches;
      if (e.detail === 2 || (tap && e.detail === 1)) startTextEdit(el, el.dataset.field, id); break; }
    case 'edit-tags': { const tap = window.matchMedia('(max-width: 800px)').matches;
      if (e.detail === 2 || (tap && e.detail === 1)) openTagsDialog(id); break; }
    case 'routine-day': { const d = +el.dataset.day;
      const r = prog()?.pinned_routine; if (!r || Number.isNaN(d)) break;
      routineDay = Math.max(0, Math.min(d, r.columns.length - 1));
      // The selected day is saved in the document (Drive-synced), so
      // every device opens the routine on the same day.
      if (prog() && prog().selected_day !== routineDay) mutateNoRender(() => { prog().selected_day = routineDay; });
      renderRoutine(); break; }
    case 'routine-day-item': {
      // Gap mode: ticking records the play in the log (persisted); the
      // done state reads the log, so it survives reloads. Frequency mode
      // stores the mark on the pinned routine — also persisted.
      if (prog()?.mode === 'gap' && el.dataset.pieceId) {
        const id = el.dataset.pieceId;
        const today = todayStr();
        mutate(() => {
          const idx = p.play_log.findIndex((e) => e.date === today && e.piece_id === id);
          if (idx >= 0) p.play_log.splice(idx, 1);
          else p.play_log.push({ date: today, piece_id: id });
        });
      } else {
        const key = doneKey(+el.dataset.day, el.dataset.piece);
        mutate(() => {
          const r = p.pinned_routine; if (!r) return;
          const done = new Set(r.done || []);
          if (done.has(key)) done.delete(key); else done.add(key);
          r.done = [...done];
        });
      }
      break; }
    case 'routine-clear-done': {
      if (prog()?.mode === 'gap') {
        const today = todayStr();
        const ids = new Set((prog()?.pinned_routine?.ids || []).flat().filter(Boolean));
        mutate(() => { p.play_log = p.play_log.filter((e) => !(e.date === today && ids.has(e.piece_id))); });
      } else {
        const dayPrefix = `${+el.dataset.day}::`;
        mutate(() => { const r = p.pinned_routine; if (r?.done) r.done = r.done.filter((k) => !k.startsWith(dayPrefix)); });
      }
      break; }
    case 'switch-view': setMobileView(el.dataset.view); break;
    case 'routine-view': setRoutineView(el.dataset.view); break;
    case 'routine-cell': { const piece = el.dataset.piece;
      pinnedPiece = pinnedPiece === piece ? null : piece; applyHighlight(pinnedPiece); break; }
    case 'edit-days': openDaysDialog(id); break;
    case 'edit-notes': openNotesDialog(id); break;
    case 'generate': await doGenerate(el); break;
    case 'unpin': mutate(() => { p.pinned_routine = null; p.is_routine_pinned = false; }); break;
    case 'copy-routine': { if (!p.pinned_routine) break;
      // TSV, not a bullet list: pasting into Google Sheets / Excel splits
      // on tabs, so each day lands in its own column. First column is the
      // row number, matching the table's row headers; first row is the day
      // names. Labels are sanitized — a tab or newline inside a title
      // would break the grid.
      const r = p.pinned_routine;
      const cell = (v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ');
      const lines = [['', ...r.columns].map(cell).join('\t'),
        ...r.data.map((row, i) => [r.indices?.[i] ?? `${i + 1}.`, ...row].map(cell).join('\t'))];
      await navigator.clipboard.writeText(lines.join('\n'));
      el.textContent = t('copiedBtn'); setTimeout(render, 1200); break; }
    case 'export-json': download(`${p.name.replace(/\s+/g, '_')}.json`, JSON.stringify(doc, null, 2)); break;
    case 'import-json': $('#import-file').click(); break;
    case 'start-group': groupDraft = { kind: el.dataset.kind, selected: new Set() }; groupSearch = ''; renderGroups();
      // The picker renders below both sections, often off screen:
      // opening it without moving reads as a dead click. Bring it
      // into view and put the cursor in its search field.
      $('#group-draft')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      $('#group-search')?.focus({ preventScroll: true }); break;
    case 'cancel-group': groupDraft = { kind: null, selected: new Set() }; groupSearch = ''; renderGroups(); break;
    case 'save-group': if (groupDraft.selected.size < 2) { await uiAlert(t('pickTwoPieces')); break; }
      mutate(() => { p[groupDraft.kind].push([...groupDraft.selected]); groupDraft = { kind: null, selected: new Set() }; groupSearch = ''; }); break;
    case 'delete-group': mutate(() => { p[el.dataset.kind].splice(+el.dataset.index, 1); }); break;
    case 'sign-out-drive': clearDriveToken(); clearDriveMirror(); clearDrivePending(); browsingProgramId = null; if (mode === 'drive') await switchMode('local'); setStatus('saved', t('statusSignedOut')); break;
    case 'retry-drive': {
      // Progress, immediately: the reconnect can redirect away or
      // take seconds, and a dead button reads as a dead click.
      const retryHtml = el.innerHTML;
      el.disabled = true; el.textContent = t('statusConnectingDrive');
      setStatus('saving', t('statusConnectingDrive'));
      // From the read-only mirror, a plain switchMode would load
      // the mirror again (load() prefers it over navigating away)
      // and Retry would loop forever — reconnect() forces the
      // interactive sign-in instead. In the usual case the redirect
      // navigates away and nothing below runs; the returning page
      // boots live on the fragment token.
      if (adapter?.kind === 'drive' && adapter.readOnly && adapter.reconnect) {
        const drive = adapter;
        try {
          const remote = await drive.reconnect();
          if (adapter !== drive) break; // signed out while reconnecting
          if (remote) adoptDriveDoc(remote);
          hideDriveError();
        } catch (e) { if (adapter === drive) setStatus('error', String(e.message || e)); }
        el.disabled = false; el.innerHTML = retryHtml;
        break;
      }
      hideDriveError(); const err = await switchMode('drive');
      // switchMode returns the raw failure message (the save status adds
      // a "Save failed: " prefix, which does not belong in the banner).
      if (mode !== 'drive' && err) showDriveError(err); break; }
    case 'connect-drive': { const err = await switchMode('drive');
      if (mode !== 'drive' && err) showDriveError(err); break; }
    case 'toggle-programs': setProgramsCollapsed(!programsCollapsed); break;
    case 'edit-tag': editingTag = el.dataset.tag; tagEditFocusPending = true; renderFilterTags(prog()); break;
    case 'confirm-tag-rename': confirmTagEdit(); break;
    case 'cancel-tag-rename': cancelTagRename(); break;
    case 'reset-tag-color': resetTagColor(el.dataset.tag); break;
    case 'goto-routine':
      // Skip the pieces list: on the phone the routine is the other
      // view; on desktop it is a smooth scroll past the pieces.
      if (window.matchMedia('(max-width: 800px)').matches) setMobileView('routine');
      else $('#routine-view')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      break;
    case 'dismiss-drive-error': hideDriveError(); break;
    case 'open-settings': { renderSettings(); const dlg = $('#settings-dialog'); dlg.showModal();
      // iOS focuses the first control, and a focused <select> opens
      // its picker unasked. Focus the dialog itself instead.
      dlg.focus(); break; }
    case 'set-theme': setTheme(el.dataset.value); renderSettings(); break;
    case 'set-language': setLang(el.dataset.value); render(); renderSettings(); break;
    case 'open-program-settings': renderProgramSettings(); $('#program-settings-dialog').showModal(); break;
    case 'cycle-step': setCycleDays(p.num_days + (+el.dataset.delta || 0)); break;
    case 'session-step': {
      const input = $('#session-minutes');
      if (input) { input.value = String((+input.value || 60) + (+el.dataset.delta || 0)); input.dispatchEvent(new Event('change', { bubbles: true })); }
      break; }
    case 'set-schedule-mode': {
      const next = el.dataset.value === 'gap' ? 'gap' : 'frequency';
      if (next === p.mode) break;
      // Switching modes converts every piece (perc <-> gap) and clears
      // the pinned routine; the play log is kept.
      mutate(() => { convertMode(p, next); });
      renderProgramSettings();
      break; }
    case 'set-balance-by':
      // Applies on the next Generate; the existing routine is untouched.
      mutateNoRender(() => { p.balance_by = el.dataset.value === 'duration' ? 'duration' : 'pieces'; });
      renderProgramSettings();
      break;
    case 'day-name-preset':
      mutateNoRender(() => { p.day_names = presetDayNames(el.dataset.preset, p.num_days); });
      renderProgramSettings();
      break;
    case 'delete-data': await deleteMyData(); break;
    // Dialog Close/Cancel buttons (no inline onclick — those are blocked
    // by the CSP, see the dialogs in app.html).
    case 'close-dialog': el.closest('dialog')?.close(); break;
  }
});

document.addEventListener('input', (e) => {
  if (!doc) return;
  const slider = e.target.closest('[data-piece-slider]');
  if (slider) {
    const p = prog(); const piece = p.pieces.find((x) => x.id === slider.dataset.pieceSlider);
    if (!piece) return;
    if (editRefused()) { slider.value = String(piece.perc); return; }
    // The native step is 1% (see utils.js): the day grid is enforced
    // here, in JS, and both sliders are set to the snapped value.
    const nextPerc = snapPerc(+slider.value, p.num_days);
    // Fixed days and the slider are alternative controls. Moving to a
    // different day count deactivates the fixed days; a nudge that snaps
    // back to their count leaves the fixed schedule intact.
    if (!piece.custom_days?.length
        || freqDays(nextPerc, p.num_days) !== freqDays(piece.perc, p.num_days)) {
      piece.custom_days = null;
      piece.perc = nextPerc;
    }
    // Both copies of the slider (table row + mobile card) show the same
    // value, so update every visible one for this piece. The row label
    // shows "N days"; the card shows "N / M days".
    $$(`[data-piece-slider="${slider.dataset.pieceSlider}"]`).forEach((s) => {
      s.value = String(piece.perc);
      const val = s.closest('.perc-wrap')?.querySelector('.perc-val');
      if (val) val.textContent = s.closest('.piece-card')
        ? `${freqDays(piece.perc, p.num_days)} / ${p.num_days}`
        : freqLabel(piece.perc, p.num_days);
    });
    $$(`[data-action="edit-days"][data-id="${piece.id}"]`).forEach((b) => {
      b.innerHTML = daysButtonContent(piece, p);
      b.title = daysButtonLabel(piece); b.setAttribute('aria-label', b.title);
    });
    $('#pieces-per-day').textContent = t('perDayApprox', { x: piecesPerDay(p).toFixed(2) });
    persist();
    return;
  }
  const ft = e.target.closest('[data-filter-tag]');
  if (ft) {
    filterTags = $$('[data-filter-tag]:checked').map((c) => c.dataset.filterTag);
    renderPieces();
    return;
  }
  const dp = e.target.closest('[data-draft-piece]');
  if (dp) { dp.checked ? groupDraft.selected.add(dp.dataset.draftPiece) : groupDraft.selected.delete(dp.dataset.draftPiece); updateDraftBar(); }
});
document.addEventListener('input', (e) => {
  if (!doc) return;
  if (e.target.id === 'search-pieces') { searchQuery = e.target.value.trim().toLowerCase(); renderPieces(); }
  if (e.target.id === 'group-search') { groupSearch = e.target.value; groupSearchFocusPending = true; renderGroups(); }
});
document.addEventListener('change', (e) => {
  if (!doc) return;
  // Colour swatches commit on change (the picker closing), never on
  // input: committing mid-pick would re-render and destroy the input
  // the picker is anchored to.
  const tc = e.target.closest('[data-tag-color]');
  if (tc) { setTagColor(tc.dataset.tagColor, tc.value); return; }
  if (e.target.id === 'hide-zero') { const p = prog(); mutate(() => { p.hide_zero = e.target.checked; }); }
  if (e.target.id === 'tag-dist-mode') { chartMode = e.target.checked ? 'duration' : 'count'; renderRoutine(); }
  if (e.target.id === 'session-minutes') {
    const p = prog();
    mutateNoRender(() => { p.session_minutes = Math.max(5, Math.min(480, Math.round(+e.target.value || 60))); });
    e.target.value = String(p.session_minutes);
    renderPieces(); // the session cap shows in the badge and the summary row
  }
  if (e.target.matches('[data-piece-gap]')) {
    const p = prog();
    const piece = p.pieces.find((x) => x.id === e.target.dataset.pieceGap);
    if (!piece) return;
    // Re-render: the "every N days" label and the due status update.
    mutate(() => { piece.gap = Math.max(0, Math.min(30, Math.round(+e.target.value || 0))); });
  }
  if (e.target.id === 'num-days') setCycleDays(parseInt(e.target.value, 10));
  if (e.target.matches('[data-day-name]')) {
    const p = prog(); const i = +e.target.dataset.dayName;
    const name = e.target.value.trim() || t('dayFallback', { n: i + 1 });
    mutateNoRender(() => { p.day_names[i] = name; });
    e.target.value = p.day_names[i];
  }
  if (e.target.id === 'import-file' && e.target.files?.[0]) {
    if (editRefused()) { e.target.value = ''; return; }
    const file = e.target.files[0];
    file.text().then((text) => {
      try { doc = normaliseDoc(JSON.parse(text)); filterTags = []; persist(); render(); }
      catch { uiAlert(t('invalidImport')); }
    });
    e.target.value = '';
  }
});

$('#days-save')?.addEventListener('click', () => {
  const dlg = $('#days-dialog'); const id = dlg.dataset.pieceId;
  const days = $$('#days-grid input:checked').map((c) => +c.value);
  mutate(() => {
    const p = prog(); const piece = p.pieces.find((x) => x.id === id);
    if (piece) setCustomDays(piece, days, p.num_days);
  });
  dlg.close();
});
$('#notes-save')?.addEventListener('click', () => {
  const dlg = $('#notes-dialog'); const id = dlg.dataset.pieceId;
  mutate(() => { const piece = prog().pieces.find((x) => x.id === id); if (piece) piece.notes = $('#notes-text').value; });
  dlg.close();
});
function renderSettings() {
  const account = (mode === 'drive' && !DEMO) ? `
    <div class="settings-account-block" id="drive-account-row"><span>${esc(t('driveAccountLabel'))}</span>
      <div class="settings-account"><strong>${esc(getStoredDriveEmail() || '—')}</strong>
      <button class="btn small" data-action="sign-out-drive">${esc(t('signOutDrive'))}</button></div></div>` : '';
  $('#settings-body').innerHTML = `
    <div class="setting-row"><span>${esc(t('themeLabel'))}</span>
      ${segmented('set-theme', getTheme(), [['system', t('themeSystem')], ['light', t('themeLight')], ['dark', t('themeDark')]])}</div>
    <div class="setting-row"><span>${esc(t('languageLabel'))}</span>
      ${segmented('set-language', getLang(), [['en', 'EN'], ['fr', 'FR'], ['es', 'ES']])}</div>
    ${account}`;
}
// Settings: theme and language apply live and persist — no Save step.
  // The OAuth client id is not user-facing; a self-hoster overrides it
  // with ?client_id= (js/config.js).
// Tags dialog: live-apply toggles (a mutate() re-renders the background
// list; the dialog rebuilds its own content so it stays open and in sync).
$('#tags-dialog')?.addEventListener('click', (e) => {
  const piece = prog()?.pieces.find((x) => x.id === $('#tags-dialog').dataset.pieceId);
  if (!piece) return;
  const toggle = e.target.closest('[data-tag-toggle]');
  const remove = e.target.closest('[data-tag-remove]');
  const create = e.target.closest('[data-tag-create]');
  if (toggle) {
    const t = toggle.dataset.tagToggle;
    mutate(() => { piece.tags = (piece.tags || []).includes(t) ? piece.tags.filter((x) => x !== t) : [...(piece.tags || []), t]; });
    renderTagsDialog();
  } else if (remove) {
    const t = remove.dataset.tagRemove;
    mutate(() => { piece.tags = (piece.tags || []).filter((x) => x !== t); });
    renderTagsDialog();
  } else if (create) {
    createTagInDialog(create.dataset.tagCreate);
  }
});
$('#tags-search')?.addEventListener('input', () => renderTagsDialog());
$('#tags-search')?.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const q = e.target.value.trim();
  if (!q) return;
  const p = prog();
  if (p.pieces.flatMap((x) => x.tags || []).some((t) => t.toLowerCase() === q.toLowerCase())) return; // exact match exists — tap its row to toggle
  createTagInDialog(q);
});

// ---------- boot ----------
async function boot() {
  // Ask the browser not to evict the app shell, local data, or Drive
  // mirror under storage pressure. Best effort: some browsers grant
  // this only to installed or frequently used sites.
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch {}
  // Preferences first, so the first paint is already in the right
  // language and theme. setLang also applies the static translations.
  applyTheme(getTheme());
  setLang(getLang());
  // The app's own icons (the settings gear in the sidebar): the welcome
  // page renders its icons itself, the app renders its own here.
  document.querySelectorAll('[data-icon]').forEach((el) => {
    el.innerHTML = lucideIcon(el.dataset.icon, +(el.dataset.size || 22));
  });
  applyProgramsCollapsed();
  if (DEMO) document.body.classList.add('demo');
  // Drive boot takes network time, and the static shell defaults to
  // Local with empty programs — showing it reads as a fall into local
  // mode (the owner's Retry screenshots). Name the mode, hide the
  // shell, show the connection instead.
  let bootLoading = null;
  if (mode === 'drive' && !DEMO) {
    syncModeLabel();
    setStatus('saving', t('statusConnectingDrive'));
    bootLoading = document.createElement('div');
    bootLoading.className = 'boot-loading';
    bootLoading.setAttribute('role', 'status');
    bootLoading.innerHTML = `${lucideIcon('loader-circle', 22)}<span>${esc(t('statusConnectingDrive'))}</span>`;
    document.querySelector('main')?.before(bootLoading);
    document.body.classList.add('booting');
  }
  try {
    if (mode === 'drive' && !DEMO) {
      adapter = makeDriveAdapter();
      const remote = await adapter.load();
      doc = remote ? normaliseDoc(remote) : null;
      // The load may have just refreshed the cached account address.
    } else {
      doc = normaliseDoc(await adapter.load());
    }
  } catch (e) {
    // Drive unavailable (not signed in / origin not authorised): fall back
    // to local data rather than showing a blank page — but keep the reason
    // visible in the banner above the app instead of silently landing in
    // local mode (the final setStatus below would overwrite the error).
    setStatus('error', String(e.message || e));
    adapter = createLocalAdapter(); mode = 'local';
    doc = normaliseDoc(await adapter.load());
    showDriveError(String(e.message || e));
  }
  if (!doc || !doc.programs.length) {
    try {
      const res = await fetch('data/default_routine.json');
      doc = seedFromDefault(await res.json());
    } catch { doc = normaliseDoc({ programs: [blankProgram({ name: 'Toutes les pièces' })] }); }
    await adapter.save(doc);
  }
  bootLoading?.remove(); document.body.classList.remove('booting');
  if (heroLocalSwitch) await switchMode('local');
  syncModeLabel();
  setRoutineView(routineView);
  applyFilterTagsCollapsed();
  setStatus('saved', DEMO ? t('statusDemo') : mode === 'drive' ? t('statusLoadedFromDrive') : t('statusSavedLocally'));
  render();
  if (adapter?.readOnly) { showDriveError(readOnlyMessage()); setStatus('readonly'); }
}
// Exit policy (as in DeLaClaw): a change made just before the tab is
// hidden or closed must not die inside the Drive save debounce —
// flush the pending save instead. Non-interactive: an expiring token
// must never redirect a closing tab to sign-in; the change then waits
// for the next session's save like any other failed save.
function flushOnExit() {
  if (DEMO || mode !== 'drive' || !doc || !adapter.flush) return;
  adapter.flush(doc, false).catch(() => {});
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushOnExit(); });
window.addEventListener('pagehide', flushOnExit);

boot();
