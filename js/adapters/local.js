// Local adapter: localStorage. Works offline, no sign-in.
// Used as the default mode, as the fallback when Drive is unavailable,
// and (with its own key prefix) as the demo adapter — demo data never
// touches the real local data or Drive.
//
// Schema v2 stores the document split into parts (see js/parts.js),
// one storage key per part: `<base>:v2:settings`,
// `<base>:v2:pieces:<programId>`, … A v1 document (one key,
// `<base>:v1`) is migrated in place on first load; the v1 key is left
// untouched as a backup and removed only by clearLocalData().

import { splitDoc, assembleDoc, partJson, partKey } from '../parts.js';

const BASE = 'practiae-gdrive';
export const DEMO_BASE = 'practiae-gdrive:demo';
const KEY = `${BASE}:v1`;
export const DEMO_KEY = `${DEMO_BASE}:v1`;

const v2Key = (base, key) => `${base}:v2:${key}`;

export function createLocalAdapter(base = BASE) {
  const written = new Map(); // part key -> JSON last written/loaded
  let knownPrograms = new Set();
  return {
    kind: 'local',
    label: 'Local (this browser)',
    async load() {
      try {
        const settingsRaw = localStorage.getItem(v2Key(base, partKey.settings()));
        if (settingsRaw) {
          const bodies = new Map();
          const settings = JSON.parse(settingsRaw);
          bodies.set(partKey.settings(), settings);
          written.set(partKey.settings(), partJson(settings));
          for (const entry of settings.programs || []) {
            knownPrograms.add(entry.id);
            for (const kind of ['program', 'pieces', 'routine', 'day']) {
              const k = partKey[kind](entry.id);
              const raw = localStorage.getItem(v2Key(base, k));
              if (raw) { const body = JSON.parse(raw); bodies.set(k, body); written.set(k, partJson(body)); }
            }
          }
          return assembleDoc(bodies);
        }
        const rawV1 = localStorage.getItem(`${base}:v1`);
        if (rawV1) {
          const doc = JSON.parse(rawV1);
          this.save(doc); // migrate: write the v2 parts alongside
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
          for (const kind of ['program', 'pieces', 'routine', 'day']) {
            localStorage.removeItem(v2Key(base, partKey[kind](id)));
            written.delete(partKey[kind](id));
          }
        }
      }
      knownPrograms = ids;
      for (const part of parts) {
        const json = partJson(part.body);
        if (written.get(part.key) === json) continue;
        localStorage.setItem(v2Key(base, part.key), json);
        written.set(part.key, json);
      }
    },
    async status() { return { ok: true, detail: 'Saved in this browser only' }; },
    async deleteData() { clearLocalData(); },
  };
}

/** Remove every Practiae key (v1 and v2, real and demo). */
export function clearLocalData() {
  try {
    const doomed = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && (k === KEY || k === DEMO_KEY || k.startsWith(`${BASE}:v2:`) || k.startsWith(`${DEMO_BASE}:v2:`))) doomed.push(k);
    }
    doomed.forEach((k) => localStorage.removeItem(k));
  } catch {}
}
export { KEY as LOCAL_STORAGE_KEY };
