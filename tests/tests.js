// Node tests for the front-only Practiae port. Run: node tests/tests.js
// Generation is randomised (random start day, as in utils.py), so tests
// assert invariants that hold on every run, over several repetitions.
import assert from 'node:assert/strict';
import { generateRoutine, pieceLabel, parseDayPattern, computeTagDistribution, tagColor, mixHex, defaultTagShortName, tagShortName, sanitizeTagShortName, TAG_SHORT_NAME_MAX } from '../js/generate.js';
import { tagChartHTML, tagChartLegendHTML, textOn } from '../js/chart.js';
import { optimizeRoutine, analyseRoutine, generateOptimizedRoutine } from '../js/optimize.js';
import { monLikeProgram } from './mon-like-program.mjs';
import { normaliseDoc, normaliseProgram, blankProgram, seedFromDefault, groupsAsRanks, generationPieces, setCustomDays, percToGap, gapToPerc, convertMode } from '../js/store.js';
import { buildSession, pieceStatus, dueLabel, todayStr, daysBetween, formatDayLabel, lastPlayedById, playedIdsOn } from '../js/session.js';
import { formatDuration, parseDuration, freqDays, snapPerc, freqLabel, durationFromMinSec } from '../js/utils.js';
import { t, setLang, getLang, setTheme, getTheme, applyTheme, STRINGS, LANGS } from '../js/prefs.js';
import { signInErrorMessage, parseRedirectHash, writeDriveMirror, readDriveMirror, clearDriveMirror, mergePendingDoc, driveFailureReason, waitUntilTabUsable } from '../js/adapters/drive.js';
import { splitDoc, assembleDoc } from '../js/parts.js';
import { readFileSync, existsSync, readdirSync } from 'node:fs';

const mkPiece = (over) => ({ id: over.id ?? `p${over.rank}`, rank: over.rank, title: over.title ?? `Piece ${over.rank}`,
  composer: over.composer ?? '', perc: over.perc ?? 100, tags: over.tags ?? [], day_pattern: over.day_pattern ?? null,
  notes: '', duration_min: over.duration_min ?? 0 });
const mkProg = (pieces, numDays = 8) => ({ num_days: numDays, pieces });

let passed = 0;
function check(name, fn) { fn(); passed++; console.log(`ok - ${name}`); }

// 100% pieces appear every day, 50% appear on ~half the days, 0% never.
check('frequency counts match perc', () => {
  for (let run = 0; run < 10; run++) {
    const pieces = [mkPiece({ rank: 0, perc: 100 }), mkPiece({ rank: 1, perc: 50 }), mkPiece({ rank: 2, perc: 0 })];
    const { days } = generateRoutine(mkProg(pieces));
    assert.equal(days.flat().filter((p) => p.rank === 0).length, 8);
    assert.equal(days.flat().filter((p) => p.rank === 1).length, 4);
    assert.equal(days.flat().filter((p) => p.rank === 2).length, 0);
    // never twice on the same day
    for (const day of days) assert.equal(new Set(day.map((p) => p.rank)).size, day.length);
  }
});

// Fixed day patterns are honoured exactly and never moved by groups.
check('fixed day_pattern honoured', () => {
  const pieces = [mkPiece({ rank: 0, perc: 100, day_pattern: [0, 2, 6] }), mkPiece({ rank: 1, perc: 100 })];
  const { days } = generateRoutine(mkProg(pieces));
  assert.deepEqual(days.map((d, i) => (d.some((p) => p.rank === 0) ? i : -1)).filter((i) => i >= 0), [0, 2, 6]);
});

// Exclusion: two movable pieces in a group never share a day.
check('exclusion groups separate movable pieces', () => {
  for (let run = 0; run < 10; run++) {
    const pieces = [mkPiece({ rank: 0, perc: 50 }), mkPiece({ rank: 1, perc: 50 }), mkPiece({ rank: 2, perc: 50 })];
    const { days } = generateRoutine(mkProg(pieces), [[0, 1]], []);
    for (const day of days) assert.ok(!(day.some((p) => p.rank === 0) && day.some((p) => p.rank === 1)), 'excluded pair co-occurred');
  }
});

// Inclusion: grouped pieces share exactly the same days.
check('inclusion groups share days', () => {
  for (let run = 0; run < 10; run++) {
    const pieces = [mkPiece({ rank: 0, perc: 50 }), mkPiece({ rank: 1, perc: 25 }), mkPiece({ rank: 2, perc: 100 })];
    const { days } = generateRoutine(mkProg(pieces), [], [[0, 1]]);
    const d0 = days.map((d, i) => (d.some((p) => p.rank === 0) ? i : -1)).filter((i) => i >= 0);
    const d1 = days.map((d, i) => (d.some((p) => p.rank === 1) ? i : -1)).filter((i) => i >= 0);
    assert.deepEqual(d0, d1);
  }
});

check('pieceLabel matches Piece.__str__ (Chap./Mod. + Répertoire)', () => {
  assert.equal(pieceLabel({ title: 'Étude', composer: 'Chopin', tags: ['Chap. III. Mod. 1'] }), '[III. 1] Étude, Chopin');
  assert.equal(pieceLabel({ title: 'X', composer: '', tags: ['Répertoire'] }), '[Rép] X');
  assert.equal(pieceLabel({ title: 'X', composer: 'Y', tags: [] }), 'X, Y');
});

check('tag short names: defaults, overrides, hidden, several chips', () => {
  assert.equal(defaultTagShortName('Chap. III. Mod. 1'), 'III. 1');
  assert.equal(defaultTagShortName('Répertoire'), 'Rép');
  assert.equal(defaultTagShortName('Gammes'), '');
  assert.equal(defaultTagShortName('Chap. III.'), '');
  // Every nonblank tag chips, in tag order; a hidden default stays out.
  assert.equal(pieceLabel({ title: 'X', composer: 'Y', tags: ['Gammes', 'Répertoire', 'Chap. I. Mod. 2'] },
    { Gammes: 'Gam', 'Répertoire': '' }), '[Gam] [I. 2] X, Y');
  assert.equal(pieceLabel({ title: 'X', tags: ['Gammes'] }), 'X');
  assert.equal(tagShortName('Répertoire', { 'Répertoire': 'Rep!' }), 'Rep!');
  // Brackets are chip syntax, never content; length is capped.
  assert.equal(sanitizeTagShortName(' [a]  b '), 'a b');
  assert.equal(sanitizeTagShortName('x'.repeat(40)).length, TAG_SHORT_NAME_MAX);
});

check('tag_short_names normalise: live tags only, sanitised, hidden kept', () => {
  const p = normaliseProgram({ pieces: [{ title: 'A', tags: ['Gammes', 'Répertoire'] }],
    tag_short_names: { Gammes: ' [Gam] ', 'Répertoire': '', Ghost: 'G', Bad: 3 } });
  assert.deepEqual(p.tag_short_names, { Gammes: 'Gam', 'Répertoire': '' });
  assert.deepEqual(blankProgram().tag_short_names, {});
  assert.deepEqual(normaliseProgram({ pieces: [] }).tag_short_names, {});
});

check('parseDayPattern', () => {
  assert.deepEqual(parseDayPattern('0,2,6', 8), [0, 2, 6]);
  assert.deepEqual(parseDayPattern('1-3', 8), [1, 2, 3]);
  assert.equal(parseDayPattern('', 8), null);
  assert.deepEqual(parseDayPattern('0, 99', 8), [0]);
});

check('tag distribution sums to per-day piece counts', () => {
  const pieces = [mkPiece({ rank: 0, perc: 100, tags: ['A'], duration_min: 10 }), mkPiece({ rank: 1, perc: 100, tags: ['A', 'B'], duration_min: 5 })];
  const { days, tagDistribution } = generateRoutine(mkProg(pieces));
  assert.deepEqual(tagDistribution.tags, ['A', 'B']);
  days.forEach((_, d) => {
    assert.equal(tagDistribution.by_count.A[d], 2);
    assert.equal(tagDistribution.by_count.B[d], 1);
    assert.equal(tagDistribution.by_duration.A[d], 15);
  });
  assert.equal(computeTagDistribution(days).tags.length, 2);
});

// Tag colours: one distinct shade per module inside a chapter, so the
// chart's stacked bars read as per-tag segments, not one band per chapter.
check('tag colours shade by module and stay distinct', () => {
  const base = tagColor('Chap. III.');
  assert.equal(base, '#5A178A');
  const shades = [1, 2, 3, 4, 5, 6].map((n) => tagColor(`Chap. III. Mod. ${n}`));
  assert.equal(new Set(shades).size, 6);
  assert.ok(!shades.includes(base));
  // Lightness rises with the module number (mixHex toward white).
  const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255); };
  for (let i = 1; i < shades.length; i++) assert.ok(lum(shades[i]) > lum(shades[i - 1]));
  assert.equal(mixHex('#000000', 0.5), '#808080');
  // Tags outside any chapter get stable, distinct colours.
  assert.notEqual(tagColor('Gammes'), tagColor('Répertoire'));
  assert.equal(tagColor('Gammes'), tagColor('Gammes'));
  // Text on a segment is dark on light shades, white on dark ones.
  assert.equal(textOn('#5A178A'), '#ffffff');
  assert.equal(textOn('#f2e6ff'), '#1c1a17');
});

check('tag chart shows values, shares and a legend with cycle totals', () => {
  const td = { tags: ['A', 'B'], by_count: { A: [4, 1], B: [2, 3] }, by_duration: { A: [40, 10], B: [20, 30] },
    tag_colors: { A: '#5A178A', B: '#FB3300' } };
  const dayTotals = [{ pieces: 6, minutes: 60 }, { pieces: 4, minutes: 40 }];
  const html = tagChartHTML({ tagDistribution: td, columns: ['Jour 1', 'Jour 2'], mode: 'count', dayTotals });
  assert.ok(html.includes('tag-dist-segment-value')); // tall segments carry their value
  assert.ok(html.includes('A: 4 pieces (67% of the day)')); // tooltip with the day share
  assert.ok(html.includes('title="A: 4 pieces (67% of the day)"')); // touch fallback
  const legend = tagChartLegendHTML(td, 'count');
  assert.ok(legend.indexOf('A <b>5</b>') < legend.indexOf('B <b>5</b>')); // totals, then name
  const legendDur = tagChartLegendHTML(td, 'duration');
  assert.ok(legendDur.includes('A <b>50 min</b>'));
});

check('store: Flask rank groups convert to id groups on import', () => {
  const doc = normaliseDoc({ programs: [{ name: 'P', num_days: 4, pieces: [
    { title: 'A', perc: 100 }, { title: 'B', perc: 100 } ],
    exclusion_groups: [[0, 1]], inclusion_groups: [] }] });
  const p = doc.programs[0];
  assert.equal(p.exclusion_groups.length, 1);
  assert.deepEqual(p.exclusion_groups[0], [p.pieces[0].id, p.pieces[1].id]);
  const { exclusion } = groupsAsRanks(p);
  assert.deepEqual(exclusion, [[0, 1]]);
});

check('store: bundled default routine seeds one program', () => {
  const raw = JSON.parse(readFileSync(new URL('../data/default_routine.json', import.meta.url), 'utf8'));
  const doc = seedFromDefault(raw);
  assert.equal(doc.programs.length, 1);
  assert.equal(doc.programs[0].pieces.length, 98);
  assert.equal(doc.programs[0].num_days, 16);
  assert.equal(doc.programs[0].day_names.length, 16);
  assert.ok(doc.programs[0].pieces.every((p) => p.id && p.rank >= 0));
});

// The routine day view's selected day is document state (Drive-synced):
// it survives normalisation and is clamped to the cycle.
check('store: selected_day is kept and clamped', () => {
  assert.equal(normaliseProgram({ num_days: 8, selected_day: 3 }).selected_day, 3);
  assert.equal(normaliseProgram({ num_days: 8, selected_day: 99 }).selected_day, 7);
  assert.equal(normaliseProgram({ num_days: 8 }).selected_day, 0);
  assert.equal(blankProgram().selected_day, 0);
});

// Fixed days are the schedule, so their count drives perc. This also
// repairs a document saved with the old, independent slider value;
// clearing the days keeps the count, now freely placed.
check('store: fixed days drive frequency on load, edit, generation and mode switch', () => {
  const p = normaliseProgram({ num_days: 16, pieces: [
    { title: 'Extensions', perc: 100, custom_days: [15, 0, 3, 3, 6, 9, 12, 99] },
  ] });
  const pc = p.pieces[0];
  assert.deepEqual(pc.custom_days, [0, 3, 6, 9, 12, 15]);
  assert.equal(pc.perc, 37.5); // 6 of 16 days, not the stored 100%
  setCustomDays(pc, [], 16);
  assert.equal(pc.custom_days, null);
  assert.equal(pc.perc, 37.5);
  setCustomDays(pc, [0, 4, 8, 12], 16);
  assert.equal(pc.perc, 25);
  pc.perc = 0; // even a stale in-memory value cannot suppress fixed days
  assert.equal(generationPieces(p)[0].perc, 25);
  assert.deepEqual(generationPieces(p)[0].day_pattern, [0, 4, 8, 12]);
  convertMode(p, 'gap');
  assert.equal(pc.gap, 3);
  pc.gap = 0;
  convertMode(p, 'frequency');
  assert.deepEqual(pc.custom_days, [0, 4, 8, 12]);
  assert.equal(pc.perc, 25);
});

// Frequency-mode done marks are stored on the pinned routine and
// survive normalisation as a clean string array.
check('store: pinned routine done marks are kept and sanitised', () => {
  const p = normaliseProgram({ num_days: 8, pinned_routine: { columns: ['Jour 1'], indices: ['1.'], data: [['A']], done: ['0::A', '0::A', 5, '1::B'] } });
  assert.deepEqual(p.pinned_routine.done, ['0::A', '1::B']);
  const q = normaliseProgram({ num_days: 8, pinned_routine: { columns: [], indices: [], data: [] } });
  assert.equal('done' in q.pinned_routine, false);
});

// ---------- storage split (js/parts.js, schema v2) ----------
// The document is stored as parts so a save moves only what changed.
// Round trip must be exact: split -> assemble -> normalise returns the
// normalised document, for a frequency program (done marks on the
// routine) and a gap program (session without a done key) alike.
check('parts: split/assemble round trip is exact', () => {
  const today = todayStr();
  const doc = normaliseDoc({ programs: [
    { name: 'Freq', num_days: 8, selected_day: 3,
      pieces: [{ title: 'A', perc: 100 }, { title: 'B', perc: 50 }],
      pinned_routine: { columns: ['Jour 1'], indices: ['1.'], data: [['A']], tag_distribution: {}, done: ['0::A'] },
      is_routine_pinned: true },
    { name: 'Gap', num_days: 8, mode: 'gap',
      pieces: [{ title: 'C', gap: 2 }],
      pinned_routine: { date: today, items: [] }, is_routine_pinned: true },
  ], current_program_id: null });
  doc.programs[0].play_log = [{ date: today, piece_id: doc.programs[0].pieces[0].id }];
  const bodies = new Map(splitDoc(doc).map((part) => [part.key, part.body]));
  assert.deepEqual(normaliseDoc(assembleDoc(bodies)), doc);
});

check('parts: inventory, settings content, done marks in the day part', () => {
  const doc = normaliseDoc({ programs: [
    { name: 'One', pieces: [{ title: 'A' }], pinned_routine: { columns: [], indices: [], data: [], done: ['0::A'] } },
    { name: 'Two', pieces: [{ title: 'B' }] },
  ] });
  const parts = splitDoc(doc);
  assert.equal(parts.length, 1 + 2 * 4);
  assert.deepEqual(parts.map((p) => p.name).sort(),
    ['day_to_day.json', 'day_to_day.json', 'pieces.json', 'pieces.json', 'program.json', 'program.json', 'routine.json', 'routine.json', 'settings.json']);
  const settings = parts[0].body;
  assert.equal(settings.kind, 'settings');
  assert.equal(settings.schema_version, '2.1.0');
  assert.equal(settings.current_program_id, doc.current_program_id);
  assert.deepEqual(settings.programs.map((p) => p.name), ['One', 'Two']);
  // Per-device preferences (table vs day-by-day view) are NOT data:
  // they stay in localStorage and must never land in settings.json.
  assert.ok(!Object.keys(settings).some((k) => /view|theme|lang/i.test(k)));
  const [id1] = [doc.programs[0].id];
  const routine = parts.find((p) => p.key === `routine:${id1}`).body;
  const day = parts.find((p) => p.key === `day:${id1}`).body;
  assert.ok(!('done' in routine.routine)); // done marks moved out of the routine part
  assert.deepEqual(day.done, ['0::A']);
  // A routine without a done key records done: null, so assembly does
  // not invent the key.
  const gapDoc = normaliseDoc({ programs: [{ name: 'G', mode: 'gap', pinned_routine: { date: '2026-12-02', items: [] } }] });
  const gapDay = splitDoc(gapDoc).find((p) => p.key.startsWith('day:')).body;
  assert.equal(gapDay.done, null);
  const back = assembleDoc(new Map(splitDoc(gapDoc).map((p) => [p.key, p.body])));
  assert.ok(!('done' in back.programs[0].pinned_routine));
});

check('parts: missing parts degrade to empty defaults', () => {
  const empty = assembleDoc(new Map());
  assert.deepEqual(empty.programs, []);
  const settingsOnly = new Map([['settings', { kind: 'settings', schema_version: '2.0.0', current_program_id: 'x', programs: [{ id: 'x', name: 'X', order_index: 0 }] }]]);
  const doc = assembleDoc(settingsOnly);
  assert.equal(doc.programs.length, 1);
  assert.deepEqual(doc.programs[0].pieces, []);
  assert.equal(doc.programs[0].pinned_routine, null);
});

// Local adapter: a v1 single-key document migrates to v2 part keys on
// load, and a tick-sized change afterwards rewrites exactly one key.
// (Awaits first, assertions in one sync check — check() is synchronous.)
{
  const store = new Map();
  const writes = [];
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { writes.push(k); store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    key: (i) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  };
  const { createLocalAdapter } = await import('../js/adapters/local.js');
  const docIn = normaliseDoc({ programs: [{ name: 'Solo', pieces: [{ title: 'A' }, { title: 'B' }] }] });
  store.set('practiae-gdrive:v1', JSON.stringify(docIn));
  const adapter = createLocalAdapter();
  const loaded = await adapter.load();
  writes.length = 0;
  loaded.programs[0].selected_day = 1; // a day switch: the day part only
  await adapter.save(loaded);
  const reloaded = await createLocalAdapter().load();
  check('local adapter: v1 migration + per-part saves', () => {
    assert.equal(loaded.programs[0].name, 'Solo');
    assert.ok(store.has('practiae-gdrive:v2.1.0:settings'));
    assert.ok(store.has(`practiae-gdrive:v2.1.0:pieces:${docIn.programs[0].id}`));
    assert.ok(store.has('practiae-gdrive:v1')); // v1 key kept as backup
    assert.deepEqual(writes, [`practiae-gdrive:v2.1.0:day:${docIn.programs[0].id}`]);
    assert.equal(reloaded.programs[0].selected_day, 1);
  });
  // The interim key generation (v2:, shipped for a few hours with the
  // schema stamped as a bare number) migrates to the current keys.
  store.clear();
  const { splitDoc: splitForSeed, partJson: jsonForSeed } = await import('../js/parts.js');
  for (const part of splitForSeed(docIn)) store.set(`practiae-gdrive:v2:${part.key}`, jsonForSeed(part.body));
  const interimLoaded = await createLocalAdapter().load();
  check('local adapter: interim v2: keys migrate to v2.1.0:', () => {
    assert.equal(interimLoaded.programs[0].name, 'Solo');
    assert.ok(store.has('practiae-gdrive:v2.1.0:settings'));
    assert.ok(![...store.keys()].some((k) => k.startsWith('practiae-gdrive:v2:')));
  });
  // The previous schema version's keys (v2.0.0:, the keys embed the
  // version) migrate the same way when 2.1.0 lands.
  store.clear();
  for (const part of splitForSeed(docIn)) store.set(`practiae-gdrive:v2.0.0:${part.key}`, jsonForSeed(part.body));
  const legacyLoaded = await createLocalAdapter().load();
  check('local adapter: v2.0.0 keys migrate to v2.1.0:', () => {
    assert.equal(legacyLoaded.programs[0].name, 'Solo');
    assert.ok(store.has('practiae-gdrive:v2.1.0:settings'));
    assert.ok(![...store.keys()].some((k) => k.startsWith('practiae-gdrive:v2.0.0:')));
  });
  // Tag colour overrides (2.1): valid #rrggbb kept (lowercased),
  // malformed values dropped, overrides for dead tags pruned.
  check('store: tag_colors sanitised and pruned', () => {
    const d = normaliseDoc({ programs: [{ name: 'T', pieces: [{ title: 'A', tags: ['Gammes'] }],
      tag_colors: { Gammes: '#FF0000', Ghost: '#00ff00', Bad: 'red' } }] });
    assert.deepEqual(d.programs[0].tag_colors, { Gammes: '#ff0000' });
  });
  // Renewal tab wait: bounded — false on timeout while the tab
  // stays unusable, true at once once it is usable.
  globalThis.document = {
    hidden: true,
    hasFocus: () => false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  globalThis.window = { addEventListener: () => {}, removeEventListener: () => {} };
  const waitWhileHidden = await waitUntilTabUsable(40);
  globalThis.document.hidden = false;
  globalThis.document.hasFocus = () => true;
  const waitWhileUsable = await waitUntilTabUsable(40);
  delete globalThis.document;
  delete globalThis.window;
  check('drive renewal: the tab-usable wait is bounded', () => {
    assert.equal(waitWhileHidden, false);
    assert.equal(waitWhileUsable, true);
  });
  // Offline mirror: round-trip, shape validation, clear.
  check('drive mirror: write/read/clear round-trip with validation', () => {
    clearDriveMirror();
    assert.equal(readDriveMirror(), null);
    writeDriveMirror({ schema_version: '2.1.0', programs: [{ id: 'p1', name: 'M', pieces: [] }] });
    const m = readDriveMirror();
    assert.equal(m.doc.programs[0].name, 'M');
    assert.ok(typeof m.savedAt === 'number' && m.savedAt > 0);
    globalThis.localStorage.setItem('practiae:drive-mirror', '{corrupt');
    assert.equal(readDriveMirror(), null);
    globalThis.localStorage.setItem('practiae:drive-mirror', JSON.stringify({ doc: { nope: 1 } }));
    assert.equal(readDriveMirror(), null);
    clearDriveMirror();
    assert.equal(readDriveMirror(), null);
  });
  check('drive pending: recovery merges disjoint parts and Drive wins conflicts', () => {
    const base = normaliseDoc({ current_program_id: 'p1', programs: [
      { id: 'p1', name: 'One', pieces: [{ id: 'a', title: 'A' }] },
      { id: 'p2', name: 'Two', pieces: [] }] });
    const pending = JSON.parse(JSON.stringify(base));
    pending.programs[0].pieces[0].title = 'Pending title';
    const live = JSON.parse(JSON.stringify(base));
    live.programs[1].selected_day = 3;
    const merged = mergePendingDoc(base, pending, live);
    assert.deepEqual(merged.conflicts, []);
    assert.equal(merged.doc.programs[0].pieces[0].title, 'Pending title');
    assert.equal(merged.doc.programs[1].selected_day, 3);
    live.programs[0].pieces[0].title = 'Live title';
    const conflict = mergePendingDoc(base, pending, live);
    assert.deepEqual(conflict.conflicts, ['pieces:p1']);
    assert.equal(conflict.doc.programs[0].pieces[0].title, 'Live title');
    assert.equal(conflict.doc.programs[1].selected_day, 3);
  });
  check('drive pending: only auth and network failures enter read-only', () => {
    assert.equal(driveFailureReason(Object.assign(new Error('expired'), { driveAuth: true })), 'auth');
    assert.equal(driveFailureReason(new TypeError('Failed to fetch')), 'offline');
    assert.equal(driveFailureReason(new Error('Drive request failed (500)')), null);
    assert.equal(driveFailureReason(Object.assign(new Error('denied'), { authFailure: true })), null);
  });
  delete globalThis.localStorage;
}

// Durations display as m:ss, as in the Flask routine table — never a raw
// float ("2.3333333333333335"). Seconds truncate, as the Flask template does.
// Frequency slider: the day grid snaps in JS (snapPerc), not via a native
// step — Chromium cannot hold 100/num_days as a native step (at 3 days it
// clamps the slider's max to 66.67%). Labels show days, not percent.
check('frequency snaps to the day grid', () => {
  assert.equal(freqDays(100, 8), 8);
  assert.equal(freqDays(50, 8), 4);
  assert.equal(freqDays(25, 8), 2);
  assert.equal(freqDays(30, 8), 2); // off-grid perc rounds like the generator's k
  assert.equal(freqDays(0, 8), 0);
  assert.equal(snapPerc(0, 8), 0); // 0 stays 0
  assert.equal(snapPerc(30, 8), 25);
  assert.equal(snapPerc(5, 8), 12.5); // at least one day
  assert.equal(snapPerc(90, 16), 87.5);
  assert.equal(snapPerc(100, 16), 100);
  assert.equal(snapPerc(100, 3), 100); // 100 must stay exactly 100, not 100.00000000000001
  assert.equal(freqLabel(100, 8), '8 days');
  assert.equal(freqLabel(12.5, 8), '1 day');
  assert.equal(freqLabel(0, 8), '0 days');
});

// Duration edit: two boxes (minutes + seconds) combine to a float.
check('durationFromMinSec combines min and sec', () => {
  assert.equal(durationFromMinSec(2, 20), 2 + 20 / 60);
  assert.equal(durationFromMinSec(0, 30), 0.5);
  assert.equal(durationFromMinSec(2, NaN), 2); // blank seconds
  assert.equal(durationFromMinSec(NaN, NaN), 0); // both blank
  assert.equal(durationFromMinSec(-1, 90), 1.5); // negatives clamp, seconds overflow normalises on display
});

check('formatDuration renders m:ss', () => {
  assert.equal(formatDuration(2), '2:00');
  assert.equal(formatDuration(2.3333333333333335), '2:20');
  assert.equal(formatDuration(0.5), '0:30');
  assert.equal(formatDuration(1.999), '1:59');
  assert.equal(formatDuration(65), '65:00');
  assert.equal(formatDuration(0), '');
  assert.equal(formatDuration(null), '');
  assert.equal(formatDuration(undefined), '');
});

// The edit box shows m:ss and must read it back — a plain parseFloat
// would turn "2:20" into 2 minutes. A bare number is still minutes.
check('parseDuration reads m:ss and plain minutes', () => {
  assert.equal(parseDuration('2:20'), 2 + 20 / 60);
  assert.equal(parseDuration('2:00'), 2);
  assert.equal(parseDuration('0:30'), 0.5);
  assert.equal(parseDuration('2.5'), 2.5);
  assert.equal(parseDuration('2'), 2);
  assert.equal(parseDuration(''), 0);
  assert.equal(parseDuration('abc'), 0);
  assert.equal(parseDuration('-1'), 0);
  assert.equal(parseDuration(' 2:20 '), 2 + 20 / 60);
  assert.equal(formatDuration(parseDuration('2:20')), '2:20');
  assert.equal(formatDuration(parseDuration('2.5')), '2:30');
});

// --- Routine optimizer (js/optimize.js) ---

const optCountOf = (days) => {
  const m = new Map();
  for (const day of days) for (const p of day) m.set(p.rank, (m.get(p.rank) || 0) + 1);
  return m;
};
const optDaysOf = (days, rank) => days.map((d, i) => (d.some((p) => p.rank === rank) ? i : -1)).filter((i) => i >= 0);

check('optimizer: flattens Mon-like counts, keeps constraints, deterministic', () => {
  for (let run = 0; run < 3; run++) {
    const { program, exclusionGroups, inclusionGroups } = monLikeProgram();
    const { days: greedy } = generateRoutine(program, exclusionGroups, inclusionGroups);
    const before = analyseRoutine(greedy, program, exclusionGroups, inclusionGroups);
    assert.ok(before.balance > 0, 'greedy input should be unbalanced here');
    const { days, stats } = optimizeRoutine(program, greedy, exclusionGroups, inclusionGroups, { seed: 7 });
    const again = optimizeRoutine(program, greedy, exclusionGroups, inclusionGroups, { seed: 7 });
    assert.deepEqual(days, again.days, 'same input + seed must give the same routine');
    // Per-piece occurrence counts preserved, never twice on a day.
    assert.deepEqual(optCountOf(days), optCountOf(greedy));
    for (const day of days) assert.equal(new Set(day.map((p) => p.rank)).size, day.length);
    // Fixed-day pieces unmoved.
    for (const p of program.pieces) {
      if (p.day_pattern != null) assert.deepEqual(optDaysOf(days, p.rank), p.day_pattern);
    }
    // Exclusion pairs never share a day.
    for (const [a, b] of exclusionGroups) {
      for (const day of days) assert.ok(!(day.some((p) => p.rank === a) && day.some((p) => p.rank === b)));
    }
    // Balance flat (256 over 16 days = exactly 16/day) and gaps way down.
    assert.equal(stats.balanceAfter, 0);
    assert.deepEqual(stats.countsAfter, new Array(16).fill(16));
    assert.ok(stats.gapAfter < stats.gapBefore, `gap ${stats.gapAfter} should beat greedy ${stats.gapBefore}`);
    assert.ok(stats.gapAfter <= stats.gapAfterPhase1, 'phase 2 must not worsen gaps');
  }
});

check('optimizer: inclusion groups stay together', () => {
  const pieces = [
    mkPiece({ rank: 0, perc: 50 }),
    mkPiece({ rank: 1, perc: 50 }),
    mkPiece({ rank: 2, perc: 25 }),
    mkPiece({ rank: 3, perc: 25 }),
  ];
  for (let run = 0; run < 5; run++) {
    const { days: greedy } = generateRoutine(mkProg(pieces), [], [[0, 1]]);
    const { days } = optimizeRoutine(mkProg(pieces), greedy, [], [[0, 1]], { seed: 3 });
    assert.deepEqual(optDaysOf(days, 0), optDaysOf(days, 1), 'inclusion members must share days');
    assert.deepEqual(optCountOf(days), optCountOf(greedy));
  }
});

check('optimizer: small hand-built unbalanced routine gets flattened', () => {
  const [A, B, C] = [mkPiece({ rank: 0 }), mkPiece({ rank: 1 }), mkPiece({ rank: 2 })];
  const prog = mkProg([A, B, C], 4);
  const days = [[A, B, C], [A, B], [], [C]];
  const before = analyseRoutine(days, prog);
  assert.equal(before.balance, 5); // counts 3,2,0,1 vs mean 1.5
  assert.equal(before.gap, 6);
  const { days: out, stats } = optimizeRoutine(prog, days, [], [], { seed: 1 });
  assert.deepEqual([...stats.countsAfter].sort((a, b) => a - b), [1, 1, 2, 2]);
  assert.ok(stats.gapAfter < 6, `gap ${stats.gapAfter} should beat 6`);
  assert.deepEqual(optCountOf(out), new Map([[0, 2], [1, 2], [2, 2]]));
});

check('optimizer: duration mode balances minutes per day', () => {
  for (let run = 0; run < 3; run++) {
    const { program, exclusionGroups, inclusionGroups } = monLikeProgram();
    const { days: greedy } = generateRoutine(program, exclusionGroups, inclusionGroups);
    const before = analyseRoutine(greedy, program, exclusionGroups, inclusionGroups, { balanceBy: 'duration' });
    assert.ok(before.balance > 0, 'greedy minutes should be unbalanced here');
    const { days, stats } = optimizeRoutine(program, greedy, exclusionGroups, inclusionGroups, { seed: 7, balanceBy: 'duration' });
    assert.equal(stats.balanceBy, 'duration');
    // Same hard constraints as pieces mode.
    assert.deepEqual(optCountOf(days), optCountOf(greedy));
    for (const day of days) assert.equal(new Set(day.map((p) => p.rank)).size, day.length);
    for (const p of program.pieces) {
      if (p.day_pattern != null) assert.deepEqual(optDaysOf(days, p.rank), p.day_pattern);
    }
    for (const [a, b] of exclusionGroups) {
      for (const day of days) assert.ok(!(day.some((p) => p.rank === a) && day.some((p) => p.rank === b)));
    }
    // Minutes nearly flat (mean 73.3, so 73/74 is the floor) and gaps down.
    const mins = stats.loadsAfter;
    assert.ok(stats.balanceAfter < stats.balanceBefore, `duration balance ${stats.balanceBefore} -> ${stats.balanceAfter}`);
    assert.ok(Math.max(...mins) - Math.min(...mins) <= 2, `minute spread ${Math.max(...mins) - Math.min(...mins)}`);
    assert.ok(stats.gapAfter < stats.gapBefore, `gap ${stats.gapBefore} -> ${stats.gapAfter}`);
    // The wired path with the option: its own minutes flat, same shape.
    const wired = generateOptimizedRoutine(program, exclusionGroups, inclusionGroups, { seed: 7, balanceBy: 'duration' });
    assert.equal(wired.stats.balanceBy, 'duration');
    const wmins = wired.stats.loadsAfter;
    assert.ok(Math.max(...wmins) - Math.min(...wmins) <= 2, `wired minute spread ${Math.max(...wmins) - Math.min(...wmins)}`);
    assert.equal(wired.days.length, 16);
  }
});

check('store: balance_by defaults to pieces, validates on load', () => {
  assert.equal(blankProgram().balance_by, 'pieces');
  assert.equal(normaliseProgram({ name: 'X', pieces: [] }).balance_by, 'pieces');
  assert.equal(normaliseProgram({ name: 'X', pieces: [], balance_by: 'duration' }).balance_by, 'duration');
  assert.equal(normaliseProgram({ name: 'X', pieces: [], balance_by: 'weird' }).balance_by, 'pieces');
});

check('optimizer: generation keeps the best of several time-boxed draws', () => {
  const pieces = [
    ['mob', 100, 10], ['warm', 29, 10], ['int', 29, 40], ['easy', 43, 35],
    ['long', 14, 90, [6]], ['squat', 29, 45, [0, 3]], ['upper', 29, 40],
    ['core', 43, 15], ['pull', 57, 15], ['hand', 43, 15], ['bal', 29, 15], ['dead', 14, 40],
  ].map(([title, perc, d, dp], i) => mkPiece({
    rank: i + 1, title, perc, duration_min: d, day_pattern: dp ?? null }));
  const program = { num_days: 7, pieces };
  // A week draws fast, so the budget admits the full set of draws, and
  // the kept run reaches the flat balance a single draw often misses.
  for (let run = 0; run < 5; run++) {
    const { stats } = generateOptimizedRoutine(program, [[3, 5]], [[2, 3]], { balanceBy: 'duration' });
    assert.equal(stats.draws, 12);
    assert.ok(stats.balanceAfter <= 93, `balance ${stats.balanceAfter}`);
  }
  // The budget is predictive: no budget, no second draw.
  assert.equal(generateOptimizedRoutine(program, [], [], { budgetMs: 0 }).stats.draws, 1);
  assert.equal(generateOptimizedRoutine(program, [], [], { maxDraws: 3 }).stats.draws, 3);
  // A perfect program (everything daily) and a fully fixed one stop at
  // one draw instead of burning the budget on identical runs.
  const daily = { num_days: 7, pieces: pieces.map((x) => ({ ...x, perc: 100, day_pattern: null })) };
  assert.equal(generateOptimizedRoutine(daily).stats.draws, 1);
  const fixed = { num_days: 7, pieces: pieces.map((x, i) => ({ ...x, day_pattern: [i % 7] })) };
  assert.equal(generateOptimizedRoutine(fixed).stats.draws, 1);
});

check('optimizer: generateOptimizedRoutine is the wired Generate path', () => {
  for (let run = 0; run < 3; run++) {
    const { program, exclusionGroups, inclusionGroups } = monLikeProgram();
    const { days, tagDistribution, stats } = generateOptimizedRoutine(program, exclusionGroups, inclusionGroups, { seed: 7 });
    // Same shape as generateRoutine: 16 days, flat 16/day, tags recomputed.
    assert.equal(days.length, 16);
    assert.deepEqual(days.map((d) => d.length), new Array(16).fill(16));
    assert.equal(stats.balanceAfter, 0);
    days.forEach((day, d) => {
      const expected = day.reduce((s, p) => s + (p.tags || []).length, 0);
      const actual = tagDistribution.tags.reduce((s, t) => s + tagDistribution.by_count[t][d], 0);
      assert.equal(actual, expected, `day ${d} tag occurrences`);
    });
  }
});

check('optimizer: single-day and all-fixed programs return unchanged', () => {
  const p1 = mkPiece({ rank: 0, perc: 100 });
  const { days: d1 } = generateRoutine(mkProg([p1], 1));
  assert.deepEqual(optimizeRoutine(mkProg([p1], 1), d1).days, d1);
  const f1 = mkPiece({ rank: 0, perc: 100, day_pattern: [0, 2] });
  const f2 = mkPiece({ rank: 1, perc: 100, day_pattern: [1, 3] });
  const { days: d2 } = generateRoutine(mkProg([f1, f2], 4));
  assert.deepEqual(optimizeRoutine(mkProg([f1, f2], 4), d2).days, d2);
});

// ---------- gap scheduling (docs/gap-scheduling.md) ----------
const T = '2026-11-20'; // fixed "today" so the tests are deterministic
const mkGapPiece = (over) => ({ id: over.id ?? `g${over.rank}`, rank: over.rank,
  title: over.title ?? `Piece ${over.rank}`, composer: '', gap: over.gap ?? 0,
  tags: over.tags ?? [], duration_min: over.duration_min ?? 10 });
const mkGapProg = (pieces, over = {}) => ({ mode: 'gap', num_days: 8, pieces,
  session_minutes: over.session_minutes ?? 60, play_log: over.play_log ?? [],
  exclusion_groups: over.exclusion_groups ?? [], inclusion_groups: over.inclusion_groups ?? [] });
const pickedTitles = (s) => s.data.flat();

check('gap: date helpers', () => {
  assert.equal(daysBetween('2026-11-18', '2026-11-20'), 2);
  assert.equal(daysBetween('2026-11-20', '2026-11-18'), -2);
  assert.equal(formatDayLabel('2026-11-20'), 'Fri 20 Nov');
  assert.equal(formatDayLabel('2026-11-21'), 'Sat 21 Nov');
  assert.equal(todayStr(new Date(2026, 10, 20, 12)), '2026-11-20');
  const last = lastPlayedById([{ date: '2026-11-18', piece_id: 'a' }, { date: '2026-11-19', piece_id: 'a' }, { date: '2026-11-17', piece_id: 'b' }]);
  assert.equal(last.get('a'), '2026-11-19');
  assert.equal(last.get('b'), '2026-11-17');
  assert.deepEqual([...playedIdsOn([{ date: '2026-11-20', piece_id: 'a' }, { date: '2026-11-19', piece_id: 'b' }], '2026-11-20')], ['a']);
});

check('gap: due/overdue math and labels', () => {
  const daily = mkGapPiece({ rank: 0, gap: 0 });
  assert.deepEqual(pieceStatus(daily, null, T), { since: Infinity, dueIn: -Infinity, overdue: Infinity, never: true });
  assert.equal(dueLabel(daily, null, T), 'never played');
  assert.equal(dueLabel(daily, '2026-11-20', T), 'due in 1d'); // played today, next due tomorrow
  assert.equal(dueLabel(daily, '2026-11-19', T), 'due today');
  assert.equal(dueLabel(daily, '2026-11-18', T), 'overdue 1d');
  const everyOther = mkGapPiece({ rank: 1, gap: 1 });
  assert.equal(dueLabel(everyOther, '2026-11-19', T), 'due in 1d'); // played yesterday, next due tomorrow
  assert.equal(dueLabel(everyOther, '2026-11-18', T), 'due today');
  assert.equal(dueLabel(everyOther, '2026-11-20', T), 'due in 2d');
  const weekly = mkGapPiece({ rank: 2, gap: 6 });
  assert.equal(dueLabel(weekly, '2026-11-19', T), 'due in 6d');
  assert.equal(dueLabel(weekly, '2026-11-13', T), 'due today'); // period 7, played 7 days ago
  assert.equal(dueLabel(weekly, '2026-11-10', T), 'overdue 3d');
});

check('gap: cold start picks never-played by gap order within the cap', () => {
  const pieces = [mkGapPiece({ rank: 0, gap: 2, duration_min: 30 }), mkGapPiece({ rank: 1, gap: 0, duration_min: 30 }), mkGapPiece({ rank: 2, gap: 1, duration_min: 30 })];
  const s = buildSession(mkGapProg(pieces, { session_minutes: 60 }), T);
  assert.deepEqual(pickedTitles(s), ['Piece 1', 'Piece 2']); // gap 0, then gap 1; gap 2 does not fit
  assert.equal(s.totalMinutes, 60);
  assert.equal(s.columns.length, 1);
  assert.equal(s.date, T);
  assert.deepEqual(s.pickedIds, ['g1', 'g2']);
  assert.deepEqual(s.ids, [['g1'], ['g2']]);
});

check('gap: most overdue first, cap respected, deterministic', () => {
  const log = [{ date: '2026-11-10', piece_id: 'g0' }, { date: '2026-11-18', piece_id: 'g1' }, { date: '2026-11-19', piece_id: 'g2' }];
  const pieces = [mkGapPiece({ rank: 0, gap: 0, duration_min: 40 }), mkGapPiece({ rank: 1, gap: 0, duration_min: 40 }), mkGapPiece({ rank: 2, gap: 0, duration_min: 40 })];
  // g0: 9 days overdue; g1: 1 day; g2: due today. Cap 60 fits only one 40-min piece.
  const s1 = buildSession(mkGapProg(pieces, { session_minutes: 60, play_log: log }), T);
  const s2 = buildSession(mkGapProg(pieces, { session_minutes: 60, play_log: log }), T);
  assert.deepEqual(pickedTitles(s1), ['Piece 0']);
  assert.deepEqual(s1, s2); // deterministic
  assert.ok(s1.totalMinutes <= 60);
});

check('gap: fill pulls in pieces due tomorrow, never pieces due later or played today', () => {
  const pieces = [mkGapPiece({ rank: 0, gap: 0, duration_min: 10 }), mkGapPiece({ rank: 1, gap: 1, duration_min: 10 }), mkGapPiece({ rank: 2, gap: 6, duration_min: 10 })];
  // g0 (gap 0, played yesterday): due today. g1 (gap 1, played yesterday):
  // due tomorrow — pulled in by the fill. g2 (gap 6): due in 6 days, never.
  const s = buildSession(mkGapProg(pieces, { session_minutes: 60,
    play_log: [{ date: '2026-11-19', piece_id: 'g0' }, { date: '2026-11-19', piece_id: 'g1' }, { date: '2026-11-19', piece_id: 'g2' }] }), T);
  assert.deepEqual(pickedTitles(s), ['Piece 0', 'Piece 1']);
  // Same, but g1 was played today: due in 2 days and played today, so the
  // fill must not pull it back in for a second play the same day.
  const s2 = buildSession(mkGapProg(pieces, { session_minutes: 60,
    play_log: [{ date: '2026-11-19', piece_id: 'g0' }, { date: '2026-11-20', piece_id: 'g1' }, { date: '2026-11-19', piece_id: 'g2' }] }), T);
  assert.deepEqual(pickedTitles(s2), ['Piece 0']);
});

check('gap: exclusion picks at most one member, inclusion is all-or-nothing', () => {
  const pieces = [mkGapPiece({ rank: 0, gap: 0, duration_min: 15 }), mkGapPiece({ rank: 1, gap: 0, duration_min: 15 }), mkGapPiece({ rank: 2, gap: 0, duration_min: 20 }), mkGapPiece({ rank: 3, gap: 0, duration_min: 20 })];
  const excl = buildSession(mkGapProg(pieces, { exclusion_groups: [['g0', 'g1']] }), T);
  assert.equal(pickedTitles(excl).filter((t) => t === 'Piece 0' || t === 'Piece 1').length, 1);
  assert.equal(pickedTitles(excl).length, 3); // g2, g3 plus one of g0/g1
  // Inclusion unit (g0+g1 = 30 min) fits in 70; both are picked together.
  const incl = buildSession(mkGapProg(pieces, { session_minutes: 70, inclusion_groups: [['g0', 'g1']] }), T);
  assert.ok(pickedTitles(incl).includes('Piece 0') && pickedTitles(incl).includes('Piece 1'));
  assert.equal(pickedTitles(incl).length, 4);
  // Inclusion unit (30 min) does not fit in 25 — neither is picked.
  const inclTight = buildSession(mkGapProg(pieces, { session_minutes: 25, inclusion_groups: [['g0', 'g1']] }), T);
  assert.ok(!pickedTitles(inclTight).includes('Piece 0') && !pickedTitles(inclTight).includes('Piece 1'));
  assert.deepEqual(pickedTitles(inclTight), ['Piece 2']); // 20 min fits; g3 does not fit after it
});

check('gap: warnings for too-long units, unsatisfiable units, and empty sessions', () => {
  const pieces = [mkGapPiece({ rank: 0, gap: 0, duration_min: 90 }), mkGapPiece({ rank: 1, gap: 0, duration_min: 10 })];
  const s = buildSession(mkGapProg(pieces, { session_minutes: 60 }), T);
  assert.deepEqual(pickedTitles(s), ['Piece 1']);
  assert.equal(s.warnings.length, 1);
  assert.match(s.warnings[0], /longer than the session cap/);
  // Inclusion overlapping exclusion: the unit can never be scheduled.
  const bad = buildSession(mkGapProg(pieces, { session_minutes: 60, inclusion_groups: [['g0', 'g1']], exclusion_groups: [['g0', 'g1']] }), T);
  assert.equal(bad.warnings.filter((w) => /never be scheduled/.test(w)).length, 1);
  // Nothing due: all played recently with long gaps.
  const log = [{ date: '2026-11-20', piece_id: 'g0' }, { date: '2026-11-20', piece_id: 'g1' }];
  const rested = buildSession(mkGapProg(
    [mkGapPiece({ rank: 0, gap: 6, duration_min: 10 }), mkGapPiece({ rank: 1, gap: 6, duration_min: 10 })],
    { session_minutes: 60, play_log: log }), T);
  assert.deepEqual(pickedTitles(rested), []);
  assert.ok(rested.warnings.some((w) => /Nothing due today/.test(w)));
});

check('gap: a ticked piece is not in the next session the same day', () => {
  const pieces = [mkGapPiece({ rank: 0, gap: 0, duration_min: 10 }), mkGapPiece({ rank: 1, gap: 0, duration_min: 10 })];
  const prog = mkGapProg(pieces, { session_minutes: 60 });
  const s1 = buildSession(prog, T);
  assert.deepEqual(pickedTitles(s1), ['Piece 0', 'Piece 1']);
  // Tick Piece 0 today (as the day view does), then regenerate.
  prog.play_log.push({ date: T, piece_id: 'g0' });
  const s2 = buildSession(prog, T);
  assert.deepEqual(pickedTitles(s2), ['Piece 1']);
});

check('gap: perc <-> gap conversion round-trips the common cases', () => {
  assert.equal(percToGap(100, 8), 0);
  assert.equal(percToGap(50, 8), 1);
  assert.equal(percToGap(12.5, 8), 7);
  assert.equal(percToGap(0, 8), 30);
  assert.equal(gapToPerc(0, 8), 100);
  assert.equal(gapToPerc(1, 8), 50);
  assert.equal(gapToPerc(7, 8), 12.5);
  assert.equal(gapToPerc(30, 8), 0);
  // Mode switch converts every piece and clears the routine.
  const p = normaliseProgram({ name: 'P', num_days: 8, pieces: [{ title: 'A', perc: 50 }, { title: 'B', perc: 100 }], pinned_routine: { columns: ['x'] }, is_routine_pinned: true });
  convertMode(p, 'gap');
  assert.equal(p.mode, 'gap');
  assert.deepEqual(p.pieces.map((x) => x.gap), [1, 0]);
  assert.equal(p.pinned_routine, null);
  convertMode(p, 'frequency');
  assert.equal(p.mode, 'frequency');
  assert.deepEqual(p.pieces.map((x) => x.perc), [50, 100]);
});

check('gap: normalise defaults mode/gap/log and prunes the log', () => {
  const p = normaliseProgram({ name: 'P', pieces: [{ title: 'A' }] });
  assert.equal(p.mode, 'frequency');
  assert.equal(p.session_minutes, 60);
  assert.deepEqual(p.play_log, []);
  assert.equal(p.pieces[0].gap, 0);
  const old = '2020-01-01';
  const recent = todayStr();
  const p2 = normaliseProgram({ name: 'P', mode: 'gap', session_minutes: 45,
    pieces: [{ id: 'x', title: 'A' }],
    play_log: [{ date: old, piece_id: 'x' }, { date: recent, piece_id: 'x' }, { date: recent, piece_id: 'x' }, { date: recent, piece_id: 'ghost' }] });
  assert.equal(p2.mode, 'gap');
  assert.equal(p2.session_minutes, 45);
  assert.deepEqual(p2.play_log, [{ date: recent, piece_id: 'x' }]); // old pruned, duplicate + ghost dropped
});

// ---------- preferences: language + theme (js/prefs.js) ----------
// Every key has all three languages, and the English value is the string
// the UI used before i18n (the smoke suite asserts on it).
check('prefs: every key is translated in en/fr/es', () => {
  for (const [key, entry] of Object.entries(STRINGS)) {
    for (const lang of LANGS) assert.ok(entry[lang], `${key} missing ${lang}`);
  }
});
check('prefs: language switch translates t(), freqLabel, dueLabel, formatDayLabel', () => {
  setLang('en');
  assert.equal(t('settingsTitle'), 'Settings');
  assert.equal(freqLabel(100, 8), '8 days');
  assert.equal(dueLabel({ gap: 0 }, null, '2026-11-29'), 'never played');
  assert.equal(formatDayLabel('2026-11-20'), 'Fri 20 Nov');
  setLang('fr');
  assert.equal(t('settingsTitle'), 'Réglages');
  assert.equal(freqLabel(100, 8), '8 jours');
  assert.equal(freqLabel(12.5, 8), '1 jour');
  assert.equal(dueLabel({ gap: 1 }, '2026-11-28', '2026-11-29'), 'dans 1 j');
  assert.equal(formatDayLabel('2026-11-20'), 'ven. 20 nov.');
  setLang('es');
  assert.equal(t('settingsTitle'), 'Ajustes');
  assert.equal(freqLabel(0, 8), '0 días');
  assert.equal(dueLabel({ gap: 0 }, '2026-11-28', '2026-11-29'), 'toca hoy');
  assert.equal(formatDayLabel('2026-11-20'), 'vie. 20 nov.');
  setLang('en'); // restore the default for the tests below
  assert.equal(getLang(), 'en');
  assert.equal(t('unknown-key'), 'unknown-key'); // missing key falls back to the key itself
});
// Sign-in failures get a message the user can act on: a blocked popup is
// not an origin problem, so the origin hint must not appear on it.
check('drive: sign-in failures map to actionable messages', () => {
  setLang('en');
  assert.equal(signInErrorMessage('popup_failed_to_open'),
    'The Google sign-in window could not open — your browser blocked the popup. Allow popups for this site and try again.');
  assert.match(signInErrorMessage('popup_closed_by_user'), /closed before finishing/);
  assert.match(signInErrorMessage('access_denied'), /declined/);
  assert.match(signInErrorMessage('origin_mismatch'), /authorised JavaScript origin/);
  assert.match(signInErrorMessage('weird_error'), /Google sign-in failed: weird_error/);
  for (const err of ['popup_failed_to_open', 'popup_closed_by_user', 'access_denied', 'weird_error']) {
    assert.doesNotMatch(signInErrorMessage(err), /authorised JavaScript origin/);
  }
});
// Redirect sign-in returns with the token (or the error) in the URL
// fragment; the parser is what boot relies on to land back in Drive mode.
check('drive: redirect return fragment parses token and error', () => {
  assert.deepEqual(parseRedirectHash('#access_token=tok123&expires_in=3599&scope=x'),
    { token: 'tok123', expiresIn: 3599 });
  assert.deepEqual(parseRedirectHash('#access_token=tok123'), { token: 'tok123', expiresIn: 3600 });
  assert.deepEqual(parseRedirectHash('#access_token=tok123&state=abc9'),
    { token: 'tok123', expiresIn: 3600, state: 'abc9' });
  assert.deepEqual(parseRedirectHash('#error=access_denied'), { error: 'access_denied' });
  assert.equal(parseRedirectHash(''), null);
  assert.equal(parseRedirectHash('#state=abc'), null);
  assert.equal(parseRedirectHash(null), null);
});
check('prefs: theme defaults to system and rejects unknown values', () => {  assert.equal(getTheme(), 'system'); // no localStorage in node
  setTheme('dark'); applyTheme('dark');
  assert.equal(getTheme(), 'system'); // setTheme persists only where localStorage exists
});

// PWA shell integrity (DeLaClaw's discipline): cache.addAll fails the
// whole install if any precache URL 404s, and a shell file missing
// from the list silently never works offline — so the list must be
// exactly the shell.
check('pwa: service worker precache list is exact and complete', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const block = sw.slice(sw.indexOf('PRECACHE_URLS'), sw.indexOf('];', sw.indexOf('PRECACHE_URLS')));
  const urls = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((u) => u !== './');
  for (const u of urls) assert.ok(existsSync(new URL('../' + u, import.meta.url)), `precached file missing on disk: ${u}`);
  const jsFiles = [...readdirSync(new URL('../js', import.meta.url)),
    ...readdirSync(new URL('../js/adapters', import.meta.url)).map((f) => 'adapters/' + f)]
    .filter((f) => f.endsWith('.js')).map((f) => 'js/' + f);
  for (const f of jsFiles) assert.ok(urls.includes(f), `shell file not precached: ${f}`);
  for (const f of ['index.html', 'app.html', 'demo.html', 'style.css', 'manifest.webmanifest', 'logo.svg', 'data/default_routine.json'])
    assert.ok(urls.includes(f), `shell file not precached: ${f}`);
  const manifest = JSON.parse(readFileSync(new URL('../manifest.webmanifest', import.meta.url), 'utf8'));
  assert.equal(manifest.name, 'Practiae');
  for (const icon of manifest.icons) assert.ok(existsSync(new URL('../' + icon.src, import.meta.url)), `manifest icon missing: ${icon.src}`);
});

// App versioning (DeLaClaw's two tracks): the app version lives in
// VERSION, is stamped into js/version.js, and sw.js CACHE_VERSION
// derives from it — the three must never drift. The data version is
// the separate SCHEMA_VERSION in js/config.js.
check('versioning: VERSION, js/version.js and sw.js CACHE_VERSION agree', () => {
  const versionFile = readFileSync(new URL('../VERSION', import.meta.url), 'utf8');
  const latest = versionFile.match(/^latest=(\d+\.\d+\.\d+)$/m)?.[1];
  assert.ok(latest, 'VERSION has a latest=x.y.z line');
  const versionJs = readFileSync(new URL('../js/version.js', import.meta.url), 'utf8');
  assert.ok(versionJs.includes(`export const APP_VERSION = '${latest}'`), 'js/version.js APP_VERSION matches VERSION');
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes(`const CACHE_VERSION = 'practiae-${latest}'`), 'sw.js CACHE_VERSION derives from the app version');
});

check('ui: no raw browser prompt/confirm/alert anywhere', () => {
  const files = [...readdirSync(new URL('../js', import.meta.url)),
    ...readdirSync(new URL('../js/adapters', import.meta.url)).map((f) => 'adapters/' + f)]
    .filter((f) => f.endsWith('.js'));
  for (const f of files) {
    const src = readFileSync(new URL('../js/' + f, import.meta.url), 'utf8')
      .replace(/\/\/[^\n]*/g, '');
    assert.ok(!/(?<![\w.])(prompt|confirm|alert)\s*\(/.test(src),
      `${f} uses a raw browser dialog; use uiDialog/uiConfirm/uiAlert`);
  }
});

console.log(`\n${passed} tests passed`);