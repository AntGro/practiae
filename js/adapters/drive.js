// Google Drive adapter — front-only, `drive.file` scope only (the app
// can only see files it created), direct OAuth 2.0 implicit redirect
// for sign-in, no server, no client secret.
//
// Storage (schema 2.0.0): the document is split into parts (js/parts.js)
// inside a `Practiae/` (prod) or `PractiaeDev/` (localhost) folder:
// settings.json at the root, one subfolder per program (named by the
// program id) holding program.json / pieces.json / routine.json /
// day_to_day.json. A save uploads only the parts whose content
// changed — ticking a piece moves the ~100-byte day_to_day.json, not
// the ~91 KB whole document v1 re-uploaded every time. settings.json
// is written last: it is the commit point a load reads first.
//
// A v1 `practiae.json` is migrated on load: parts are written from it,
// then it is renamed `practiae.backup-v1.json`. If the migration fails
// mid-way, the session falls back to the legacy single-file path and
// the next load retries — the user's data is never held hostage to a
// half-finished migration.
//
// Conflict rule, per part (unchanged from v1): before overwriting,
// compare the remote md5 with the md5 as last read/written; if it
// moved, download — identical content (another tab saved the same
// thing, or our own save raced the check) is adopted, only a genuinely
// different remote part refuses the save. After every upload the md5
// is re-read from the server: the upload response does not reliably
// carry md5Checksum, and trusting it once made every second save
// "conflict" with the app's own first save.
//
// Poll: one file listing every 30 s (drive.file scope sees this OAuth
// client's files, so the listing is filtered to the Practiae subtree);
// only parts whose md5 moved are downloaded, then the document is
// reassembled and handed to the app.
//
// Token: in-memory + sessionStorage (survives refresh within its ~1h
// lifetime), never in the data files, never in localStorage. When it
// lapses, the GIS token client renews it silently (see below) — the
// redirect sign-in is only the fallback.

import { DRIVE_SCOPE, DATA_FILE_NAME, driveFolderName } from '../config.js';
import { splitDoc, assembleDoc, partJson, partKey, partFileName, PART_FILES, SETTINGS_FILE, LEGACY_BACKUP_NAME } from '../parts.js';
import { normaliseDoc } from '../store.js';
import { t } from '../prefs.js';

const TOKEN_KEY = 'practiae_drive_token';
const DEBOUNCE_MS = 2000;
const POLL_MS = 30000;
const FOLDER_MIME = 'application/vnd.google-apps.folder';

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
// Renewal generation: bumped by every clearDriveToken() (sign-out,
// a 401, Delete my data). A silent renewal captures the generation
// when it starts; if it has moved by the time the tab becomes
// usable or the GIS callback fires, the renewal is invalidated —
// its token is dropped, never persisted — so a sign-out cannot be
// undone by a renewal that was already in flight. (DeLaClaw's
// waiter carries the same guard.)
let renewalGeneration = 0;
function renewalInvalidatedError() {
  const e = new Error('renewal_invalidated');
  e.invalidated = true;
  return e;
}
export function clearDriveToken() {
  cachedToken = null; tokenExpiry = 0; pendingToken = null;
  renewalGeneration += 1;
  // Settle the in-flight renewal too: generation invalidation alone
  // only helps when the GIS callback eventually fires — if it never
  // does, the single-flight promise would wedge every later renewal
  // behind it for the rest of the session.
  if (cancelPendingRenewal) {
    const cancel = cancelPendingRenewal;
    cancelPendingRenewal = null;
    cancel(renewalInvalidatedError());
  }
  try { sessionStorage.removeItem(TOKEN_KEY); } catch {}
}

// Google account email for login_hint — persisted in localStorage
// (survives PWA restarts, unlike the sessionStorage token) so re-auth
// can skip the account chooser. Same pattern as DeLaClaw's
// claw_drive_email. It is a hint only, never an identity check.
const EMAIL_KEY = 'practiae_drive_email';
export function getStoredDriveEmail() {
  try { return localStorage.getItem(EMAIL_KEY) || ''; } catch { return ''; }
}
export function storeDriveEmail(email) {
  try { if (email) localStorage.setItem(EMAIL_KEY, email); } catch {}
}
export function clearDriveEmail() {
  try { localStorage.removeItem(EMAIL_KEY); } catch {}
}

// --- Offline mirror (DeLaClaw pattern) ---
// Every document the adapter has confirmed against Drive — loaded,
// saved, or adopted from a poll — is mirrored to localStorage. If a
// later load cannot reach Drive (or cannot get a token without
// navigating away), the app boots from the mirror READ-ONLY instead
// of falling back to the separate local dataset: the user's own
// data stays visible, writes are refused, and a successful live
// load (poll probe or Retry) exits read-only mode. Sign-out and
// Delete my data clear the mirror. The mirror is deliberately NOT
// bound to an account: the browser profile is assumed to be one
// person's (owner's call, 5 Dec 2026) — a second account signing
// in overwrites it on its first successful load.
const MIRROR_KEY = 'practiae:drive-mirror';
export function writeDriveMirror(doc) {
  try {
    localStorage.setItem(MIRROR_KEY, JSON.stringify({ email: getStoredDriveEmail(), savedAt: Date.now(), doc }));
  } catch {}
}
export function readDriveMirror() {
  try {
    const raw = JSON.parse(localStorage.getItem(MIRROR_KEY) || 'null');
    if (raw && raw.doc && Array.isArray(raw.doc.programs)) return raw;
  } catch {}
  return null;
}
export function clearDriveMirror() {
  try { localStorage.removeItem(MIRROR_KEY); } catch {}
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

// --- Sign-in: direct OAuth redirect; renewal: GIS, silent ---
// GIS is not used for sign-in. Its popup flow gets blocked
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
  if (ret) {
    // CSRF guard, fail closed: a redirect return is only trusted when
    // it echoes the state stored before navigating away. A missing or
    // mismatched state means this fragment was not provoked by our
    // sign-in (e.g. a crafted link carrying someone else's token) —
    // never adopt its token, and never trust its error either.
    let expected = null;
    try { expected = sessionStorage.getItem(STATE_KEY); sessionStorage.removeItem(STATE_KEY); } catch {}
    clearHash();
    if (!expected || ret.state !== expected) {
      throw Object.assign(new Error(signInErrorMessage('state mismatch')), { authFailure: true });
    }
  }
  if (ret?.token) {
    cachedToken = ret.token;
    tokenExpiry = Date.now() + ret.expiresIn * 1000;
    persistToken(cachedToken, tokenExpiry);
    return cachedToken;
  }
  if (ret?.error) {
    // A redirect-return error is the answer to an explicit sign-in
    // attempt: callers must surface it, never retry or mask it.
    throw Object.assign(new Error(signInErrorMessage(ret.error)), { authFailure: true });
  }
  if (cachedToken && Date.now() < tokenExpiry - 60000) return cachedToken;
  const persisted = loadPersistedToken();
  if (persisted) { cachedToken = persisted.token; tokenExpiry = persisted.expiry; return cachedToken; }
  // Silent renewal before anything user-visible (DeLaClaw's
  // mechanism): with the account cached on this device, the GIS
  // token client may mint a fresh token with no UI at all. Any
  // failure falls through — non-interactive callers throw
  // tokenExpired, interactive ones start the redirect sign-in.
  if (getStoredDriveEmail()) {
    try { return await renewTokenSilently(clientId); } catch {}
  }
  if (!interactive) throw new Error(t('tokenExpired'));
  // Remember the chosen mode across the round trip: the return lands on
  // the bare app page, without the hero's ?drive=1.
  try { localStorage.setItem('practiae:mode', 'drive'); } catch {}
  const stateBytes = new Uint8Array(16);
  crypto.getRandomValues(stateBytes);
  const state = [...stateBytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  try { sessionStorage.setItem(STATE_KEY, state); } catch {}
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: location.origin + location.pathname,
    response_type: 'token',
    scope: DRIVE_SCOPE,
    include_granted_scopes: 'true',
    state,
  });
  // With the account cached from a previous sign-in, Google can skip
  // the account chooser (the painful step inside an installed PWA).
  const hint = getStoredDriveEmail();
  if (hint) params.set('login_hint', hint);
  location.href = `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
  // The page is navigating away; this promise never settles.
  return new Promise(() => {});
}

// --- Silent renewal (GIS token client, renewal only) ---
// An implicit-flow token lives ~1h and carries no refresh token, so
// renewal means minting a new one. requestAccessToken({ prompt: '' })
// does that with no UI while the Google session and the grant stand
// in this browser. Attempted only when this device has signed in
// before (the cached account email is the hint), single-flight, and
// deferred while the tab is hidden or unfocused — GIS opens a popup
// window, and starting one from a background tab would strand it
// (DeLaClaw gates the same way). A failure is not retried for
// RENEWAL_RETRY_MS, so a dead Google session degrades to the old
// behaviour (banner + redirect) instead of a popup attempt every
// poll. In the installed PWA the popup machinery is unreliable, so
// there renewal simply fails and falls back.
const RENEWAL_RETRY_MS = 5 * 60 * 1000;
let pendingRenewal = null;
let cancelPendingRenewal = null; // rejects the in-flight renewal's GIS stage
let lastRenewalFailure = 0;

// Bounded: a renewal that waits forever for a usable tab would
// wedge every later token request behind it (the single-flight
// promise never settles). After RENEWAL_WAIT_MS the renewal rejects
// and the caller falls back as if renewal had failed — the 5-minute
// cooldown then applies, so a background tab is not retried on
// every poll.
const RENEWAL_WAIT_MS = 20000;
export function waitUntilTabUsable(timeoutMs = RENEWAL_WAIT_MS) {
  // Visibility is the gate, NOT window focus: WebKit reports
  // hasFocus() as false for a frontmost standalone PWA (and may
  // never fire the window focus event), which would make every
  // renewal burn the full wait and fail on iOS before GIS even
  // runs. Focus events still wake the wait early when they arrive.
  if (typeof document === 'undefined' || !document.hidden) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => { cleanup(); resolve(false); }, timeoutMs);
    const check = () => {
      if (!document.hidden) { cleanup(); resolve(true); }
    };
    const cleanup = () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
  });
}

function renewTokenSilently(clientId) {
  if (pendingRenewal) return pendingRenewal;
  if (Date.now() - lastRenewalFailure < RENEWAL_RETRY_MS) {
    return Promise.reject(new Error('renewal_recently_failed'));
  }
  const generation = renewalGeneration;
  const mine = pendingRenewal = (async () => {
    if (!(await waitUntilTabUsable())) throw new Error('renewal_wait_timeout');
    if (generation !== renewalGeneration) throw renewalInvalidatedError();
    return new Promise((resolve, reject) => {
      cancelPendingRenewal = reject;
      if (typeof google === 'undefined' || !google.accounts?.oauth2) { reject(new Error('gsi_unavailable')); return; }
      const client = google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: DRIVE_SCOPE,
        hint: getStoredDriveEmail() || undefined,
        callback: (resp) => {
          if (generation !== renewalGeneration) { reject(renewalInvalidatedError()); return; }
          if (resp.error) { reject(new Error(resp.error)); return; }
          cachedToken = resp.access_token;
          tokenExpiry = Date.now() + (resp.expires_in || 3600) * 1000;
          persistToken(cachedToken, tokenExpiry);
          resolve(cachedToken);
        },
        error_callback: (err) => reject(new Error(err?.type || 'renewal_failed')),
      });
      client.requestAccessToken({ prompt: '' });
    });
  })().then(
    (token) => {
      // Identity-checked cleanup: a stale chain settling late must
      // not clear a newer renewal's state.
      if (pendingRenewal === mine) { pendingRenewal = null; cancelPendingRenewal = null; }
      return token;
    },
    (err) => {
      if (pendingRenewal === mine) { pendingRenewal = null; cancelPendingRenewal = null; }
      // Invalidation is a local decision (sign-out, a 401), not a
      // Google failure — it does not start the failure cooldown.
      if (!err?.invalidated) lastRenewalFailure = Date.now();
      throw err;
    },
  );
  return pendingRenewal;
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
  const q = encodeURIComponent(`name='${name.replace(/'/g, "\\'")}' and mimeType='${FOLDER_MIME}' and trashed=false`);
  const list = await (await driveFetch(token, `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`)).json();
  if (list.files?.length) return list.files[0].id;
  const created = await (await driveFetch(token, 'https://www.googleapis.com/drive/v3/files', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME }),
  })).json();
  return created.id;
}

async function listFiles(token, q) {
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,md5Checksum,parents)&pageSize=1000`;
  const list = await (await driveFetch(token, url)).json();
  return list.files || [];
}

async function downloadJson(token, fileId) {
  const res = await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`);
  return res.json();
}

async function readMd5(token, fileId) {
  try {
    const meta = await (await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${fileId}?fields=md5Checksum`)).json();
    return meta.md5Checksum || null;
  } catch { return null; }
}

export function createDriveAdapter(clientId, onStatus, onRemoteChange) {
  let rootId = null;
  let legacy = null;       // { id, md5, json } — the v1 practiae.json, while it rules
  let legacyMode = false;  // migration failed at load: legacy path for this session
  const partState = new Map();   // part key -> { fileId, folderId, md5, json }
  const partBodies = new Map();  // part key -> body, as last read or written
  const folderIds = new Map();   // program id -> Drive folder id
  let readOnly = false;
  // Why the mirror fallback engaged: 'auth' (no token could be
  // obtained — the session expired and silent renewal failed) vs
  // 'offline' (a token existed but the live load failed). The app
  // words the read-only state accordingly; Retry's behaviour also
  // differs (reconnect() forces the interactive sign-in).
  let readOnlyReason = null;
  const readOnlyText = () => t(readOnlyReason === 'auth' ? 'sessionExpiredReadOnly' : 'offlineReadOnly');
  let saveTimer = null;
  let pollTimer = null;
  let pendingDoc = null;
  let saveInFlight = false;
  let destroyed = false;

  async function ensureRoot(token) {
    if (!rootId) rootId = await findOrCreateFolder(token, driveFolderName());
    return rootId;
  }

  // The whole Practiae subtree (root children + program folders'
  // children). drive.file scope also sees OTHER apps' files created
  // under the same OAuth client — everything outside the subtree is
  // filtered out here and never touched.
  async function listTree(token) {
    const all = await listFiles(token, 'trashed=false');
    const rootChildren = all.filter((f) => f.parents?.includes(rootId));
    const folders = rootChildren.filter((f) => f.mimeType === FOLDER_MIME);
    const folderIdSet = new Set(folders.map((f) => f.id));
    const inPrograms = all.filter((f) => f.parents?.some((p) => folderIdSet.has(p)));
    return { rootChildren, folders, files: [...rootChildren.filter((f) => f.mimeType !== FOLDER_MIME), ...inPrograms] };
  }

  function setPart(key, file, body) {
    partState.set(key, { fileId: file.id, folderId: file.parents?.[0] || null, md5: file.md5Checksum || null, json: partJson(body) });
    partBodies.set(key, body);
  }

  async function ensureProgramFolder(token, programId) {
    if (folderIds.has(programId)) return folderIds.get(programId);
    const created = await (await driveFetch(token, 'https://www.googleapis.com/drive/v3/files', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: programId, mimeType: FOLDER_MIME, parents: [rootId] }),
    })).json();
    folderIds.set(programId, created.id);
    return created.id;
  }

  async function uploadPart(token, part) {
    const folderId = part.programId ? await ensureProgramFolder(token, part.programId) : rootId;
    const json = partJson(part.body);
    const st = partState.get(part.key);
    let fileId = st?.fileId || null;
    if (fileId) {
      await driveFetch(token, `https://www.googleapis.com/upload/drive/v3/files/${fileId}?uploadType=media`,
        { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: json });
    } else {
      const metadata = { name: part.name, mimeType: 'application/json', parents: [folderId] };
      const form = new FormData();
      form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
      form.append('file', new Blob([json], { type: 'application/json' }));
      const created = await (await driveFetch(token,
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
        { method: 'POST', body: form })).json();
      fileId = created.id;
    }
    // The upload response does not reliably carry md5Checksum: re-read
    // it, so the next save's pre-check compares against the file as it
    // now is, not as it was before this save.
    const md5 = await readMd5(token, fileId);
    partState.set(part.key, { fileId, folderId, md5, json });
    partBodies.set(part.key, part.body);
  }

  // Save the parts that changed (settings last — the commit point),
  // trashing the folders of programs that no longer exist.
  async function saveParts(token, doc) {
    const parts = splitDoc(doc);
    const newIds = new Set((doc.programs || []).map((p) => p.id));
    for (const id of [...folderIds.keys()]) {
      if (newIds.has(id)) continue;
      try {
        await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${folderIds.get(id)}`,
          { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });
      } catch { /* a failed trash is retried by the next save's listing */ }
      folderIds.delete(id);
      for (const kind of PART_FILES) { partState.delete(partKey[kind](id)); partBodies.delete(partKey[kind](id)); }
    }
    const changed = parts.filter((part) => partState.get(part.key)?.json !== partJson(part.body));
    if (!changed.length) return;
    // One fresh listing gives every part's current md5 for the
    // conflict pre-check.
    const tree = await listTree(token);
    const remoteById = new Map(tree.files.map((f) => [f.id, f]));
    const ordered = [...changed.filter((p) => p.key !== partKey.settings()),
      ...changed.filter((p) => p.key === partKey.settings())];
    for (const part of ordered) {
      const st = partState.get(part.key);
      if (st?.fileId) {
        const remote = remoteById.get(st.fileId);
        if (!remote) { partState.delete(part.key); } // vanished remotely: recreate below
        else if (st.md5 && remote.md5Checksum && remote.md5Checksum !== st.md5) {
          // Changed since our last read/write. Identical content (or
          // exactly what we are about to write) is adopted, not a
          // conflict; only a genuinely different remote part refuses.
          const remoteBody = await downloadJson(token, st.fileId);
          if (partJson(remoteBody) === partJson(part.body)) {
            partState.set(part.key, { ...st, md5: remote.md5Checksum, json: partJson(part.body) });
            partBodies.set(part.key, part.body);
            continue;
          }
          if (partJson(remoteBody) !== st.json) throw new Error(t('driveConflict'));
          st.md5 = remote.md5Checksum;
        }
      }
      await uploadPart(token, part);
    }
  }

  // The v1 single-file path, kept for sessions whose migration failed
  // (and retried at the next load, never mid-session).
  async function legacyUpload(token, doc) {
    const body = JSON.stringify(doc, null, 2);
    if (!legacy) {
      const metadata = { name: DATA_FILE_NAME, mimeType: 'application/json', parents: [rootId] };
      const form = new FormData();
      form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
      form.append('file', new Blob([body], { type: 'application/json' }));
      const created = await (await driveFetch(token,
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
        { method: 'POST', body: form })).json();
      legacy = { id: created.id, md5: await readMd5(token, created.id), json: body };
      return;
    }
    const tree = await listTree(token);
    const remote = tree.files.find((f) => f.id === legacy.id);
    if (remote && legacy.md5 && remote.md5Checksum && remote.md5Checksum !== legacy.md5) {
      let same = false;
      try { same = JSON.stringify(await downloadJson(token, legacy.id), null, 2) === legacy.json; } catch {}
      if (!same) throw new Error(t('driveConflict'));
      legacy.md5 = remote.md5Checksum;
    }
    await driveFetch(token, `https://www.googleapis.com/upload/drive/v3/files/${legacy.id}?uploadType=media`,
      { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
    legacy.md5 = await readMd5(token, legacy.id) || legacy.md5;
    legacy.json = body;
  }

  async function saveNow(token, doc) {
    if (legacyMode) return legacyUpload(token, doc);
    return saveParts(token, doc);
  }

  // Read every part listed by settings.json into partState/partBodies.
  async function loadParts(token, tree, settingsFile) {
    const settingsBody = await downloadJson(token, settingsFile.id);
    setPart(partKey.settings(), settingsFile, settingsBody);
    const downloads = [];
    for (const entry of settingsBody.programs || []) {
      const folder = tree.folders.find((f) => f.name === entry.id);
      if (!folder) continue;
      folderIds.set(entry.id, folder.id);
      for (const kind of PART_FILES) {
        const file = tree.files.find((f) => f.name === partFileName(kind) && f.parents?.includes(folder.id));
        if (file) downloads.push(downloadJson(token, file.id).then((body) => setPart(partKey[kind](entry.id), file, body)));
      }
    }
    await Promise.all(downloads);
    return assembleDoc(partBodies);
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
        await ensureRoot(token);
        await saveNow(token, docToSave);
        writeDriveMirror(docToSave);
        onStatus?.({ state: 'saved', detail: t('statusSavedToDrive') });
      } catch (err) {
        pendingDoc = docToSave;
        onStatus?.({ state: 'error', detail: String(err.message || err) });
      } finally { saveInFlight = false; }
    }, DEBOUNCE_MS);
  }

  async function refreshPart(token, tree, key, file) {
    const st = partState.get(key);
    if (!file) { partState.delete(key); partBodies.delete(key); return; }
    if (st && st.fileId === file.id && st.md5 && file.md5Checksum === st.md5) return;
    const body = await downloadJson(token, file.id);
    setPart(key, file, body);
  }

  function startPolling() {
    clearInterval(pollTimer);
    pollTimer = setInterval(async () => {
      // Skip only while a save is actually in flight. A doc left pending
      // by a FAILED save must not block polling: the poll is what
      // refreshes the md5 baselines and adopts the remote version, so
      // blocking it deadlocked every later save into the same conflict.
      if (destroyed || saveInFlight) return;
      if (readOnly) {
        // Recovery probe: a full live load. On success loadFrom has
        // cleared readOnly and re-mirrored; hand the live doc to the
        // app, which drops the offline banner. Failures stay silent.
        try {
          const token = await getDriveToken(clientId, false);
          const doc = await loadFrom(token);
          onRemoteChange?.(doc || normaliseDoc({ programs: [] }));
        } catch {}
        return;
      }
      if (!rootId) return;
      try {
        const token = await getDriveToken(clientId, false);
        if (legacyMode) {
          if (!legacy) return;
          const tree = await listTree(token);
          const remote = tree.files.find((f) => f.id === legacy.id);
          if (remote && legacy.md5 && remote.md5Checksum && remote.md5Checksum !== legacy.md5) {
            legacy.md5 = remote.md5Checksum;
            const doc = await downloadJson(token, legacy.id);
            legacy.json = JSON.stringify(doc, null, 2);
            pendingDoc = null;
            writeDriveMirror(doc);
            onRemoteChange?.(doc);
          }
          return;
        }
        if (!partState.size) return;
        const tree = await listTree(token);
        const remoteById = new Map(tree.files.map((f) => [f.id, f]));
        let changed = false;
        for (const st of partState.values()) {
          const remote = remoteById.get(st.fileId);
          if (!remote || (st.md5 && remote.md5Checksum !== st.md5)) { changed = true; break; }
        }
        if (!changed) return;
        // Settings first: it names the programs whose parts follow.
        const settingsFile = tree.files.find((f) => f.name === SETTINGS_FILE && f.parents?.includes(rootId));
        await refreshPart(token, tree, partKey.settings(), settingsFile);
        const ids = (partBodies.get(partKey.settings())?.programs || []).map((e) => e.id);
        for (const id of [...folderIds.keys()]) {
          if (!ids.includes(id)) {
            folderIds.delete(id);
            for (const kind of PART_FILES) { partState.delete(partKey[kind](id)); partBodies.delete(partKey[kind](id)); }
          }
        }
        for (const id of ids) {
          const folder = tree.folders.find((f) => f.name === id);
          if (folder) folderIds.set(id, folder.id);
          for (const kind of PART_FILES) {
            const file = folder ? tree.files.find((f) => f.name === partFileName(kind) && f.parents?.includes(folder.id)) : null;
            await refreshPart(token, tree, partKey[kind](id), file);
          }
        }
        // The app adopts the remote doc as its new base; a stale
        // pending save of the pre-adoption doc must not overwrite it.
        pendingDoc = null;
        const adopted = assembleDoc(partBodies);
        writeDriveMirror(adopted);
        onRemoteChange?.(adopted);
      } catch { /* poll failures are silent; next poll retries */ }
    }, POLL_MS);
  }

  // The live load: account hint, root folder, then the split
  // parts (or the legacy file, migrated on the way). Mirrors
  // the confirmed document on success.
  async function loadFrom(token) {
    // Cache the account address for login_hint on future re-auth
    // (DeLaClaw does the same) — non-fatal: the hint just stays
    // unavailable if this fails.
    try {
      const about = await (await driveFetch(token, 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)')).json();
      if (about.user?.emailAddress) storeDriveEmail(about.user.emailAddress);
    } catch { /* hint only */ }
    await ensureRoot(token);
    const tree = await listTree(token);
    const settingsFile = tree.files.find((f) => f.name === SETTINGS_FILE);
    if (settingsFile) {
      const doc = await loadParts(token, tree, settingsFile);
      readOnly = false;
      writeDriveMirror(doc);
      startPolling();
      return doc;
    }
    const legacyFile = tree.files.find((f) => f.name === DATA_FILE_NAME);
    if (legacyFile) {
      // Normalise BEFORE migrating: the v1 file is whatever the old
      // app wrote (or, in the worst case, a hand-placed Flask export)
      // and splitDoc must see the canonical document shape.
      const doc = normaliseDoc(await downloadJson(token, legacyFile.id));
      legacy = { id: legacyFile.id, md5: legacyFile.md5Checksum || null, json: JSON.stringify(doc, null, 2) };
      try {
        // Migrate: write every part (settings last, the commit
        // point), then rename the v1 file as the backup. Any failure
        // leaves the legacy file in charge for this session.
        const parts = splitDoc(doc);
        const ordered = [...parts.filter((p) => p.key !== partKey.settings()),
          ...parts.filter((p) => p.key === partKey.settings())];
        for (const part of ordered) await uploadPart(token, part);
        await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${legacy.id}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: LEGACY_BACKUP_NAME }),
        });
        legacy = null;
      } catch { legacyMode = true; }
      readOnly = false;
      writeDriveMirror(doc);
      startPolling();
      return doc;
    }
    // Live Drive, but no Practiae data: any mirror is stale (the
    // data was deleted elsewhere) — drop it.
    readOnly = false;
    clearDriveMirror();
    return null;
  }

  return {
    kind: 'drive',
    label: 'Google Drive',
    // Web URL of the Practiae root folder, once a load/save has
    // resolved it — the footer's Drive logo links here.
    folderUrl() { return rootId ? `https://drive.google.com/drive/folders/${rootId}` : null; },
    async load() {
      // Non-interactive token first (existing token or silent
      // renewal). With a token, a network failure falls back to the
      // mirror; without one, the mirror still wins over navigating
      // away to a sign-in that may not even be reachable — the
      // redirect sign-in only happens when there is no mirror.
      let token = null;
      try { token = await getDriveToken(clientId, false); } catch (e) {
        if (e?.authFailure) throw e;
      }
      if (token) {
        try { return await loadFrom(token); } catch (e) {
          const mirror = readDriveMirror();
          if (mirror) { readOnly = true; readOnlyReason = 'offline'; startPolling(); return mirror.doc; }
          throw e;
        }
      }
      const mirror = readDriveMirror();
      if (mirror) { readOnly = true; readOnlyReason = 'auth'; startPolling(); return mirror.doc; }
      return loadFrom(await getDriveToken(clientId, true));
    },
    get readOnly() { return readOnly; },
    get readOnlyReason() { return readOnly ? readOnlyReason : null; },
    // Force the interactive sign-in (the full-page redirect) and
    // load live, bypassing the mirror. This is the only way out of
    // the 'auth' read-only state: load() prefers the mirror over
    // navigating away, so a plain retry would land straight back
    // on it. In the usual case the redirect navigates the page away
    // and this promise never settles — the returning page boots
    // live on the fragment token.
    async reconnect() {
      const token = await getDriveToken(clientId, true);
      const doc = await loadFrom(token);
      readOnlyReason = null;
      return doc;
    },

    async save(doc) {
      if (readOnly) { onStatus?.({ state: 'error', detail: readOnlyText() }); return; }
      scheduleSave(doc);
    },
    async flush(doc, interactive = true) {
      if (readOnly) throw new Error(readOnlyText());
      clearTimeout(saveTimer);
      pendingDoc = null;
      const token = await getDriveToken(clientId, interactive);
      await ensureRoot(token);
      await saveNow(token, doc);
      writeDriveMirror(doc);
    },
    async status() { return { ok: !!cachedToken, detail: partState.size || legacy ? t('driveFileStatus', { folder: driveFolderName() }) : t('driveNoFile') }; },
    // Delete my data (Settings): delete the whole Practiae subtree —
    // every part file, the legacy file and its backup, the program
    // folders and the root folder itself.
    async deleteData() {
      const token = await getDriveToken(clientId, true);
      await ensureRoot(token);
      const tree = await listTree(token);
      for (const f of tree.files) {
        await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${f.id}`, { method: 'DELETE' });
      }
      for (const f of tree.folders) {
        await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${f.id}`, { method: 'DELETE' });
      }
      await driveFetch(token, `https://www.googleapis.com/drive/v3/files/${rootId}`, { method: 'DELETE' });
      rootId = null; legacy = null; legacyMode = false;
      partState.clear(); partBodies.clear(); folderIds.clear();
      clearDriveMirror();
    },
    destroy() { destroyed = true; clearTimeout(saveTimer); clearInterval(pollTimer); },
  };
}
