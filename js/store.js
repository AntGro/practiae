// Data model + persistence orchestration.
// Practiae's data is one document: { schema_version, programs[], current_program_id }.
// In memory it stays whole; persistence splits it into parts
// (js/parts.js, schema 2.0.0) so a save only moves what changed — a
// program (pieces + groups + pinned routine) is edited as a unit, but
// its parts change at very different rates (ticks daily, pieces rarely,
// the routine only on Generate). Adapters only know load/save of the
// document; all program/piece logic lives here, adapter-agnostic.
//
// Piece shape (ported from routine_render DbPiece + utils.Piece):
//   { id, rank, title, composer, perc, tags[], custom_days|null,
//     notes, duration_min, gap }
//   perc is the frequency-mode schedule; gap (0–30, days between
//   sessions) is the gap-mode schedule — see docs/gap-scheduling.md.
// Program shape (ported from routine_render Program):
//   { id, name, num_days, day_names[], order_index, is_current,
//     pieces[], exclusion_groups[[pieceId]], inclusion_groups[[pieceId]],
//     pinned_routine|null, is_routine_pinned,
//     mode: 'frequency'|'gap', session_minutes, play_log: [{date, piece_id}] }
// Groups store piece *ids* here (Flask stored ranks — fragile on
// reorder/delete). They are converted to ranks only at generation time,
// and converted back from ranks on Flask import.

import { SCHEMA_VERSION } from './config.js';
import { uid, snapPerc } from './utils.js';
import { PLAY_LOG_DAYS, dayNumber, todayStr } from './session.js';
import { sanitizeTagShortName } from './generate.js';

export function blankPiece(over = {}) {
  return { id: uid(), rank: 0, title: '', composer: '', perc: 0, tags: [],
    custom_days: null, notes: '', duration_min: 0, gap: 0, ...over };
}
export function blankProgram(over = {}) {
  return { id: uid(), name: 'New program', num_days: 8,
    day_names: Array.from({ length: 8 }, (_, i) => `Jour ${i + 1}`),
    balance_by: 'pieces',
    mode: 'frequency', session_minutes: 60, play_log: [],
    selected_day: 0, hide_zero: false,
    tag_colors: {}, tag_short_names: {},
    order_index: 0, is_current: false, pieces: [],
    exclusion_groups: [], inclusion_groups: [],
    pinned_routine: null, is_routine_pinned: false, ...over };
}

/**
 * Set or clear a piece's fixed days. Nonempty fixed days are the
 * schedule, so perc is derived from their count rather than left as a
 * second, potentially contradictory frequency. Clearing them leaves
 * perc alone: the piece keeps the same number of occurrences, but the
 * generator may place them freely.
 */
export function setCustomDays(piece, days, numDays) {
  const n = Math.max(1, Math.round(+numDays) || 1);
  const fixed = [...new Set((Array.isArray(days) ? days : []).map(Number)
    .filter((d) => Number.isInteger(d) && d >= 0 && d < n))].sort((a, b) => a - b);
  piece.custom_days = fixed.length ? fixed : null;
  if (fixed.length) piece.perc = (fixed.length / n) * 100;
  return piece;
}

export function normaliseProgram(raw, orderIndex = 0) {
  const p = blankProgram({ ...raw, order_index: orderIndex });
  p.num_days = Math.max(1, Math.min(31, +p.num_days || 8));
  p.balance_by = p.balance_by === 'duration' ? 'duration' : 'pieces';
  p.mode = p.mode === 'gap' ? 'gap' : 'frequency';
  p.session_minutes = Math.max(5, Math.min(480, +p.session_minutes || 60));
  // The day selected in the routine day view is document state, so the
  // phone and the laptop open the routine on the same day.
  p.hide_zero = p.hide_zero === true;
  p.selected_day = Math.max(0, Math.min(p.num_days - 1, Math.round(+p.selected_day || 0)));
  if (!Array.isArray(p.day_names) || p.day_names.length !== p.num_days) {
    p.day_names = Array.from({ length: p.num_days }, (_, i) =>
      (Array.isArray(raw?.day_names) && raw.day_names[i]) || `Jour ${i + 1}`);
  }
  p.pieces = (Array.isArray(raw?.pieces) ? raw.pieces : []).map((piece, i) => {
    const dp = piece.day_pattern ?? piece.custom_days ?? null;
    const pc = blankPiece({ ...piece, rank: i,
      custom_days: null,
      tags: Array.isArray(piece.tags) ? [...piece.tags] : [],
      perc: Math.max(0, Math.min(100, +piece.perc || 0)),
      gap: Math.max(0, Math.min(30, Math.round(+piece.gap || 0))),
      duration_min: +piece.duration_min || 0 });
    // Also repairs documents saved before fixed days drove perc.
    return setCustomDays(pc, dp, p.num_days);
  });
  // Play log: valid entries only, deduplicated, pruned to the last
  // PLAY_LOG_DAYS days — a piece unplayed that long is due under any gap,
  // so pruning never changes a scheduling decision (see docs/gap-scheduling.md).
  const cutoff = dayNumber(todayStr()) - PLAY_LOG_DAYS;  const seenLog = new Set();
  p.play_log = [];
  for (const e of Array.isArray(raw?.play_log) ? raw.play_log : []) {
    if (!e || typeof e.date !== 'string' || typeof e.piece_id !== 'string') continue;
    if (!p.pieces.some((pc) => pc.id === e.piece_id)) continue;
    if (dayNumber(e.date) < cutoff) continue;
    const key = `${e.date}|${e.piece_id}`;
    if (seenLog.has(key)) continue;
    seenLog.add(key);
    p.play_log.push({ date: e.date, piece_id: e.piece_id });
  }
  // Frequency-mode done marks live on the pinned routine ("day::label"
  // keys): keep them a clean, deduplicated string array.
  if (p.pinned_routine && typeof p.pinned_routine === 'object' && 'done' in p.pinned_routine) {
    const arr = Array.isArray(p.pinned_routine.done) ? p.pinned_routine.done : [];
    p.pinned_routine.done = [...new Set(arr.filter((k) => typeof k === 'string'))];
  }
  // Tag colour overrides (schema 2.1): only well-formed #rrggbb values,
  // and only for tags at least one piece carries — an override for a
  // tag that no longer exists is dead weight in every saved part.
  const liveTags = new Set(p.pieces.flatMap((pc) => pc.tags || []));
  p.tag_colors = {};
  for (const [tag, value] of Object.entries(raw?.tag_colors || {})) {
    if (liveTags.has(tag) && typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)) {
      p.tag_colors[tag] = value.toLowerCase();
    }
  }
  // Tag short-name overrides: additive, no schema bump (older data
  // simply has none). Live tags only, like the colours; '' is kept —
  // it is the explicit "hide this chip", not an absence.
  p.tag_short_names = {};
  for (const [tag, value] of Object.entries(raw?.tag_short_names || {})) {
    if (liveTags.has(tag) && typeof value === 'string') {
      p.tag_short_names[tag] = sanitizeTagShortName(value);
    }
  }
  // Flask rank-groups -> id-groups, when the group entries are numbers.
  const rankToId = new Map(p.pieces.map((pc) => [pc.rank, pc.id]));
  for (const key of ['exclusion_groups', 'inclusion_groups']) {
    p[key] = (Array.isArray(raw?.[key]) ? raw[key] : [])
      .map((g) => (Array.isArray(g) ? g : [])
        .map((v) => (typeof v === 'number' ? rankToId.get(v) : v))
        .filter((id) => p.pieces.some((pc) => pc.id === id)))
      .filter((g) => g.length >= 2);
  }
  return p;
}

export function normaliseDoc(raw) {
  if (!raw || typeof raw !== 'object') return { schema_version: SCHEMA_VERSION, programs: [], current_program_id: null };
  // Flask single-program JSON: { name, pieces[] } -> one program.
  if (Array.isArray(raw.pieces) && !Array.isArray(raw.programs)) {
    const p = normaliseProgram(raw, 0);
    return { schema_version: SCHEMA_VERSION, programs: [p], current_program_id: p.id };
  }
  const programs = (Array.isArray(raw.programs) ? raw.programs : []).map((p, i) => normaliseProgram(p, i));
  let current = raw.current_program_id;
  if (!programs.some((p) => p.id === current)) current = programs[0]?.id ?? null;
  programs.forEach((p) => { p.is_current = p.id === current; });
  return { schema_version: SCHEMA_VERSION, programs, current_program_id: current };
}

export function seedFromDefault(defaultRoutine) {
  // The bundled default is a single-program export; its own num_days and
  // day_names rule (16 days for the current "Toutes les pièces"). The
  // 8-day fallback only covers a seed that carries no num_days at all.
  const p = normaliseProgram({ ...defaultRoutine, num_days: defaultRoutine.num_days || 8 }, 0);
  return { schema_version: SCHEMA_VERSION, programs: [p], current_program_id: p.id };
}

export function currentProgram(doc) {
  if (!doc) return null;
  return doc.programs.find((p) => p.id === doc.current_program_id) || doc.programs[0] || null;
}
export function renumber(program) {
  program.pieces.sort((a, b) => a.rank - b.rank);
  program.pieces.forEach((p, i) => { p.rank = i; });
}
export function groupsAsRanks(program) {
  const idToRank = new Map(program.pieces.map((p) => [p.id, p.rank]));
  const conv = (groups) => groups
    .map((g) => g.map((id) => idToRank.get(id)).filter((r) => r !== undefined))
    .filter((g) => g.length >= 2);
  return { exclusion: conv(program.exclusion_groups), inclusion: conv(program.inclusion_groups) };
}
/** Pieces in generation shape: day_pattern derived from custom_days. */
export function generationPieces(program) {
  return program.pieces.map((p) => {
    const pc = setCustomDays({ ...p }, p.custom_days, program.num_days);
    return { ...pc, day_pattern: pc.custom_days };
  });
}
/** Frequency % -> gap in days, using the cycle length (see docs/gap-scheduling.md §6). */
export function percToGap(perc, numDays) {
  const n = Math.max(1, numDays);
  const k = Math.round(((perc || 0) * n) / 100);
  if (k <= 0) return 30;
  return Math.max(0, Math.min(30, Math.round(n / k) - 1));
}

/** Gap in days -> frequency %, snapped to the day grid. */
export function gapToPerc(gap, numDays) {
  const n = Math.max(1, numDays);
  const k = Math.round(n / (Math.max(0, gap) + 1));
  return snapPerc((k / n) * 100, n);
}

/** Switch a program's scheduling mode, converting every piece and
 * clearing the pinned routine (a frequency routine is not a gap
 * session and vice versa). The play log is kept. */
export function convertMode(program, toMode) {
  program.mode = toMode === 'gap' ? 'gap' : 'frequency';
  program.pieces.forEach((pc) => {
    // Fixed days are ignored in gap mode but preserved. Their count
    // seeds the gap, and returning to frequency mode restores the
    // fixed schedule instead of overwriting perc from the gap.
    const fixed = pc.custom_days?.length
      ? setCustomDays(pc, pc.custom_days, program.num_days).custom_days : null;
    if (program.mode === 'gap') pc.gap = percToGap(pc.perc, program.num_days);
    else if (!fixed) pc.perc = gapToPerc(pc.gap, program.num_days);
  });
  program.pinned_routine = null;
  program.is_routine_pinned = false;
}

export function piecesPerDay(program) {
  return program.pieces.reduce((sum, p) => sum + (p.perc || 0), 0) / 100;
}
