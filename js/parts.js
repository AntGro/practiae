// Storage split (schema 2.0.0): the in-memory document stays whole —
// { schema_version, programs[], current_program_id } — but persistence
// stores it as small parts so a save only moves what changed. Until v2
// the whole document was ONE file (practiae.json, ~91 KB with a pinned
// 16-day routine), re-uploaded on every tick and day switch, when the
// actual change is often ~100 bytes.
//
// Parts (key -> file, one folder per program on Drive / one storage
// key per part locally):
//   settings     -> settings.json    { current_program_id, programs:
//                                      [{id, name, order_index}] } —
//                                      the commit point, written last.
//   program:<id> -> program.json     the program's own fields (name,
//                                      num_days, mode, groups, …)
//   pieces:<id>  -> pieces.json      the pieces array (~22 KB)
//   routine:<id> -> routine.json     the pinned routine, WITHOUT its
//                                      done marks (~68 KB)
//   day:<id>     -> day_to_day.json  selected_day, done marks,
//                                      play_log — the hot, tiny part
//                                      written on every tick.
// Every part body carries kind + schema_version (+ program_id), so a
// mismatched or partial set is detectable at load. Per-device
// preferences (theme, language, table/day-by-day view) are NOT data
// parts: they stay in localStorage by design.
//
// Pure functions — the node tests cover the round trip.

import { SCHEMA_VERSION } from './config.js';

export const SETTINGS_FILE = 'settings.json';
export const PROGRAM_FILE = 'program.json';
export const PIECES_FILE = 'pieces.json';
export const ROUTINE_FILE = 'routine.json';
export const DAY_FILE = 'day_to_day.json';
export const LEGACY_BACKUP_NAME = 'practiae.backup-v1.json';

export const partKey = {
  settings: () => 'settings',
  program: (id) => `program:${id}`,
  pieces: (id) => `pieces:${id}`,
  routine: (id) => `routine:${id}`,
  day: (id) => `day:${id}`,
};
export const PART_FILES = ['program', 'pieces', 'routine', 'day'];
export const partFileName = (kind) => ({
  program: PROGRAM_FILE, pieces: PIECES_FILE, routine: ROUTINE_FILE, day: DAY_FILE,
}[kind]);

/** Split a whole document into its storage parts. */
export function splitDoc(doc) {
  const programs = Array.isArray(doc?.programs) ? doc.programs : [];
  const parts = [{
    key: partKey.settings(), name: SETTINGS_FILE, programId: null,
    body: {
      kind: 'settings', schema_version: SCHEMA_VERSION,
      current_program_id: doc?.current_program_id ?? null,
      programs: programs.map((p) => ({ id: p.id, name: p.name, order_index: p.order_index ?? 0 })),
    },
  }];
  for (const p of programs) {
    const { pieces, pinned_routine, selected_day, play_log, ...fields } = p;
    parts.push({
      key: partKey.program(p.id), name: PROGRAM_FILE, programId: p.id,
      body: { kind: 'program', schema_version: SCHEMA_VERSION, program_id: p.id, ...fields },
    });
    parts.push({
      key: partKey.pieces(p.id), name: PIECES_FILE, programId: p.id,
      body: { kind: 'pieces', schema_version: SCHEMA_VERSION, program_id: p.id, pieces: pieces || [] },
    });
    // Done marks move to the day part: they change on every tick, the
    // routine grid only on Generate. `done: null` records "the routine
    // carries no done key" (gap sessions never do), so the round trip
    // is exact rather than adding a key the routine never had.
    let routine = null;
    let done = null;
    if (pinned_routine && typeof pinned_routine === 'object') {
      const { done: d, ...rest } = pinned_routine;
      routine = rest;
      done = 'done' in pinned_routine ? (d ?? null) : null;
    }
    parts.push({
      key: partKey.routine(p.id), name: ROUTINE_FILE, programId: p.id,
      body: { kind: 'routine', schema_version: SCHEMA_VERSION, program_id: p.id, routine },
    });
    parts.push({
      key: partKey.day(p.id), name: DAY_FILE, programId: p.id,
      body: {
        kind: 'day_to_day', schema_version: SCHEMA_VERSION, program_id: p.id,
        selected_day: selected_day ?? 0, done, play_log: play_log || [],
      },
    });
  }
  return parts;
}

/** Reassemble a document from part bodies (Map or plain object,
 * key -> body|null). Missing parts degrade to empty defaults; the
 * caller runs normaliseDoc over the result. */
export function assembleDoc(bodies) {
  const get = (k) => (bodies instanceof Map ? bodies.get(k) : bodies[k]) || null;
  const settings = get(partKey.settings());
  const index = Array.isArray(settings?.programs) ? settings.programs : [];
  const programs = index.filter((e) => e && typeof e.id === 'string').map((entry) => {
    const id = entry.id;
    const rawFields = get(partKey.program(id)) || {};
    const { kind, schema_version, program_id, ...fields } = rawFields;
    const piecesBody = get(partKey.pieces(id));
    const routineBody = get(partKey.routine(id));
    const day = get(partKey.day(id)) || {};
    let pinned = routineBody?.routine ?? null;
    if (pinned && typeof pinned === 'object' && day.done != null) {
      pinned = { ...pinned, done: day.done };
    }
    return {
      ...fields, id,
      pieces: Array.isArray(piecesBody?.pieces) ? piecesBody.pieces : [],
      pinned_routine: pinned,
      selected_day: day.selected_day ?? 0,
      play_log: Array.isArray(day.play_log) ? day.play_log : [],
    };
  });
  return {
    schema_version: SCHEMA_VERSION,
    programs,
    current_program_id: settings?.current_program_id ?? programs[0]?.id ?? null,
  };
}

/** Canonical JSON for a part body — the diff/baseline form both
 * adapters compare and store. */
export function partJson(body) {
  return JSON.stringify(body, null, 2);
}
