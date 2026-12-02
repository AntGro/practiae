// Google Drive adapter — single-file, front-only, like DeLaClaw's drive
// adapter but simplified: Practiae's whole document is ONE file,
// `practiae.json`, in a `Practiae/` (prod) or `PractiaeDev/` (localhost)
// folder. No server, no client secret: a direct OAuth 2.0 implicit
// redirect for sign-in, `drive.file` scope only (the app can only see
// files it created).
//
// Flow: find-or-create folder -> find-or-create practiae.json -> download
// on boot -> debounced upload (2s) on every mutation -> poll every 30s
// for remote changes (md5). Before overwriting, re-read the file's md5:
// if it changed since our last read/write, download and compare — the
// same content (another tab saved the identical doc, or our own save
// raced the check) is adopted, not a conflict; only a genuinely
// different remote doc refuses the save instead of being silently
// overwritten. After every upload the md5 is re-read from the server:
// the upload response does not reliably carry md5Checksum, and trusting
// it once made every second save "conflict" with the app's own first
// save. (DeLaClaw learned ETags are not returned in practice for Drive
// files, so md5 is the pre-check here, as in its extension contracts.)
//
// Token: in-memory + sessionStorage (survives refresh within its ~1h
// lifetime), never in the data file, never in localStorage.

import { DRIVE_SCOPE, DATA_FILE_NAME, driveFolderName } from '../config.js';
import { t } from '../prefs.js';

const TOKEN_KEY = 'practiae_drive_token';
const DEBOUNCE_MS = 2000;
const POLL_MS = 30000;

let cachedToken = null;
let tokenExpiry = 0;
let pendingToken = null;

function loadPersistedToken() {
  try {
    const raw = sessionStorage.getItem(TOKEN_KEY);
    if (!raw) return null;
    const { token, expiry } = JSON.parse(raw);
    if (token && expiry && Date.now() < expiry - 60000) return { token, expiry };
  } catch {}
  return null;
}
function persistToken(token, expiry) {
  try { sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token, expiry })); } catch {}
}
export function clearDriveToken() {
  cachedToken = null; tokenExpiry = 0; pendingToken = null;
  try { sessionStorage.removeItem(TOKEN_KEY); } catch {}
}

// Turn a sign-in failure into a message the user can act on. The origin
// hint belongs only to origin errors — a blocked popup is not an origin
// problem, and "Save failed" never applies to a sign-in at all.
export function signInErrorMessage(err) {
  const raw = String(err || '');
  if (raw.includes('popup_failed_to_open')) return t('signInPopupBlocked');
  if (raw.includes('popup_closed_by_user')) return t('signInPopupClosed');
  if (raw.includes('access_denied')) return t('signInDenied');
  if (raw.includes('origin')) return t('signInFailed', { err: raw });
  return t('signInFailedGeneric', { err: raw });
}

// --- Sign-in: direct OAuth redirect, no GIS ---
// GIS is not used for sign-in any more. Its popup flow gets blocked
// (popup_failed_to_open even on a real click), and its redirect mode
// was observed in the user's Chrome (2 Dec 2026, on practiae.com and
// practiae.pages.dev alike) opening the sign-in in a separate tab
// whose token never reached the app tab. Instead, sign-in navigates
// this tab straight to Google's authorization endpoint (OAuth 2.0
// implicit flow, response_type=token): a plain navigation cannot be
// popup-blocked or diverted, and Google returns to the app page with
// the token in the URL fragment (#access_token=…). The redirect_uri —
// the app page's own URL — must be registered on the OAuth client for
// every origin AND path the app runs on: Cloudflare Pages serves the
// app at /app (it redirects /app.html there), GitHub Pages at
// /practiae/app.html, so both forms are registered.

const STATE_KEY = 'practiae_oauth_state';

/** Parse an OAuth redirect return fragment. Pure, so the node tests cover it. */
export function parseRedirectHash(hash) {
  const p = new URLSearchParams(String(hash || '').replace(/^#/, ''));
  const token = p.get('access_token');
  if (token) {
    const r = { token, expiresIn: +(p.get('expires_in') || 3600) };
    const s = p.get('state');
    if (s) r.state = s;
    return r;
  }
  const error = p.get('error');
  if (error) return { error };
  return null;
}

/** True when this page load is an OAuth redirect return carrying a token. */
export function driveRedirectPending() {
  try { return !!parseRedirectHash(location.hash)?.token; } catch { return false; }
}

function clearHash() {
  try { history.replaceState(null, '', location.pathname + location.search); } catch {}
}

// `interactive` callers (boot load, switch to Drive, delete my data) may
// start the redirect when no token is available. Non-interactive callers
// (save, poll) must never navigate the page away mid-session: they only
// ever use an existing token, and fail with tokenExpired otherwise.
export async function getDriveToken(clientId, interactive = true) {
  // An OAuth redirect return carries the token (or the error) in the fragment.
  const ret = typeof location !== 'undefined' ? parseRedirectHash(location.hash) : null;
  if (ret?.token) {
    // CSRF guard: when a state was stored before navigating away, the
    // return must echo it.
    let expected = null;
    try { expected = sessionStorage.getItem(STATE_KEY); sessionStorage.removeItem(STATE_KEY); } catch {}
    clearHash();
    if (expected && ret.state !== expected) throw new Error(signInErrorMessage('state mismatch'));
    cachedToken = ret.token;
    tokenExpiry = Date.now() + ret.expiresIn * 1000;
    persistToken(cachedToken, tokenExpiry);
    return cachedToken;
  }
  if (ret?.error) { clearHash(); throw new Error(signInErrorMessage(ret.error)); }
  if (cachedToken && Date.now() < tokenExpiry - 60000) return cachedToken;
  const persisted = loadPersistedToken();
  if (persisted) { cachedToken = persisted.token; tokenExpiry = persisted.expiry; return cachedToken; }
  if (!interactive) throw new Error(t('tokenExpired'));
  // Remember the chosen mode across the round trip: the return lands on
  // the bare app page, without the hero's ?drive=1.
  try { localStorage.setItem('practiae:mode', 'drive'); } catch {}
  const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
  try { sessionStorage.setItem(STATE_KEY, state); } catch {}
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: location.origin + location.pathname,
    response_type: 'token',
    scope: DRIVE_SCOPE,
    include_granted_scopes: 'true',
    state,
  });
  location.href = `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  // The page is navigating away; this promise never settles.
  return new Promise(() => {});
}

async function driveFetch(token, url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
  if (res.status === 401) { clearDriveToken(); throw new Error(t('tokenExpired')); }
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json()).error?.message || ''; } catch {}
    throw new Error(t('driveRequestFailed', { status: res.status, detail }).trim());
  }
  return res;
}

async function findOrCreateFolder(token, name) {
  const q = encodeURIComponent(`name='${name.replace(/'/g, "\\'")}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const list = await (await driveFetch(token, `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`)).json();
  if (list.files?.length) return list.files[0].id;
  const created = await (await driveFetch(token, 'https://www.googleapis.com/drive/v3/files', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder' }),
  })).json();
  return created.id;
}

async function fileMeta(token, folderId) {
  const q = encodeURIComponent(`name='${DATA_FILE_NAME}' and '${folderId}' in parents and trashed=false`);
  const list = await (await driveFetch(token,
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,md5Checksum,modifiedTime)`)).json();
  return list.files?.[0] || null;
}

export function createDriveAdapter(clientId, onStatus, onRemoteChange) {
  let folderId = null;
  let fileId = null;
  let lastMd5 = null;
  let lastDocJson = null; // the doc body as last read or written by us
  let saveTimer = null;
  let pollTimer = null;
  let pendingDoc = null;
  let saveInFlight = false;
  let destroyed = false;

  async function ensureFile(token) {
    if (!folderId) folderId = await findOrCreateFolder(token, driveFolderName());
    if (!fileId) {
      const meta = await fileMeta(token, folderId);
      if (meta) { fileId = meta.id; lastMd5 = meta.md5Checksum || null; }
    }
    return fileId;
  }

  async function upload(token, doc) {
    const body = JSON.stringify(doc, null, 2);
    if (!fileId) {
      const metadata = { name: DATA_FILE_NAME, mimeType: 'application/json', parents: [folderId] };
      const form = new FormData();
      form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
      form.append('file', new Blob([body], { type: 'application/json' }));
      const created = await (await driveFetch(token,
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
        { method: 'POST', body: form })).json();
      fileId = created.id;
      // The upload response does not reliably carry md5Checksum:
      // re-read the metadata so the next save's pre-check compares
      // against the file as it now is, not as it was before this save.
      const after = await fileMeta(token, folderId);
      lastMd5 = after?.md5Checksum || created.md5Checksum || null;
      lastDocJson = body;
      return;
    }
    // md5 pre-check: refuse to overwrite a remote change we have not seen.
    const meta = await fileMeta(token, folderId);
    if (meta && lastMd5 && meta.md5Checksum && meta.md5Checksum !== lastMd5 && meta.id === fileId) {
      // The file changed since our last read/write. If what is there
      // now is the content we already hold — another tab saved the
      // identical doc, or our own previous save raced this check —
      // it is not a conflict: adopt the new md5 and proceed.
      let same = false;
      try {
        const res = await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`);
        same = JSON.stringify(await res.json(), null, 2) === lastDocJson;
      } catch {}
      if (!same) throw new Error(t('driveConflict'));
      lastMd5 = meta.md5Checksum;
    }
    await driveFetch(token,
      `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
    const after = await fileMeta(token, folderId);
    lastMd5 = after?.md5Checksum || lastMd5;
    lastDocJson = body;
  }

  function scheduleSave(doc) {
    pendingDoc = doc;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      if (destroyed || !pendingDoc) return;
      const docToSave = pendingDoc; pendingDoc = null;
      saveInFlight = true;
      try {
        onStatus?.({ state: 'saving' });
        // Non-interactive: a save must never redirect the page away to
        // re-sign-in; an expired token fails the save visibly instead.
        const token = await getDriveToken(clientId, false);
        await ensureFile(token);
        await upload(token, docToSave);
        onStatus?.({ state: 'saved', detail: t('statusSavedToDrive') });
      } catch (err) {
        pendingDoc = docToSave;
        onStatus?.({ state: 'error', detail: String(err.message || err) });
      } finally { saveInFlight = false; }
    }, DEBOUNCE_MS);
  }

  function startPolling() {
    clearInterval(pollTimer);
    pollTimer = setInterval(async () => {
      // Skip only while a save is actually in flight. A doc left pending
      // by a FAILED save must not block polling: the poll is what
      // refreshes lastMd5 and adopts the remote version, so blocking it
      // deadlocked every later save into the same conflict.
      if (destroyed || !fileId || saveInFlight) return;
      try {
        const token = await getDriveToken(clientId, false);
        const meta = await fileMeta(token, folderId);
        if (meta && lastMd5 && meta.md5Checksum && meta.md5Checksum !== lastMd5) {
          lastMd5 = meta.md5Checksum;
          const res = await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`);
          const remote = await res.json();
          // The app adopts the remote doc as its new base; a stale
          // pending save of the pre-adoption doc must not overwrite it.
          pendingDoc = null;
          lastDocJson = JSON.stringify(remote, null, 2);
          onRemoteChange?.(remote);
        }
      } catch { /* poll failures are silent; next poll retries */ }
    }, POLL_MS);
  }

  return {
    kind: 'drive',
    label: 'Google Drive',
    async load() {
      const token = await getDriveToken(clientId, true);
      await ensureFile(token);
      if (!fileId) return null;
      const res = await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`);
      const doc = await res.json();
      lastDocJson = JSON.stringify(doc, null, 2);
      startPolling();
      return doc;
    },
    async save(doc) { scheduleSave(doc); },
    async flush(doc) {
      clearTimeout(saveTimer);
      pendingDoc = null;
      const token = await getDriveToken(clientId, true);
      await ensureFile(token);
      await upload(token, doc);
    },
    async status() { return { ok: !!cachedToken, detail: fileId ? t('driveFileStatus', { folder: driveFolderName() }) : t('driveNoFile') }; },
    // Delete my data (Settings): trash the Drive file itself, not just
    // the local copy. No file yet -> nothing to delete.
    async deleteData() {
      const token = await getDriveToken(clientId, true);
      await ensureFile(token);
      if (!fileId) return;
      await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${fileId}`, { method: 'DELETE' });
      fileId = null; lastMd5 = null; lastDocJson = null;
    },
    destroy() { destroyed = true; clearTimeout(saveTimer); clearInterval(pollTimer); },
  };
}
