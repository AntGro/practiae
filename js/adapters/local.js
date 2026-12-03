// Local adapter: localStorage. Works offline, no sign-in.
// Used as the default mode, as the fallback when Drive is unavailable,
// and (with its own key prefix) as the demo adapter — demo data never
// touches the real local data or Drive.
//
// The document is stored split into parts (see js/parts.js), one
// storage key per part: `<base>:v2.1.0:settings`,
// `<base>:v2.1.0:pieces:<programId>`, … — the key segment is the
// schema version (x.y.z). Older generations migrate on first load:
// the previous version's keys (v2.0.0) and the interim `<base>:v2:`
// keys (briefly shipped 2 Dec 2026 with the version stamped as a
// bare number) are copied to the current keys and removed; a v1
// document (one key, `<base>:v1`) is split into parts and its key
// left untouched as a backup, removed only by clearLocalData().

import { splitDoc, assembleDoc, partJson, partKey } from '../parts.js';
import { SCHEMA_VERSION } from '../config.js';

const BASE = 'practiae-gdrive';
export const DEMO_BASE = 'practiae-gdrive:demo';
const KEY = `${BASE}:v1`;
export const DEMO_KEY = `${DEMO_BASE}:v1`;

const keyFor = (base, key) => `${base}:v${SCHEMA_VERSION}:${key}`;
const interimKeyFor = (base, key) => `${base}:v2:${key}`;
const legacyKeyFor = (base, key) => `${base}:v2.0.0:${key}`;
const PART_KINDS = ['program', 'pieces', 'routine', 'day'];

export function createLocalAdapter(base = BASE) {
  const written = new Map(); // part key -> JSON last written/loaded
  let knownPrograms = new Set();

  // Read a full part set stored under one key generation. Returns the
  // assembled document, or null when that generation has no settings.
  function loadFrom(keyFn, writtenMap) {
    const settingsRaw = localStorage.getItem(keyFn(base, partKey.settings()));
    if (!settingsRaw) return null;
    const bodies = new Map();
    const settings = JSON.parse(settingsRaw);
    bodies.set(partKey.settings(), settings);
    writtenMap.set(partKey.settings(), partJson(settings));
    for (const entry of settings.programs || []) {
      knownPrograms.add(entry.id);
      for (const kind of PART_KINDS) {
        const k = partKey[kind](entry.id);
        const raw = localStorage.getItem(keyFn(base, k));
        if (raw) { const body = JSON.parse(raw); bodies.set(k, body); writtenMap.set(k, partJson(body)); }
      }
    }
    return assembleDoc(bodies);
  }

  return {
    kind: 'local',
    label: 'Local (this browser)',
    async load() {
      try {
        const current = loadFrom(keyFor, written);
        if (current) return current;
        // Previous schema version's keys: same part layout, older key
        // generation. The written-baseline is NOT carried over, so
        // the save below re-writes every part under the current keys.
        const legacy = loadFrom(legacyKeyFor, new Map());
        if (legacy) {
          await this.save(legacy);
          const doomed = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith(`${base}:v2.0.0:`)) doomed.push(k);
          }
          doomed.forEach((k) => localStorage.removeItem(k));
          return legacy;
        }
        // Interim v2: keys: same part layout, older key generation.
        // The written-baseline is NOT carried over, so the save below
        // re-writes every part under the current keys.
        const interim = loadFrom(interimKeyFor, new Map());
        if (interim) {
          await this.save(interim);
          const doomed = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith(`${base}:v2:`)) doomed.push(k);
          }
          doomed.forEach((k) => localStorage.removeItem(k));
          return interim;
        }
        const rawV1 = localStorage.getItem(`${base}:v1`);
        if (rawV1) {
          const doc = JSON.parse(rawV1);
          this.save(doc); // migrate: write the split parts alongside
          return doc;
        }
        return null;
      } catch { return null; }
    },
    async save(doc) {
      const parts = splitDoc(doc);
      const ids = new Set((doc.programs || []).map((p) => p.id));
      // Programs deleted since the last save lose their part keys.
      for (const id of knownPrograms) {
        if (!ids.has(id)) {
          for (const kind of PART_KINDS) {
            localStorage.removeItem(keyFor(base, partKey[kind](id)));
            written.delete(partKey[kind](id));
          }
        }
      }
      knownPrograms = ids;
      for (const part of parts) {
        const json = partJson(part.body);
        if (written.get(part.key) === json) continue;
        localStorage.setItem(keyFor(base, part.key), json);
        written.set(part.key, json);
      }
    },
    async status() { return { ok: true, detail: 'Saved in this browser only' }; },
    async deleteData() { clearLocalData(); },
  };
}

/** Remove every Practiae key (all generations, real and demo). */
export function clearLocalData() {
  try {
    const doomed = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k.startsWith(`${BASE}:v`) || k.startsWith(`${DEMO_BASE}:v`))) doomed.push(k);
    }
    doomed.forEach((k) => localStorage.removeItem(k));
  } catch {}
}
export { KEY as LOCAL_STORAGE_KEY };
