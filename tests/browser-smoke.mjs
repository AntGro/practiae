// Headless browser smoke test for the demo version.
// Run: node tests/browser-smoke.mjs
// Requires: playwright installed (npm i -D playwright; npx playwright install chromium)
// and the app served locally: node serve.mjs
// Checks, in a real Chromium on this machine: no sign-in, 98 pieces,
// slider edit persists across reload (localStorage demo key),
// Generate builds the routine table + tag chart, Add piece works.
// Exits non-zero on any failure; prints console/page errors.
import { chromium } from 'playwright';

const BASE = process.env.PRACTIAE_URL || 'http://localhost:8000/demo.html';
const failures = [];
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'ok' : 'FAIL'} - ${name}${extra ? ` (${extra})` : ''}`);
  if (!ok) failures.push(name);
};

// Program settings live in a dialog behind the summary row.
const openSettings = async (page) => {
  await page.click('[data-action="open-program-settings"]');
  await page.waitForSelector('#program-settings-dialog[open]');
};
const closeSettings = async (page) =>
  page.locator('#program-settings-dialog [data-action="close-dialog"]').click();
const setCycleDays = async (page, n) => {
  await openSettings(page);
  await page.locator('#num-days').fill(String(n));
  await page.locator('#num-days').blur();
  await closeSettings(page);
};

const browser = await chromium.launch();
try {
  // ---- Welcome page (site root) ----
  const ROOT = BASE.replace(/demo\.html$/, '');
  const welcome = await browser.newPage();
  await welcome.goto(ROOT, { waitUntil: 'networkidle' });
  check('welcome: original logo reused', (await welcome.locator('img.welcome-logo-img[src="logo.svg"]').count()) === 1);
  // PWA: manifest linked and valid, service worker registered and in
  // control, icons resolve. (The first registration reloads the page
  // once via controllerchange — the wait below spans that reload.)
  check('pwa: manifest linked', (await welcome.locator('link[rel="manifest"]').count()) === 1);
  const manifestRes = await welcome.request.get(ROOT + 'manifest.webmanifest');
  const manifestJson = manifestRes.ok() ? await manifestRes.json() : {};
  check('pwa: manifest names the app with 3 icons',
    manifestJson.name === 'Practiae' && (manifestJson.icons || []).length === 3);
  await welcome.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 15000 }).catch(() => {});
  check('pwa: service worker registered and controlling',
    await welcome.evaluate(() => !!navigator.serviceWorker?.controller));
  check('pwa: app icons resolve',
    (await welcome.request.get(ROOT + 'icons/icon-512.png')).ok() &&
    (await welcome.request.get(ROOT + 'icons/icon-maskable-512.png')).ok() &&
    (await welcome.request.get(ROOT + 'icons/apple-touch-icon.png')).ok());
  check('welcome: Drive choice uses the Google Drive brand logo',
    (await welcome.locator('.choice-card[href="app.html?drive=1"] img[src="icons/brand/googledrive.svg"]').count()) === 1);
  check('welcome: demo choice links to demo.html',
    (await welcome.locator('.choice-card[href="demo.html"]').count()) === 1);
  check('welcome: Drive choice links to app.html?drive=1',
    (await welcome.locator('.choice-card[href="app.html?drive=1"]').count()) === 1);
  check('welcome: local choice links to app.html?mode=local',
    (await welcome.locator('.choice-card[href="app.html?mode=local"]').count()) === 1);
  check('welcome: three mode choices (demo, Drive, local)',
    (await welcome.locator('.choice-card').count()) === 3);
  await welcome.waitForSelector('.example-day', { timeout: 10000 });
  check('welcome: three switchable example programs',
    (await welcome.locator('[data-example]').count()) === 3);
  check('welcome: the example is a seven-day week with a tag chart',
    (await welcome.locator('.example-day').count()) === 7 &&
    (await welcome.locator('#welcome-chart .tag-dist-col').count()) === 7 &&
    (await welcome.locator('#welcome-chart .legend-item').count()) === 4);
  // The preview must show the builder's flexibility, not the demo seed:
  // days differ, fixed days stay fixed, and both group kinds hold. The
  // generator is random, so these assert the constraints, never a layout.
  const exampleDays = () => welcome.evaluate(() =>
    [...document.querySelectorAll('.example-day')].map((d) =>
      [...d.querySelectorAll('li > span:first-of-type')].map((x) => x.textContent.trim())));
  let week = await exampleDays();
  check('welcome: no two days hold the same things',
    new Set(week.map((d) => d.join('|'))).size === 7);
  check('welcome music: lesson fixed to Thursday, run-through to Sunday',
    week[3].includes('Lesson') && week[6].includes('Full run-through') &&
    week.filter((d) => d.includes('Lesson')).length === 1);
  check('welcome music: nocturne and sonata never share a day, sight-reading brings ear training',
    week.every((d) => !(d.includes('Chopin nocturne') && d.some((x) => x.startsWith('Sonata')))) &&
    week.every((d) => d.includes('Sight-reading') === d.includes('Ear training')));
  await welcome.click('[data-example="training"]');
  week = await exampleDays();
  check('welcome gym: whole sessions, never stacked, bike on Sunday',
    week[6].includes('Zone 2 bike') &&
    week.every((d) => d.includes('Bench press') === d.includes('Barbell row')) &&
    week.every((d) => d.includes('Squat') === d.includes('Calves')) &&
    week.every((d) => !(d.includes('Bench press') && d.includes('Squat'))) &&
    week.filter((d) => d.includes('Bench press')).length === 2 &&
    week.filter((d) => d.includes('Squat')).length === 2 &&
    week.filter((d) => d.includes('Walk & mobility')).length === 2);
  await welcome.click('[data-example="cooking"]');
  await welcome.click('[data-example-again]');
  week = await exampleDays();
  check('welcome cooking, regenerated: a fortnight of dinners, one a day',
    week.length === 14 &&
    (await welcome.locator('#welcome-chart .tag-dist-col').count()) === 14 &&
    week[4].includes('Homemade pizza') && week[11].includes('Homemade pizza') &&
    week[5].includes('Lasagne') && week[6].includes('Roast chicken') &&
    week[13].includes('Beef bourguignon') &&
    week.every((d, i) => [0, 1, 2, 3, 7, 8, 9, 10].includes(i) ? d.length === 1 : true) &&
    new Set(week.flat().filter((x) => x !== 'Homemade pizza' &&
      !['Weekly shop', 'Sourdough', 'Prep weekday lunches'].includes(x))).size === 12);
  check('welcome: no Cahier chapters in the illustration',
    !(await welcome.locator('#welcome-chart').textContent())?.includes('Chap.'));
  check('welcome: tall chart segments show their value inside',
    (await welcome.locator('#welcome-chart .tag-dist-segment-value').count()) > 0);
  check('welcome: no emoji in the page', !/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(await welcome.content()));
  await welcome.click('.choice-card[href="demo.html"]');
  await welcome.waitForSelector('#pieces-body tr', { timeout: 10000 });
  check('welcome: demo choice opens the demo app',
    (await welcome.locator('#pieces-body tr').count()) === 98);

  // The welcome page's Local card opens the real app in local mode.
  const localPage = await browser.newPage();
  await localPage.goto(`${ROOT}app.html?mode=local`, { waitUntil: 'networkidle' });
  await localPage.waitForSelector('#pieces-body tr', { timeout: 10000 });
  check('welcome: local choice opens the app in local mode',
    (await localPage.textContent('#mode-badge'))?.includes('Local'));
  check('app: no mode-switch buttons in the dashboard header',
    (await localPage.locator('#mode-local, #mode-drive').count()) === 0);
  check('app: no Drive error banner in plain local mode',
    (await localPage.locator('#drive-error').isHidden()));
  await localPage.close();

  // Drive sign-in failure shows a persistent banner instead of a silent
  // fallback to local mode. Sign-in is a direct OAuth redirect, so the
  // test intercepts the authorization URL and plays Google returning an
  // error (#error=access_denied) — the app must land back, show the
  // banner with the reason, and stay usable on local data.
  const driveFail = await browser.newPage();
  await driveFail.route('https://accounts.google.com/o/oauth2/**', (route) =>
    route.fulfill({ status: 302, headers: { location: `${ROOT}app.html#error=access_denied` } }));
  await driveFail.goto(`${ROOT}app.html?drive=1`, { waitUntil: 'networkidle' });
  await driveFail.waitForSelector('#pieces-body tr', { timeout: 15000 });
  check('drive: failed sign-in shows the error banner, not a silent fallback',
    (await driveFail.locator('#drive-error').isVisible()) &&
    (await driveFail.locator('#drive-error strong').textContent()) === 'Google Drive unavailable' &&
    ((await driveFail.locator('#drive-error-detail').textContent()) || '').length > 0);
  check('drive: app still usable in local mode after the failure',
    (await driveFail.textContent('#mode-badge'))?.includes('Local') &&
    (await driveFail.locator('#pieces-body tr').count()) === 98 &&
    (await driveFail.locator('#drive-error [data-action="retry-drive"]').count()) === 1);
  // Retry starts the redirect again; the simulated Google error brings
  // the app back with the banner up (via a full reload this time).
  await driveFail.locator('#drive-error [data-action="retry-drive"]').click();
  await driveFail.waitForSelector('#drive-error', { state: 'visible', timeout: 15000 });
  await driveFail.waitForSelector('#pieces-body tr', { timeout: 15000 });
  check('drive: retry re-shows the banner when sign-in fails again',
    (await driveFail.locator('#drive-error').isVisible()) &&
    !((await driveFail.locator('#drive-error-detail').textContent()) || '').startsWith('Save failed'));
  await driveFail.locator('[data-action="dismiss-drive-error"]').click();
  check('drive: dismiss hides the banner',
    (await driveFail.locator('#drive-error').isHidden()));
  await driveFail.close();
  // Fake Drive, end to end, against an in-memory Drive store whose
  // upload responses — like the real API's — omit md5Checksum (the
  // adapter must re-read it; trusting the response once made every
  // second save "conflict" with the app's own first save).
  // Scenario A: a v1 practiae.json migrates to the v2 split on load,
  // and afterwards each kind of change uploads exactly its own part.
  function makeFakeDrive(seed) {
    let seq = 0;
    const files = new Map();
    const uploads = [];
    let failNext401 = false;
    const add = ({ name, mimeType = 'application/json', parents = [], body = null }) => {
      const id = `fake-${++seq}`;
      const f = { id, name, mimeType, parents, body, v: 0, md5: null };
      f.md5 = `md5-${id}-0`;
      files.set(id, f);
      return f;
    };
    seed?.(add);
    const bump = (f) => { f.v += 1; f.md5 = `md5-${f.id}-${f.v}`; };
    const meta = (f) => ({ id: f.id, name: f.name, mimeType: f.mimeType, parents: f.parents, md5Checksum: f.md5 });
    const multipartBodies = (raw) => (`\n${raw}`).split(/\r?\n--/).slice(1).map((c) => {
      const i = c.indexOf('\r\n\r\n');
      const body = (i >= 0 ? c.slice(i + 4) : c).replace(/\r\n--[\s\S]*$/, '').trim();
      try { return JSON.parse(body); } catch { return null; }
    }).filter(Boolean);
    const install = async (page) => {
      await page.route('https://accounts.google.com/o/oauth2/**', (route) => {
        const url = new URL(route.request().url());
        const loc = `${url.searchParams.get('redirect_uri')}#access_token=fake-token&token_type=Bearer&expires_in=3600&state=${url.searchParams.get('state')}`;
        return route.fulfill({ status: 302, headers: { location: loc } });
      });
      await page.route('https://www.googleapis.com/**', (route) => {
        const req = route.request();
        const url = new URL(req.url());
        const json = (obj, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(obj) });
        if (failNext401) { failNext401 = false; return json({ error: { message: 'Invalid Credentials' } }, 401); }
        const idMatch = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/);
        const upMatch = url.pathname.match(/^\/upload\/drive\/v3\/files(?:\/([^/]+))?$/);
        if (url.pathname === '/drive/v3/about') return json({ user: { emailAddress: 'fake@example.com' } });
        if (url.pathname === '/drive/v3/files' && req.method() === 'GET') {
          const q = url.searchParams.get('q') || '';
          const nameQ = q.match(/name='([^']+)'/);
          if (q.includes('application/vnd.google-apps.folder') && nameQ) {
            return json({ files: [...files.values()].filter((f) => f.mimeType === 'application/vnd.google-apps.folder' && f.name === nameQ[1]).map(meta) });
          }
          return json({ files: [...files.values()].map(meta) });
        }
        if (url.pathname === '/drive/v3/files' && req.method() === 'POST') {
          const b = JSON.parse(req.postData() || '{}');
          const f = add({ name: b.name, mimeType: b.mimeType, parents: b.parents || [] });
          return json({ id: f.id, name: f.name });
        }
        if (idMatch && req.method() === 'GET' && url.searchParams.has('alt')) return json(files.get(idMatch[1])?.body ?? {});
        if (idMatch && req.method() === 'GET') return json({ md5Checksum: files.get(idMatch[1])?.md5 });
        if (idMatch && req.method() === 'PATCH') {
          const b = JSON.parse(req.postData() || '{}');
          const f = files.get(idMatch[1]);
          if (f && b.name) f.name = b.name;
          if (f && b.trashed) files.delete(f.id);
          return json({});
        }
        if (idMatch && req.method() === 'DELETE') { files.delete(idMatch[1]); return json({}); }
        if (upMatch && req.method() === 'POST') {
          const parts = multipartBodies(req.postData() || '');
          const metadata = parts.find((p) => p && p.name && !p.kind);
          const content = parts.find((p) => p && p.kind);
          const f = add({ name: metadata?.name, parents: metadata?.parents || [], body: content });
          uploads.push(f.name);
          return json({ id: f.id, name: f.name, mimeType: 'application/json' }); // no md5Checksum, like the real API
        }
        if (upMatch && req.method() === 'PATCH') {
          const f = files.get(upMatch[1]);
          if (f) { f.body = JSON.parse(req.postData() || '{}'); bump(f); uploads.push(f.name); }
          return json({ id: f?.id, name: f?.name, mimeType: 'application/json' }); // no md5Checksum, like the real API
        }
        return json({});
      });
    };
    return { files, uploads, install, failNextRequest: () => { failNext401 = true; },
      byName: (name) => [...files.values()].filter((f) => f.name === name),
      waitFor: async (page, fn, what) => { for (let i = 0; i < 60 && !fn(); i++) await page.waitForTimeout(250); if (!fn()) throw new Error(`fake Drive: timed out waiting for ${what}`); } };
  }

  const legacyDoc = { schema_version: 1, current_program_id: 'prog-1', programs: [
    { id: 'prog-1', name: 'Legacy', num_days: 8, pieces: [
      { id: 'pa', rank: 0, title: 'Alpha', composer: '', perc: 100, tags: [], custom_days: null, notes: '', duration_min: 0, gap: 0 },
      { id: 'pb', rank: 1, title: 'Beta', composer: '', perc: 100, tags: [], custom_days: null, notes: '', duration_min: 0, gap: 0 }] }] };
  const fakeA = makeFakeDrive((add) => {
    const root = add({ name: 'PractiaeDev', mimeType: 'application/vnd.google-apps.folder' });
    add({ name: 'practiae.json', parents: [root.id], body: legacyDoc });
  });
  const driveOk = await browser.newPage();
  await fakeA.install(driveOk);
  await driveOk.goto(`${ROOT}app.html?drive=1`, { waitUntil: 'networkidle' });
  await driveOk.waitForSelector('#pieces-body tr', { timeout: 15000 });
  await fakeA.waitFor(driveOk, () => fakeA.byName('settings.json').length === 1, 'migration to write settings.json');
  check('drive: v1 file migrates to the v2 split on load',
    (await driveOk.locator('#pieces-body tr').count()) === 2 &&
    fakeA.byName('settings.json').length === 1 &&
    fakeA.byName('practiae.json').length === 0 &&
    fakeA.byName('practiae.backup-v1.json').length === 1 &&
    fakeA.byName('program.json').length === 1 && fakeA.byName('pieces.json').length === 1 &&
    fakeA.byName('routine.json').length === 1 && fakeA.byName('day_to_day.json').length === 1 &&
    fakeA.byName('settings.json')[0].body.schema_version === '2.1.0' &&
    !((await driveOk.textContent('#mode-badge')) || '').includes('Local'));
  check('drive: account address cached for login_hint (DeLaClaw pattern)',
    (await driveOk.evaluate(() => localStorage.getItem('practiae_drive_email'))) === 'fake@example.com');
  await driveOk.click('[data-action="open-settings"]');
  check('drive: settings shows the connected account',
    (await driveOk.locator('#drive-account-row strong').textContent()) === 'fake@example.com');
  await driveOk.click('#settings-dialog [data-action="close-dialog"]');
  const waitUploadCount = async (fake, page, n) => { for (let i = 0; i < 60 && fake.uploads.length < n; i++) await page.waitForTimeout(250); };
  fakeA.uploads.length = 0;
  await driveOk.locator('[data-action="add-piece"]').click();
  check('drive: while saving, the badge shows a spinning loader',
    (await driveOk.locator('#save-status').getAttribute('data-state')) === 'saving' &&
    (await driveOk.locator('#save-status svg').count()) === 1);
  await waitUploadCount(fakeA, driveOk, 1);
  await driveOk.waitForTimeout(400);
  check('drive: editing a piece uploads pieces.json only',
    JSON.stringify(fakeA.uploads) === JSON.stringify(['pieces.json']), `uploads=${fakeA.uploads}`);
  fakeA.uploads.length = 0;
  await driveOk.locator('[data-action="generate"]').first().click();
  await waitUploadCount(fakeA, driveOk, 1);
  await driveOk.waitForTimeout(400);
  check('drive: generating uploads the routine part, not the pieces',
    fakeA.uploads.includes('routine.json') && !fakeA.uploads.includes('pieces.json'), `uploads=${fakeA.uploads}`);
  fakeA.uploads.length = 0;
  await driveOk.locator('[data-action="routine-view"][data-view="day"]').click();
  await driveOk.locator('.day-list li[data-action="routine-day-item"]').first().click();
  await waitUploadCount(fakeA, driveOk, 1);
  await driveOk.waitForTimeout(400);
  check('drive: ticking uploads day_to_day.json only, no false conflict',
    JSON.stringify(fakeA.uploads) === JSON.stringify(['day_to_day.json']) &&
    !((await driveOk.locator('#save-status').textContent()) || '').includes('Conflict'),
    `uploads=${fakeA.uploads} status=${await driveOk.locator('#save-status').textContent()}`);
  check('drive: when saved, the badge shows a check, the time and the completion flash',
    (await driveOk.locator('#save-status').getAttribute('data-state')) === 'saved' &&
    /Saved to Google Drive · \d{1,2}:\d{2}/.test((await driveOk.locator('#save-status').textContent()) || '') &&
    (await driveOk.locator('#save-status.save-flash svg').count()) === 1);
  // Exit policy: a change still inside the 2s debounce window is
  // flushed when the tab hides — it must land well before the
  // debounce would have fired, or it is not a flush.
  fakeA.uploads.length = 0;
  const tickedAt = Date.now();
  await driveOk.locator('.day-list li[data-action="routine-day-item"]').first().click(); // untick
  await driveOk.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await waitUploadCount(fakeA, driveOk, 1);
  check('drive: hiding the tab flushes the pending save inside the debounce window',
    JSON.stringify(fakeA.uploads) === JSON.stringify(['day_to_day.json']) && Date.now() - tickedAt < 1900,
    `uploads=${fakeA.uploads} after=${Date.now() - tickedAt}ms`);
  await driveOk.close();

  // Scenario B: an empty Drive gets the full split on the boot seed
  // save, and a reload reads the parts back without saving anything.
  const fakeB = makeFakeDrive(null);
  const driveFresh = await browser.newPage();
  await fakeB.install(driveFresh);
  await driveFresh.goto(`${ROOT}app.html?drive=1`, { waitUntil: 'networkidle' });
  await driveFresh.waitForSelector('#pieces-body tr', { timeout: 15000 });
  await fakeB.waitFor(driveFresh, () => fakeB.byName('settings.json').length === 1, 'seed save to write settings.json');
  check('drive: fresh Drive receives the full split',
    (await driveFresh.locator('#pieces-body tr').count()) === 98 &&
    fakeB.byName('program.json').length === 1 && fakeB.byName('pieces.json').length === 1 &&
    fakeB.byName('routine.json').length === 1 && fakeB.byName('day_to_day.json').length === 1);
  fakeB.uploads.length = 0;
  await driveFresh.reload({ waitUntil: 'networkidle' });
  await driveFresh.waitForSelector('#pieces-body tr', { timeout: 15000 });
  await driveFresh.waitForTimeout(800);
  check('drive: reload reads the parts back, saving nothing',
    (await driveFresh.locator('#pieces-body tr').count()) === 98 && fakeB.uploads.length === 0,
    `uploads=${fakeB.uploads}`);
  await driveFresh.close();

  // Scenario C: the installed-PWA entry path. The PWA opens app.html
  // directly (no hero), so a local-mode user must be able to connect
  // Drive from inside the app: the sidebar button signs in and uploads
  // the local document, then hides.
  const fakeC = makeFakeDrive(null);
  const connectPage = await browser.newPage();
  await connectPage.goto(`${ROOT}app.html?mode=local`, { waitUntil: 'networkidle' });
  await connectPage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  check('connect: local mode offers the Drive connect button',
    await connectPage.locator('#connect-drive-btn').isVisible());
  await fakeC.install(connectPage);
  await connectPage.click('#connect-drive-btn');
  await fakeC.waitFor(connectPage, () => fakeC.byName('settings.json').length === 1, 'connect to upload the local doc');
  check('connect: clicking Connect signs in and uploads the local doc to Drive',
    ((await connectPage.textContent('#mode-badge')) || '').includes('Google Drive') &&
    fakeC.byName('pieces.json').length === 1 && fakeC.byName('day_to_day.json').length === 1);
  check('connect: connect button hides once in Drive mode',
    !(await connectPage.locator('#connect-drive-btn').isVisible()));
  await connectPage.close();

  // Programs panel: anchored + collapsible. The toggle hides the
  // panel body, the state persists across a reload (per-device
  // preference), and toggling again restores it. Collapsed must not
  // strand the user: the desktop rail still switches programs, and
  // the 'Go to routine' button jumps past the pieces list.
  const panelPage = await browser.newPage();
  await panelPage.goto(`${ROOT}app.html?mode=local`, { waitUntil: 'networkidle' });
  await panelPage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  await panelPage.click('[data-action="add-program"]');
  await panelPage.waitForFunction(() => document.querySelectorAll('#program-list .program-item').length === 2);
  const firstProgramId = await panelPage.locator('#program-list .program-item').first().getAttribute('data-id');
  await panelPage.click('#programs-toggle');
  check('panel: toggle collapses the panel body',
    (await panelPage.evaluate(() => document.body.classList.contains('programs-collapsed'))) &&
    !(await panelPage.locator('#program-list').isVisible()) &&
    (await panelPage.locator('#program-rail').isVisible()));
  await panelPage.locator(`#program-rail .program-rail-item[data-id="${firstProgramId}"]`).click();
  check('panel: the collapsed rail still switches programs',
    (await panelPage.locator('#program-title').textContent()) === 'Toutes les pièces' &&
    (await panelPage.locator('#program-rail .program-rail-item.active').getAttribute('data-id')) === firstProgramId);
  await panelPage.reload({ waitUntil: 'networkidle' });
  await panelPage.waitForSelector('#pieces-body tr', { timeout: 15000, state: 'attached' });
  check('panel: collapsed state persists across reload',
    await panelPage.evaluate(() => document.body.classList.contains('programs-collapsed')));
  await panelPage.click('#programs-toggle');
  check('panel: toggle expands it back',
    !(await panelPage.evaluate(() => document.body.classList.contains('programs-collapsed'))) &&
    (await panelPage.locator('#program-list').isVisible()));
  await panelPage.evaluate(() => window.scrollTo(0, 0));
  await panelPage.click('[data-action="goto-routine"]');
  // The page is ~8000px tall; the smooth scroll needs a moment to land.
  await panelPage.waitForFunction(() => {
    const r = document.querySelector('#routine-view').getBoundingClientRect();
    return window.scrollY > 200 && r.top >= -10 && r.top < window.innerHeight;
  }, { timeout: 6000 }).catch(() => {});
  check('panel: Go to routine scrolls past the pieces to the routine',
    await panelPage.evaluate(() => {
      const r = document.querySelector('#routine-view').getBoundingClientRect();
      return window.scrollY > 200 && r.top >= -10 && r.top < window.innerHeight;
    }));
  await panelPage.close();

  // Mobile, collapsed: the program chip row stays, so switching is
  // still one tap; the rest of the panel body hides.
  const panelMobile = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await panelMobile.goto(`${ROOT}app.html?mode=local`, { waitUntil: 'networkidle' });
  await panelMobile.waitForSelector('#pieces-body tr', { timeout: 15000, state: 'attached' });
  await panelMobile.click('#programs-toggle');
  check('panel: on mobile the collapsed panel keeps the program chips',
    (await panelMobile.evaluate(() => document.body.classList.contains('programs-collapsed'))) &&
    (await panelMobile.locator('#program-list').isVisible()) &&
    !(await panelMobile.locator('.programs-add').isVisible()));
  await panelMobile.close();

  // Tag manager (filter panel) + footer. Rename applies to every
  // piece; a picked colour recolours the tag everywhere, including
  // the already-generated routine's cell chips, and persists.
  const tagPage = await browser.newPage();
  await tagPage.goto(`${ROOT}app.html?mode=local`, { waitUntil: 'networkidle' });
  await tagPage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  check('footer: stats and backend render',
    (await tagPage.locator('#footer-programs').textContent()).includes('program') &&
    (await tagPage.locator('#footer-pieces').textContent()).includes('pieces') &&
    (await tagPage.locator('#footer-backend').textContent()) === 'This browser' &&
    /^v\d+\.\d+\.\d+$/.test((await tagPage.locator('#footer-version').textContent()).trim()) &&
    (await tagPage.locator('#footer-schema').textContent()).includes('2.1.0') &&
    (await tagPage.locator('.brand-logo').getAttribute('href')) === './');
  check('tags: filter panel collapsed by default', await tagPage.locator('#filter-tags').isHidden());
  await tagPage.click('[data-action="toggle-filter-tags"]');
  check('tags: toggle expands the filter panel', await tagPage.locator('#filter-tags').isVisible());
  await tagPage.click('[data-action="edit-tag"][data-tag="Gammes"]');
  await tagPage.fill('.tag-rename-input', 'Gammes X');
  await tagPage.press('.tag-rename-input', 'Enter');
  check('tags: rename applies in the filter panel and on pieces',
    (await tagPage.locator('[data-filter-tag="Gammes X"]').count()) === 1 &&
    (await tagPage.locator('#pieces-body .tag', { hasText: 'Gammes X' }).count()) > 0);
  await tagPage.evaluate(() => {
    const el = document.querySelector('[data-tag-color="Répertoire"]');
    el.value = '#ff0000';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  check('tags: a picked colour recolours the tag chips',
    (await tagPage.locator('#pieces-body .tag[style*="ff0000"]').count()) > 0);
  await tagPage.click('[data-action="generate"]');
  await tagPage.waitForSelector('.routine-table', { timeout: 15000 });
  check('tags: the colour reaches the generated routine cell chips',
    (await tagPage.locator('.cell-tag[style*="ff0000"]', { hasText: '[Rép]' }).count()) > 0);
  // Short names: tick a Gammes X piece done, then give the tag a short
  // name — the pinned routine (labels and the done key) rewrites in
  // place, no regeneration.
  const gamTarget = await tagPage.evaluate(() => {
    const part = (kind) => JSON.parse(localStorage.getItem(
      Object.keys(localStorage).find((k) => k.includes(`:${kind}:`))));
    const titles = part('pieces').pieces.filter((x) => (x.tags || []).includes('Gammes X')).map((x) => x.title);
    const data = part('routine').routine.data;
    for (let d = 0; d < data[0].length; d++) for (const row of data) {
      if (row[d] && titles.some((t) => row[d].includes(t))) return { day: d, label: row[d] };
    }
    return null;
  });
  await tagPage.evaluate(({ day, label }) => {
    document.querySelector(`[data-action="routine-day"][data-day="${day}"]`).click();
    document.querySelector(`li[data-piece="${CSS.escape(label)}"]`).click();
  }, gamTarget);
  await tagPage.click('[data-action="edit-tag"][data-tag="Gammes X"]');
  check('tags: short name starts blank for a tag with no default',
    (await tagPage.locator('.tag-short-input').inputValue()) === '');
  await tagPage.fill('.tag-short-input', 'Gam');
  await tagPage.press('.tag-short-input', 'Enter');
  check('tags: short name chips the pinned routine at once, done mark kept',
    (await tagPage.locator('.routine-table .cell-tag', { hasText: '[Gam]' }).count()) > 0 &&
    (await tagPage.locator('.day-list li.done .cell-tag', { hasText: '[Gam]' }).count()) > 0);
  await tagPage.click('[data-action="edit-tag"][data-tag="Répertoire"]');
  check('tags: the default short name is prefilled, editable',
    (await tagPage.locator('.tag-short-input').inputValue()) === 'Rép');
  // Moving between the row's fields must not cancel the edit.
  await tagPage.click('.tag-rename-input');
  await tagPage.click('.tag-short-input');
  check('tags: focus moving inside the edit row keeps it open',
    (await tagPage.locator('.tag-short-input').count()) === 1);
  await tagPage.fill('.tag-short-input', '');
  await tagPage.press('.tag-short-input', 'Enter');
  check('tags: an emptied short name hides a default chip',
    (await tagPage.locator('.cell-tag', { hasText: '[Rép]' }).count()) === 0);
  await tagPage.setViewportSize({ width: 390, height: 844 });
  await tagPage.click('[data-action="edit-tag"][data-tag="Gammes X"]');
  check('tags: the edit row fits a 390px phone',
    await tagPage.evaluate(() => document.documentElement.scrollWidth <= 390 &&
      document.querySelector('.filter-tag.editing').getBoundingClientRect().right <= 390));
  await tagPage.press('.tag-rename-input', 'Escape');
  await tagPage.setViewportSize({ width: 1280, height: 800 });
  await tagPage.reload({ waitUntil: 'networkidle' });
  await tagPage.waitForSelector('#pieces-body tr', { timeout: 15000, state: 'attached' });
  check('tags: colour override persists across reload',
    (await tagPage.locator('#pieces-body .tag[style*="ff0000"]').count()) > 0 &&
    (await tagPage.locator('[data-filter-tag="Gammes X"]').count()) === 1 &&
    (await tagPage.locator('.routine-table .cell-tag', { hasText: '[Gam]' }).count()) > 0);
  await tagPage.close();

  // Silent renewal (DeLaClaw's mechanism): with the account cached
  // on this device and GIS stubbed in, connecting to Drive renews
  // the token with prompt:'' — no OAuth redirect — and the load
  // completes against the fake Drive.
  const renewFake = makeFakeDrive();
  const renewPage = await browser.newPage();
  await renewFake.install(renewPage);
  await renewPage.addInitScript(() => {
    try { localStorage.setItem('practiae_drive_email', 'fake@example.com'); } catch {}
    window.__renewalCalls = [];
    window.google = { accounts: { oauth2: { initTokenClient: (cfg) => ({
      requestAccessToken: (opts) => {
        window.__renewalCalls.push({ hint: cfg.hint, prompt: opts?.prompt });
        cfg.callback({ access_token: 'renewed-token', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file' });
      },
    }) } } };
  });
  await renewPage.goto(`${ROOT}app.html?mode=local`, { waitUntil: 'networkidle' });
  await renewPage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  await renewPage.click('#connect-drive-btn');
  await renewPage.waitForFunction(
    () => (document.querySelector('#mode-badge')?.textContent || '').includes('Google Drive'),
    { timeout: 15000 }).catch(() => {});
  check('drive: silent renewal connects without a redirect when the account is cached',
    (await renewPage.evaluate(() => window.__renewalCalls.length)) === 1 &&
    (await renewPage.evaluate(() => window.__renewalCalls[0].prompt)) === '' &&
    (await renewPage.evaluate(() => window.__renewalCalls[0].hint)) === 'fake@example.com' &&
    ((await renewPage.locator('#mode-badge').textContent()) || '').includes('Google Drive') &&
    renewFake.byName('settings.json').length === 1);
  check('footer: Drive backend is the Drive logo linking to the Practiae folder',
    /^https:\/\/drive\.google\.com\/drive\/folders\/fake-\d+$/.test(
      (await renewPage.locator('#footer-backend a.footer-drive-link').getAttribute('href')) || '') &&
    (await renewPage.locator('#footer-backend a.footer-drive-link svg').count()) === 1);
  await renewPage.close();

  // Session expiry with a mirror on the device: silent renewal
  // fails (GIS errors), so the boot falls back to the mirror
  // read-only — and the banner must say the SESSION EXPIRED, not
  // "offline". Retry must force the interactive redirect sign-in
  // (reconnect) rather than loading the mirror again and looping.
  const expFake = makeFakeDrive();
  const expPage = await browser.newPage();
  await expFake.install(expPage);
  await expPage.addInitScript(() => {
    try {
      localStorage.setItem('practiae_drive_email', 'fake@example.com');
      localStorage.setItem('practiae:mode', 'drive');
    } catch {}
    window.google = { accounts: { oauth2: { initTokenClient: (cfg) => ({
      requestAccessToken: () => {
        if (localStorage.getItem('practiae-test-gis') === 'error') { cfg.callback({ error: 'access_denied' }); return; }
        cfg.callback({ access_token: 'gis-token', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file' });
      },
    }) } } };
  });
  await expPage.goto(`${ROOT}app.html`, { waitUntil: 'networkidle' });
  await expPage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  // A first edit + save is what writes the mirror (a live load that
  // finds no data yet clears it instead).
  await expPage.click('[data-action="add-piece"]');
  await expPage.waitForTimeout(3000);
  check('drive: expiring session starts live via silent renewal',
    ((await expPage.locator('#mode-badge').textContent()) || '').includes('Google Drive') &&
    (await expPage.evaluate(() => !!localStorage.getItem('practiae:drive-mirror'))));
  await expPage.evaluate(() => {
    localStorage.setItem('practiae-test-gis', 'error');
    sessionStorage.clear();
  });
  await expPage.reload({ waitUntil: 'networkidle' });
  await expPage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  await expPage.waitForFunction(() => !document.querySelector('#drive-error')?.hidden, { timeout: 10000 }).catch(() => {});
  check('drive: expired session falls back read-only, banner says session expired',
    (await expPage.locator('#drive-error-detail').textContent() || '').includes('session expired'));
  await expPage.click('#drive-error [data-action="retry-drive"]');
  await expPage.waitForFunction(
    () => (document.querySelector('#mode-badge')?.textContent || '').includes('Google Drive')
      && document.querySelector('#drive-error')?.hidden,
    { timeout: 20000 }).catch(() => {});
  check('drive: Retry reconnects through the redirect sign-in',
    ((await expPage.locator('#mode-badge').textContent()) || '').includes('Google Drive') &&
    (await expPage.locator('#drive-error').evaluate((el) => el.hidden)));
  await expPage.close();

  // Sign-out during an in-flight renewal: connect normally, then
  // a one-shot 401 from the fake Drive clears the token (the
  // adapter's 401 path); the next save needs a fresh renewal,
  // which the stub holds. Signing out while it is held must
  // invalidate it — releasing the callback afterwards must not
  // resurrect the cleared token.
  const raceFake = makeFakeDrive();
  const racePage = await browser.newPage();
  await raceFake.install(racePage);
  await racePage.addInitScript(() => {
    try { localStorage.setItem('practiae_drive_email', 'fake@example.com'); } catch {}
    window.__renewalCount = 0;
    window.__heldCallback = null;
    window.google = { accounts: { oauth2: { initTokenClient: (cfg) => ({
      requestAccessToken: () => {
        window.__renewalCount += 1;
        if (window.__renewalCount === 1) {
          cfg.callback({ access_token: 'first-token', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file' });
        } else {
          window.__heldCallback = cfg.callback;
        }
      },
    }) } } };
  });
  await racePage.goto(`${ROOT}app.html?mode=local`, { waitUntil: 'networkidle' });
  await racePage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  await racePage.click('#connect-drive-btn');
  await racePage.waitForFunction(
    () => (document.querySelector('#mode-badge')?.textContent || '').includes('Google Drive'),
    { timeout: 15000 }).catch(() => {});
  raceFake.failNextRequest(); // the next save's fetch 401s and clears the token
  await racePage.click('.programs-add');
  await racePage.waitForFunction(() => !document.querySelector('#drive-error')?.hidden, { timeout: 10000 }).catch(() => {});
  check('drive: a mid-session 401 enters read-only in place',
    ((await racePage.locator('#drive-error-detail').textContent()) || '').includes('session expired'));
  await racePage.click('#drive-error [data-action="retry-drive"]'); // starts the held silent renewal
  await racePage.waitForFunction(() => !!window.__heldCallback, { timeout: 10000 }).catch(() => {});
  const raceHeld = await racePage.evaluate(() => !!window.__heldCallback);
  check('drive: the renewal is actually held before the sign-out', raceHeld);
  await racePage.click('[data-action="open-settings"]');
  await racePage.click('[data-action="sign-out-drive"]');
  if (raceHeld) await racePage.evaluate(() => {
    const cb = window.__heldCallback; window.__heldCallback = null;
    cb({ access_token: 'late-token', expires_in: 3600 });
  });
  await racePage.waitForTimeout(800);
  check('drive: sign-out during a renewal — the late callback does not restore the token',
    (await racePage.evaluate(() => sessionStorage.getItem('practiae_drive_token'))) === null &&
    ((await racePage.locator('#mode-badge').textContent()) || '').includes('Local'));
  await racePage.close();

  // Never-release variant: sign out while a renewal is held and
  // NEVER fire its callback. Sign-out must settle the pending
  // renewal — otherwise the single-flight promise wedges and the
  // reconnect below hangs on it instead of starting a fresh
  // renewal (the stub answers renewal #3 immediately).
  const wedgeFake = makeFakeDrive();
  const wedgePage = await browser.newPage();
  await wedgeFake.install(wedgePage);
  await wedgePage.addInitScript(() => {
    try { localStorage.setItem('practiae_drive_email', 'fake@example.com'); } catch {}
    window.__renewalCount = 0;
    window.__heldCallback = null;
    window.google = { accounts: { oauth2: { initTokenClient: (cfg) => ({
      requestAccessToken: () => {
        window.__renewalCount += 1;
        if (window.__renewalCount === 2) { window.__heldCallback = cfg.callback; return; }
        cfg.callback({ access_token: `token-${window.__renewalCount}`, expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.file' });
      },
    }) } } };
  });
  await wedgePage.goto(`${ROOT}app.html?mode=local`, { waitUntil: 'networkidle' });
  await wedgePage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  await wedgePage.click('#connect-drive-btn');
  await wedgePage.waitForFunction(
    () => (document.querySelector('#mode-badge')?.textContent || '').includes('Google Drive'),
    { timeout: 15000 }).catch(() => {});
  wedgeFake.failNextRequest();
  await wedgePage.click('.programs-add');
  await wedgePage.waitForFunction(() => !document.querySelector('#drive-error')?.hidden, { timeout: 10000 }).catch(() => {});
  await wedgePage.click('#drive-error [data-action="retry-drive"]');
  await wedgePage.waitForFunction(() => !!window.__heldCallback, { timeout: 10000 }).catch(() => {});
  const wedgeHeld = await wedgePage.evaluate(() => !!window.__heldCallback);
  check('drive: the never-release renewal is actually held', wedgeHeld);
  await wedgePage.click('[data-action="open-settings"]');
  await wedgePage.click('[data-action="sign-out-drive"]');
  await wedgePage.click('#settings-dialog [data-action="close-dialog"]');
  // The held callback is deliberately never fired.
  await wedgePage.click('#connect-drive-btn');
  await wedgePage.waitForFunction(
    () => (document.querySelector('#mode-badge')?.textContent || '').includes('Google Drive'),
    { timeout: 15000 }).catch(() => {});
  check('drive: sign-out settles a never-answered renewal — reconnect starts a fresh one',
    wedgeHeld &&
    (await wedgePage.evaluate(() => window.__renewalCount)) === 3 &&
    ((await wedgePage.evaluate(() => sessionStorage.getItem('practiae_drive_token'))) || '').includes('token-3') &&
    ((await wedgePage.locator('#mode-badge').textContent()) || '').includes('Google Drive'));
  await wedgePage.close();

  // Offline Generate: with a routine generated and day 2 selected
  // (selected_day = 1, mirrored), going offline and clicking
  // Generate must refuse BEFORE touching the document — after
  // signing out to local (which saves the current document), the
  // local day part must still say day 2.
  const genFake = makeFakeDrive();
  const genPage = await browser.newPage();
  await genFake.install(genPage);
  await genPage.goto(`${ROOT}app.html?drive=1`, { waitUntil: 'networkidle' });
  await genPage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  await genPage.click('[data-action="generate"] >> nth=0');
  await genPage.waitForSelector('#routine-box td[data-day="1"], #routine-box .day-chip[data-day="1"]', { timeout: 15000, state: 'attached' }).catch(() => {});
  await genPage.click('[data-action="routine-view"][data-view="day"]');
  await genPage.evaluate(() => document.querySelector('[data-action="routine-day"][data-day="1"]')?.click());
  await genPage.waitForFunction(() => {
    try { return JSON.parse(localStorage.getItem('practiae:drive-mirror')).doc.programs[0].selected_day === 1; } catch { return false; }
  }, { timeout: 20000 }).catch(() => {});
  check('offline-gen: setup — day 2 selected and mirrored',
    await genPage.evaluate(() => { try { return JSON.parse(localStorage.getItem('practiae:drive-mirror')).doc.programs[0].selected_day === 1; } catch { return false; } }));
  await genPage.unroute('https://www.googleapis.com/**');
  await genPage.reload({ waitUntil: 'networkidle' });
  await genPage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  await genPage.click('[data-action="generate"] >> nth=0');
  await genPage.waitForTimeout(600);
  const genStatus = (await genPage.locator('#save-status').getAttribute('data-state')) || '';
  await genPage.click('[data-action="open-settings"]');
  await genPage.click('[data-action="sign-out-drive"]');
  await genPage.waitForTimeout(400);
  const localSelectedDay = await genPage.evaluate(() => {
    for (let i = 0; i < localStorage.length; i++) {
      try {
        const v = JSON.parse(localStorage.getItem(localStorage.key(i)));
        if (v && typeof v.selected_day === 'number') return v.selected_day;
      } catch {}
    }
    return null;
  });
  check('offline: Generate refuses read-only and selected_day survives the sign-out save',
    genStatus === 'error' && localSelectedDay === 1);
  await genPage.close();

  // Crafted redirect fragment: a link carrying a token the app never
  // asked for (no stored OAuth state) must NOT be adopted — the state
  // check fails closed. The app boots in local mode and no Drive
  // token lands in sessionStorage.
  const craftPage = await browser.newPage();
  await makeFakeDrive().install(craftPage);
  await craftPage.goto(`${ROOT}app.html#access_token=evil-token&token_type=Bearer&expires_in=3600&state=forged`, { waitUntil: 'networkidle' });
  await craftPage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  check('crafted fragment: unrequested token is rejected (fail-closed state check)',
    (await craftPage.evaluate(() => sessionStorage.getItem('practiae_drive_token'))) === null &&
    ((await craftPage.locator('#mode-badge').textContent()) || '').includes('Local'));
  await craftPage.close();

  // Footer anchoring: on a page shorter than the viewport (an empty
  // program, tall window), the footer sits at the viewport bottom,
  // not right under the content.
  const anchorPage = await browser.newPage({ viewport: { width: 1280, height: 1800 } });
  await anchorPage.goto(`${ROOT}app.html?mode=local`, { waitUntil: 'networkidle' });
  await anchorPage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  await anchorPage.click('.programs-add');
  await anchorPage.waitForFunction(
    () => (document.querySelector('#footer-programs')?.textContent || '').includes('2'),
    { timeout: 10000 }).catch(() => {});
  const anchorBox = await anchorPage.evaluate(() => {
    const r = document.querySelector('.site-footer').getBoundingClientRect();
    return { bottom: r.bottom + window.scrollY, vh: window.innerHeight };
  });
  check('footer: anchored at the viewport bottom on a short page',
    Math.abs(anchorBox.bottom - anchorBox.vh) <= 2);
  await anchorPage.close();

  // Offline mirror: after a live Drive session has mirrored the
  // document, killing the API and reloading boots read-only from
  // the mirror (the user's own data, not the local fallback); edits
  // are refused; Retry with the API back recovers to live Drive.
  const offFake = makeFakeDrive();
  const offPage = await browser.newPage();
  await offFake.install(offPage);
  await offPage.goto(`${ROOT}app.html?drive=1`, { waitUntil: 'networkidle' });
  await offPage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  await offPage.waitForFunction(
    () => !!localStorage.getItem('practiae:drive-mirror'), { timeout: 20000 }).catch(() => {});
  check('offline: a live Drive session mirrors the document',
    await offPage.evaluate(() => {
      try { return JSON.parse(localStorage.getItem('practiae:drive-mirror')).doc.programs.length >= 1; }
      catch { return false; }
    }));
  await offPage.click('.programs-add');
  await offPage.waitForFunction(() => {
    try { return JSON.parse(localStorage.getItem('practiae:drive-mirror')).doc.programs.length === 2; } catch { return false; }
  }, { timeout: 15000 }).catch(() => {});
  await offPage.locator('#program-list .program-item').first().click();
  await offPage.waitForFunction(() => {
    try {
      const doc = JSON.parse(localStorage.getItem('practiae:drive-mirror')).doc;
      return doc.current_program_id === doc.programs[0].id;
    } catch { return false; }
  }, { timeout: 15000 }).catch(() => {});
  const mirrorBefore = await offPage.evaluate(() => localStorage.getItem('practiae:drive-mirror'));
  await offPage.route('https://www.googleapis.com/**', (route) => route.abort('internetdisconnected'));
  await offPage.reload({ waitUntil: 'networkidle' });
  await offPage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  check('offline: reload boots from the mirror with the offline banner',
    (await offPage.locator('#pieces-body tr').count()) > 0 &&
    (await offPage.locator('#drive-error').isVisible()) &&
    ((await offPage.locator('#drive-error-detail').textContent()) || '').includes('offline') &&
    ((await offPage.locator('#drive-error-detail').textContent()) || '').includes('Last synced'));
  await offPage.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await offPage.waitForFunction(() => !document.querySelector('#readonly-bar')?.hidden, { timeout: 5000 }).catch(() => {});
  check('offline: compact read-only bar follows the scroll, with Retry',
    (await offPage.locator('#readonly-bar').isVisible()) &&
    (await offPage.locator('#readonly-bar [data-action="retry-drive"]').isVisible()));
  await offPage.evaluate(() => window.scrollTo(0, 0));
  await offPage.locator('#program-list .program-item').nth(1).click();
  check('offline: program switching still browses the cached document',
    (await offPage.locator('#program-list .program-item.active').textContent() || '').includes('Program 2') &&
    (await offPage.locator('#pieces-body tr[data-piece-id]').count()) === 0 &&
    (await offPage.locator('#program-title').textContent()) === 'Program 2');
  await offPage.locator('#program-list .program-item').first().click();
  await offPage.click('.programs-add');
  // The mirror's savedAt may legitimately move (the exit flush
  // re-mirrors the identical document on reload) — the document
  // itself is what must not change.
  check('offline: edits are refused read-only (no new program, mirror doc untouched)',
    (await offPage.locator('#program-list .program-item').count()) === 2 &&
    (await offPage.evaluate((before) => {
      try {
        return JSON.stringify(JSON.parse(localStorage.getItem('practiae:drive-mirror')).doc)
          === JSON.stringify(JSON.parse(before).doc);
      } catch { return false; }
    }, mirrorBefore)));
  const sliderSnap = await offPage.evaluate(() => {
    const sl = document.querySelector('[data-piece-slider]');
    const before = sl.value;
    sl.value = before === '100' ? '40' : '100';
    sl.dispatchEvent(new Event('input', { bubbles: true }));
    return { before, after: document.querySelector('[data-piece-slider]').value };
  });
  check('offline: frequency slider is refused and snaps back',
    sliderSnap.before === sliderSnap.after);
  await offPage.setInputFiles('#import-file', {
    name: 'import.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ programs: [{ name: 'Imported Offline', pieces: [] }] })),
  });
  await offPage.waitForTimeout(400);
  check('offline: JSON import is refused read-only',
    (await offPage.locator('#program-list .program-item').count()) === 2 &&
    !((await offPage.locator('#program-list').textContent()) || '').includes('Imported Offline'));
  await offPage.unroute('https://www.googleapis.com/**');
  await offFake.install(offPage);
  await offPage.click('#drive-error [data-action="retry-drive"]');
  await offPage.waitForFunction(
    () => document.querySelector('#drive-error')?.hidden === true, { timeout: 15000 }).catch(() => {});
  check('offline: Retry recovers to live Drive and hides the banner',
    (await offPage.locator('#drive-error').isHidden()));
  await offPage.click('.programs-add');
  check('offline: editing works again after recovery',
    (await offPage.locator('#program-list .program-item').count()) === 3);
  await offPage.click('[data-action="open-settings"]');
  await offPage.click('[data-action="sign-out-drive"]');
  check('offline: sign-out clears the mirror',
    (await offPage.evaluate(() => localStorage.getItem('practiae:drive-mirror'))) === null &&
    ((await offPage.locator('#mode-badge').textContent()) || '').includes('Local'));
  await offPage.close();

  // Mid-session network loss: the edit that failed to save stays
  // visible and pending, further editing stops in place, a reload
  // still shows it, and the online event syncs it without a Retry.
  const midFake = makeFakeDrive();
  const midPage = await browser.newPage();
  await midFake.install(midPage);
  await midPage.goto(`${ROOT}app.html?drive=1`, { waitUntil: 'networkidle' });
  await midPage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  await midPage.waitForFunction(() => !!localStorage.getItem('practiae:drive-mirror'), { timeout: 20000 }).catch(() => {});
  await midPage.route('https://www.googleapis.com/**', (route) => route.abort('internetdisconnected'));
  await midPage.click('[data-action="add-piece"]');
  await midPage.waitForFunction(() => !document.querySelector('#drive-error')?.hidden, { timeout: 15000 }).catch(() => {});
  await midPage.click('[data-action="add-piece"]');
  check('offline: network loss mid-session stops editing and keeps the failed change',
    (await midPage.locator('#pieces-body tr').count()) === 99 &&
    ((await midPage.locator('#drive-error-detail').textContent()) || '').includes('unsaved change is kept') &&
    await midPage.evaluate(() => !!localStorage.getItem('practiae:drive-pending')));
  await midPage.reload({ waitUntil: 'networkidle' });
  await midPage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  check('offline: the pending change survives an offline reload',
    (await midPage.locator('#pieces-body tr').count()) === 99 &&
    (await midPage.locator('#drive-error').isVisible()));
  await midPage.unroute('https://www.googleapis.com/**');
  await midFake.install(midPage);
  await midPage.evaluate(() => window.dispatchEvent(new Event('online')));
  await midPage.waitForFunction(
    () => document.querySelector('#drive-error')?.hidden === true
      && !localStorage.getItem('practiae:drive-pending'),
    { timeout: 15000 }).catch(() => {});
  check('offline: coming back online syncs the pending change to Drive',
    (await midPage.locator('#drive-error').isHidden()) &&
    midFake.byName('pieces.json')[0]?.body?.pieces?.length === 99);
  await midPage.close();

  // Mid-session auth loss: a 401 on save enters read-only in place,
  // and Retry's full-page sign-in redirect does not lose the pending
  // edit — the returning page merges and saves it during boot.
  const authFake = makeFakeDrive();
  const authPage = await browser.newPage();
  await authFake.install(authPage);
  await authPage.goto(`${ROOT}app.html?drive=1`, { waitUntil: 'networkidle' });
  await authPage.waitForSelector('#pieces-body tr', { timeout: 15000 });
  await authPage.waitForFunction(() => !!localStorage.getItem('practiae:drive-mirror'), { timeout: 20000 }).catch(() => {});
  authFake.failNextRequest();
  await authPage.click('[data-action="add-piece"]');
  await authPage.waitForFunction(() => !document.querySelector('#drive-error')?.hidden, { timeout: 15000 }).catch(() => {});
  await authPage.click('[data-action="add-piece"]');
  check('drive: auth loss mid-session stops editing and keeps the failed change',
    (await authPage.locator('#pieces-body tr').count()) === 99 &&
    ((await authPage.locator('#drive-error-detail').textContent()) || '').includes('session expired') &&
    await authPage.evaluate(() => !!localStorage.getItem('practiae:drive-pending')));
  await authPage.click('#drive-error [data-action="retry-drive"]');
  await authPage.waitForFunction(
    () => document.querySelectorAll('#pieces-body tr').length === 99
      && document.querySelector('#drive-error')?.hidden === true
      && !localStorage.getItem('practiae:drive-pending'),
    { timeout: 20000 }).catch(() => {});
  check('drive: the pending change survives the sign-in redirect and syncs',
    (await authPage.locator('#pieces-body tr').count()) === 99 &&
    authFake.byName('pieces.json')[0]?.body?.pieces?.length === 99);
  await authPage.close();

  // Boot window: the static buttons are clickable while the document is
  // still loading (in Drive mode that window spans the sign-in round
  // trip). Holding the seed fetch open and clicking must not throw —
  // the delegated handlers ignore clicks until the doc exists.
  const bootRace = await browser.newPage();
  const bootErrors = [];
  bootRace.on('pageerror', (e) => bootErrors.push(String(e)));
  await bootRace.route('**/data/default_routine.json', async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await bootRace.goto(`${ROOT}app.html?mode=local`, { waitUntil: 'domcontentloaded' });
  await bootRace.click('[data-action="add-program"]');
  await bootRace.waitForSelector('#program-list .program-item', { timeout: 10000 });
  check('clicks during the boot window do not crash', bootErrors.length === 0, bootErrors.join(' | '));
  check('the swallowed boot-window click added no program',
    (await bootRace.locator('#program-list .program-item').count()) === 1);
  await bootRace.close();

  const page = await browser.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  // The VM's headless Chromium cannot reach the internet at all
  // (ERR_TUNNEL_CONNECTION_FAILED, even for example.com), so the
  // Google Fonts stylesheet and the GSI client script fail to load
  // here and fall back gracefully (system font stack; renewal
  // unavailable, sign-in unaffected). Those are not app errors —
  // ignore Google-CDN load failures, count everything else.
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const url = m.location()?.url || '';
    if (/fonts\.(googleapis|gstatic)\.com|accounts\.google\.com\/gsi\//.test(url)) return;
    consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.waitForSelector('#pieces-body tr', { timeout: 10000 });

  check('badge says Demo, no sign-in', (await page.textContent('#mode-badge'))?.includes('Demo'));
  check('header has no mode-switch buttons (mode is chosen on the welcome page)',
    (await page.locator('#mode-local, #mode-drive').count()) === 0);
  check('header logo links to the hero page',
    (await page.locator('.brand-logo[href="./"]').count()) === 1);
  check('settings is a gear button in the sidebar',
    (await page.locator('.settings-gear[data-action="open-settings"]').count()) === 1);
  check('demo: no Drive connect button (the demo has no Drive)',
    !(await page.locator('#connect-drive-btn').isVisible()));
  check('programs panel: actions caption names the current program',
    ((await page.locator('#program-actions-caption').textContent()) || '').includes('Toutes les pièces'));
  check('program "Toutes les pièces" listed', (await page.textContent('#program-list'))?.includes('Toutes les pièces'));
  const rows = await page.locator('#pieces-body tr').count();
  check('98 piece rows', rows === 98, `got ${rows}`);
  check('view toggle hidden on desktop', !(await page.locator('.view-toggle').isVisible()));

  // Edit: set first piece slider to 50, then reload and check persistence.
  const slider = page.locator('[data-piece-slider]').first();
  await slider.fill('50');
  await page.waitForTimeout(300);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#pieces-body tr');
  const firstPerc = await page.locator('.perc-val').first().textContent();
  check('slider edit persists across reload', firstPerc?.trim() === '8 days', `got ${firstPerc}`);
  // The native step is 1%: the day grid snaps in JS (a fractional native
  // step like 100/3 makes Chromium clamp the slider's max to 66.67%).
  const firstStep = await page.locator('[data-piece-slider]').first().getAttribute('step');
  check('slider step is 1 (grid snaps in JS)', firstStep === '1', `got ${firstStep}`);
  await setCycleDays(page, '16');
  await page.waitForTimeout(200);
  const label16 = await page.locator('.perc-val').first().textContent();
  check('changing num-days re-labels in days (50% of 16 = 8 days)', label16?.trim() === '8 days', `got ${label16}`);
  // Regression: at 3 days the slider must still reach 100% (3 days), not
  // stop at 66.67% the way the fractional native step made it.
  await setCycleDays(page, '3');
  await page.waitForTimeout(200);
  await page.locator('[data-piece-slider]').first().fill('100');
  await page.waitForTimeout(200);
  check('slider reaches 100% at 3 days',
    (await page.locator('.perc-val').first().textContent())?.trim() === '3 days');
  await setCycleDays(page, '8');
  await page.waitForTimeout(200);
  // Fixed days drive the frequency: saving four days moves the slider
  // from 8 to 4, shrinking the cycle derives it from the days still in
  // range, and manually moving the slider afterwards deactivates them.
  await page.locator('#pieces-body [data-action="edit-days"]').first().click();
  await page.waitForSelector('#days-dialog[open]');
  await page.evaluate(() => {
    document.querySelectorAll('#days-grid input').forEach((c) => {
      c.checked = [0, 1, 2, 7].includes(+c.value);
    });
  });
  await page.locator('#days-save').click();
  check('setting custom days updates the frequency',
    (await page.locator('#pieces-body .perc-val').first().textContent())?.trim() === '4 days' &&
    (await page.locator('.piece-card .perc-val').first().textContent())?.trim() === '4 / 8' &&
    (await page.locator('#pieces-body [data-action="edit-days"]').first().getAttribute('title')) === 'Days 1, 2, 3, 8');
  await setCycleDays(page, '4');
  check('shrinking the cycle re-derives fixed-day frequency and label',
    (await page.locator('#pieces-body .perc-val').first().textContent())?.trim() === '3 days' &&
    (await page.locator('#pieces-body [data-action="edit-days"]').first().getAttribute('title')) === 'Days 1, 2, 3');
  await setCycleDays(page, '8');
  await page.locator('[data-piece-slider]').first().fill('50');
  check('moving the slider deactivates fixed days',
    (await page.locator('#pieces-body .perc-val').first().textContent())?.trim() === '4 days' &&
    (await page.locator('#pieces-body [data-action="edit-days"]').first().textContent())?.trim() === 'Any day' &&
    (await page.locator('.piece-card [data-action="edit-days"]').first().textContent())?.trim() === 'Any day');
  await page.locator('[data-piece-slider]').first().fill('100');
  await page.waitForTimeout(200);
  const stored = await page.evaluate(() => localStorage.getItem('practiae-gdrive:demo:v2.1.0:settings'));
  check('demo key used in localStorage', !!stored && stored.includes('Toutes les pièces'));
  const realKey = await page.evaluate(() => localStorage.getItem('practiae-gdrive:v1'));
  const realV2 = await page.evaluate(() => localStorage.getItem('practiae-gdrive:v2.1.0:settings'));
  check('real local key untouched', realKey === null && realV2 === null);

  // Generate (desktop button in the filters row; the sticky mobile bar
  // has a second one, hidden on desktop).
  check('settings summary defaults to Balance: Pieces',
    (await page.locator('#program-settings-text').textContent())?.includes('Balance: Pieces'));
  await page.click('.filters [data-action="generate"]');
  await page.waitForSelector('.routine-table', { timeout: 10000 });
  const cols = await page.locator('.routine-table thead th').count();
  check('routine table has 8 day columns + row header', cols === 9, `got ${cols}`);
  // Generate scrolls to the routine it just built.
  await page.waitForFunction(() => {
    const el = document.getElementById('generated-routine');
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.top < window.innerHeight;
  }, { timeout: 5000 });
  check('Generate scrolls to the routine', true);
  check('tag chart rendered (one bar per day, vertical when they fit)',
    (await page.locator('#tag-chart .tag-dist-col').count()) === 8 &&
    !(await page.locator('#tag-chart .tag-dist-chart').evaluate((el) => el.classList.contains('horizontal'))));
  check('tag chart legend lists all 27 tags with cycle totals',
    (await page.locator('#tag-chart .legend-item').count()) === 27 &&
    (await page.locator('#tag-chart .tag-dist-segment-value').count()) > 0);
  check('tag chart totals are pieces per day',
    /^\d+$/.test((await page.locator('#tag-chart .tag-dist-col-total').first().textContent())?.trim() || ''));
  // Pieces/Duration toggle (Flask feature).
  await page.check('#tag-dist-mode');
  await page.waitForTimeout(200);
  check('tag chart Duration view shows minutes',
    /min$/.test((await page.locator('#tag-chart .tag-dist-col-total').first().textContent())?.trim() || ''));
  await page.uncheck('#tag-dist-mode');
  // Desktop day-by-day view: the Table/Day-by-day switch shows the same
  // day view the phone uses, and the selected day is saved in the
  // document (it must survive a reload — that's what makes it reach
  // other devices through Drive).
  check('desktop: routine view switch is visible', await page.locator('.routine-view-switch').isVisible());
  await page.click('.routine-view-btn[data-view="day"]');
  await page.waitForSelector('#routine-mobile .day-chip', { timeout: 5000 });
  check('desktop: day view replaces the table',
    (await page.locator('#routine-mobile').isVisible()) &&
    !(await page.locator('#routine-box').isVisible()) &&
    (await page.locator('#routine-mobile .day-chip').count()) === 8);
  await page.locator('#routine-mobile .day-chip[data-day="2"]').click();
  await page.waitForTimeout(300);
  check('desktop: day 3 becomes the active chip',
    (await page.locator('#routine-mobile .day-chip.active').textContent()) === 'Jour 3');
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#routine-mobile .day-chip', { timeout: 10000 });
  check('desktop: selected day survives reload (saved in the document)',
    (await page.locator('#routine-mobile .day-chip.active').textContent()) === 'Jour 3' &&
    (await page.locator('#routine-mobile').isVisible()));
  // Frequency-mode ticks are document state too: tick a piece, reload,
  // and the mark must still be there; Untick all clears it.
  await page.locator('#routine-mobile .day-list li').first().click();
  await page.waitForTimeout(400);
  check('desktop: ticking marks the piece done',
    (await page.locator('#routine-mobile .day-list li.done').count()) === 1);
  await page.waitForTimeout(800);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#routine-mobile .day-list li', { timeout: 10000 });
  check('desktop: the tick survives reload (saved in the document)',
    (await page.locator('#routine-mobile .day-list li.done').count()) === 1);
  check('desktop: Untick all is available above and below the day list',
    await page.evaluate(() => {
      const list = document.querySelector('#routine-mobile .day-list');
      const buttons = [...document.querySelectorAll('#routine-mobile [data-action="routine-clear-done"]')];
      return buttons.length === 2
        && !!(buttons[0].compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING)
        && !!(buttons[1].compareDocumentPosition(list) & Node.DOCUMENT_POSITION_PRECEDING);
    }));
  await page.locator('[data-action="routine-clear-done"]').last().click();
  await page.waitForTimeout(300);
  check('desktop: Untick all clears the persisted marks',
    (await page.locator('#routine-mobile .day-list li.done').count()) === 0);
  // A 16-day cycle overflows the chip strip: stepping to the last day
  // with the next arrow must scroll its chip into view.
  await setCycleDays(page, '16');
  await page.click('.filters [data-action="generate"]');
  // Generate yields a frame (so the button paints) before its search,
  // so wait for the new cycle's chips rather than the old routine's.
  await page.waitForFunction(() => document.querySelectorAll('#routine-mobile .day-chip').length === 16, null, { timeout: 10000 });
  check('desktop: 16-day cycle renders 16 chips',
    (await page.locator('#routine-mobile .day-chip').count()) === 16);
  for (let i = 0; i < 15; i++) { await page.locator('#routine-mobile .day-nav > .btn').nth(1).click(); await page.waitForTimeout(60); }
  check('desktop: next arrow reaches Day 16',
    (await page.locator('#routine-mobile .day-chip.active').textContent()) === 'Day 16');
  check('desktop: the active chip is scrolled into view in the strip',
    await page.evaluate(() => {
      const strip = document.querySelector('#routine-mobile .day-chips');
      const chip = strip?.querySelector('.day-chip.active');
      if (!strip || !chip) return false;
      const sr = strip.getBoundingClientRect();
      const cr = chip.getBoundingClientRect();
      return cr.left >= sr.left - 1 && cr.right <= sr.right + 1;
    }));
  // Restore the 8-day cycle the following checks are built on. (Still
  // in day view here, so the table is attached but hidden.)
  await setCycleDays(page, '8');
  await page.click('.filters [data-action="generate"]');
  await page.waitForFunction(() => document.querySelectorAll('.routine-table thead th').length === 9, null, { timeout: 10000 });
  await page.click('.routine-view-btn[data-view="table"]');
  await page.waitForSelector('.routine-table', { timeout: 5000 });
  check('desktop: switching back restores the table',
    (await page.locator('#routine-box').isVisible()) && !(await page.locator('#routine-mobile').isVisible()));
  // Balance-by Duration: switching the setting and regenerating still
  // produces a routine (the optimizer's duration mode runs in-page).
  await openSettings(page);
  await page.click('[data-action="set-balance-by"][data-value="duration"]');
  await closeSettings(page);
  await page.click('.filters [data-action="generate"]');
  await page.waitForSelector('.routine-table', { timeout: 10000 });
  check('regenerate with Balance by Duration keeps the routine table',
    (await page.locator('.routine-table thead th').count()) === 9);
  // Copy routine: TSV — one column per day, so pasting into Sheets lands
  // in columns, not a single column. Capture the clipboard write instead
  // of reading the system clipboard (needs no permission).
  await page.evaluate(() => { window.__copied = null;
    navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await page.click('[data-action="copy-routine"]');
  await page.waitForTimeout(300);
  const copiedLines = (await page.evaluate(() => window.__copied) || '').split('\n');
  check('copy routine is TSV with one column per day',
    copiedLines.length === 99 &&
    copiedLines.every((l) => l.split('\t').length === 9) &&
    copiedLines[0].split('\t').slice(1).join('|') === 'Jour 1|Jour 2|Jour 3|Day 4|Day 5|Day 6|Day 7|Day 8' &&
    copiedLines[1].split('\t')[0] === '1.');
  check('balance-by setting persists across reload',
    await page.reload().then(async () => {
      await page.waitForSelector('.routine-table', { timeout: 10000 });
      return (await page.locator('#program-settings-text').textContent())?.includes('Balance: Duration');
    }));
  await openSettings(page);
  await page.click('[data-action="set-balance-by"][data-value="pieces"]');
  await closeSettings(page);
  // Routine cell highlighting (Flask feature): hover highlights the
  // same piece across all days; click pins it; Esc clears it.
  const firstCell = page.locator('.routine-table td[data-piece]').first();
  const piece = await firstCell.getAttribute('data-piece');
  await firstCell.hover();
  const hl = await page.evaluate((p) => {
    const els = [...document.querySelectorAll('.routine-table td.piece-highlight')];
    return { n: els.length, same: els.every((el) => el.dataset.piece === p) };
  }, piece);
  check('hovering a routine cell highlights the same piece everywhere',
    hl.n > 0 && hl.same, `${hl.n} cells`);
  await firstCell.click();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(200);
  check('click pins the highlight after the mouse leaves',
    (await page.locator('.routine-table td.piece-highlight').count()) === hl.n);
  await page.keyboard.press('Escape');
  check('Esc clears the pinned highlight',
    (await page.locator('.routine-table td.piece-highlight').count()) === 0);
  const saved = await page.textContent('#save-status');
  check('save status shows saved/demo', /Demo|Saved/i.test(saved || ''));

  // Duration edit: two boxes (minutes + seconds), not one "m:ss" text entry.
  const durCell = page.locator('#pieces-body tr').first().locator('td[data-field="duration_min"]');
  await durCell.dblclick();
  await page.waitForSelector('.edit-duration-min', { timeout: 5000 });
  await page.locator('.edit-duration-min').fill('2');
  await page.locator('.edit-duration-sec').fill('20');
  // Tab out of the pair commits (it used to blur-cancel and lose the edit).
  await page.locator('.edit-duration-sec').press('Tab');
  await page.waitForTimeout(300);
  check('duration edit with min/sec boxes saves as 2:20',
    (await page.locator('#pieces-body tr').first().locator('td[data-field="duration_min"]').textContent())?.trim() === '2:20');

  // Tags dialog (Notion-style, live-apply): toggle a tag off, create a new
  // one, Done closes; the edits persist across reload. Chip/tag reads use
  // the data-* attributes, not substring matching: tag names are
  // hierarchical ("Chap. III." is a prefix of "Chap. III. Mod. 1").
  const chipTags = () => page.locator('#tags-chips [data-tag-remove]')
    .evaluateAll((els) => els.map((el) => el.dataset.tagRemove));
  const rowTags = () => page.locator('td[data-action="edit-tags"]:has(.tag)').first().locator('.tag')
    .evaluateAll((els) => els.map((el) => el.textContent.trim()));
  const tagsCell = page.locator('td[data-action="edit-tags"]:has(.tag)').first();
  await tagsCell.dblclick();
  await page.waitForSelector('#tags-dialog[open]', { timeout: 5000 });
  const removedTag = await page.locator('#tags-options .tag-option.selected').first().getAttribute('data-tag-toggle');
  await page.locator('#tags-options .tag-option.selected').first().click();
  await page.waitForTimeout(200);
  check('tags dialog toggles a tag off (live-apply)',
    !(await chipTags()).includes(removedTag));
  await page.fill('#tags-search', 'brand new tag');
  await page.waitForTimeout(200);
  await page.locator('[data-tag-create]').click();
  await page.waitForTimeout(200);
  check('tags dialog Create row adds the new tag as a chip',
    (await chipTags()).includes('brand new tag'));
  await page.locator('#tags-dialog [data-action="close-dialog"]').click();
  await page.waitForTimeout(200);
  check('Done closes the tags dialog', !(await page.locator('#tags-dialog').evaluate((d) => d.open)));
  const cellAfter = await rowTags();
  check('tags dialog edits are live on the row',
    cellAfter.includes('brand new tag') && !cellAfter.includes(removedTag));
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#pieces-body tr');
  const cellPersisted = await rowTags();
  check('tags dialog edits persist across reload',
    cellPersisted.includes('brand new tag') && !cellPersisted.includes(removedTag));
  // Restore the removed tag: the regression checks below count the seed's
  // "Chap. III." pieces (22), so the test must leave the seed intact.
  await page.locator('td[data-action="edit-tags"]:has(.tag)').first().dblclick();
  await page.waitForSelector('#tags-dialog[open]', { timeout: 5000 });
  await page.locator(`#tags-options [data-tag-toggle="${removedTag}"]`).click();
  await page.waitForTimeout(200);
  await page.locator('#tags-dialog [data-action="close-dialog"]').click();
  await page.waitForTimeout(200);
  check('tags dialog toggles a tag back on',
    (await rowTags()).includes(removedTag));

  // Add a piece.
  await page.click('[data-action="add-piece"]');
  const rowsAfter = await page.locator('#pieces-body tr').count();
  check('add piece grows table to 99 rows', rowsAfter === 99, `got ${rowsAfter}`);
  check('new piece starts at 100% frequency',
    (await page.locator('#pieces-body tr[data-piece-id]').last().locator('input[data-piece-slider]').inputValue()) === '100');
  // Wait for the debounced save to flush, then confirm the new piece
  // persisted — the mobile page below reads the same localStorage.
  await page.waitForTimeout(2500);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#pieces-body tr');
  check('added piece persists across reload',
    (await page.locator('#pieces-body tr').count()) === 99);

  // Drag reorder: press-and-hold the first row and drag it under
  // the second — the two swap, in the DOM and in storage.
  const firstTwoIds = async () => page.locator('#pieces-body tr[data-piece-id]').evaluateAll(
    (els) => els.slice(0, 2).map((el) => el.dataset.pieceId));
  const idsBeforeDrag = await firstTwoIds();
  // Centre the first row in the viewport so the drag's edge
  // auto-scroll stays out of this test.
  await page.locator('#pieces-body tr[data-piece-id]').first().evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const dragRowBox = await page.locator('#pieces-body tr[data-piece-id]').first().boundingBox();
  const dragRow2Box = await page.locator('#pieces-body tr[data-piece-id]').nth(1).boundingBox();
  await page.mouse.move(dragRowBox.x + 40, dragRowBox.y + dragRowBox.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(300); // past the 150 ms hold
  check('press-and-hold lifts the row (grabbing cursor)',
    await page.evaluate(() => document.body.classList.contains('piece-drag-active')));
  await page.mouse.move(dragRowBox.x + 40, dragRow2Box.y + dragRow2Box.height + 6, { steps: 12 });
  await page.mouse.up();
  const idsAfterDrag = await firstTwoIds();
  check('drag reorder swaps the first two pieces',
    idsAfterDrag[0] === idsBeforeDrag[1] && idsAfterDrag[1] === idsBeforeDrag[0],
    `${idsBeforeDrag} -> ${idsAfterDrag}`);
  await page.waitForTimeout(2500);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('#pieces-body tr');
  check('drag reorder persists across reload',
    (await firstTwoIds()).join() === idsAfterDrag.join());

  // Regression checks from the fuzz campaign (seed 1, Nov 18):
  // 1. A tag filter must not survive a program switch — its checkboxes
  //    are built from the current program's tags only, so a stale filter
  //    left the new program empty with no way to clear it.
  await page.click('[data-action="toggle-filter-tags"]');
  await page.locator('[data-filter-tag="Chap. III."]').check();
  check('tag filter narrows the list', (await page.locator('#pieces-body tr[data-piece-id]').count()) === 29);
  check('toggle shows the active filter count',
    (await page.locator('#filter-tags-count').textContent())?.includes('1'));
  await page.click('[data-action="add-program"]');
  await page.waitForTimeout(200);
  check('tag filter is cleared on program switch',
    (await page.locator('[data-filter-tag]:checked').count()) === 0);
  check('empty program offers Add piece in place',
    (await page.locator('#pieces-body .empty [data-action="add-piece"]').count()) === 1);
  await page.locator('#pieces-body .empty [data-action="add-piece"]').click();
  await page.keyboard.press('Escape');
  check('new program shows its pieces (no stale filter)',
    (await page.locator('#pieces-body tr[data-piece-id]').count()) === 1);
  // 2b. An untagged piece's card shows an "Add tags" affordance (the tags
  //     element used to render only when tags existed, so tags could not be
  //     added to an untagged piece on phone).
  // Insert between rows: hover reveals the +, the new piece lands
  // under its neighbour with no tags and its title open for editing.
  await page.locator('.row [data-action="add-piece"]').click();
  await page.keyboard.press('Escape'); // title edit opens on create
  await page.locator('#pieces-body tr').first().hover();
  await page.locator('#pieces-body tr').first().locator('.insert-piece:not(.insert-before)').click();
  check('insert puts a tagless piece between two rows, title editing',
    (await page.locator('#pieces-body tr[data-piece-id]').count()) === 3 &&
    (await page.evaluate(() => document.activeElement?.value)) === 'New piece' &&
    (await page.locator('#pieces-body tr').nth(1).textContent()).includes('—'));
  await page.keyboard.press('Escape');
  check('untagged piece card shows Add tags',
    (await page.locator('.piece-card .card-tags').first().textContent())?.includes('Add tags'));
  // 2. Typing in #day-names then clicking a button must not swallow the
  //    click (blur fired `change` -> full render -> button replaced).
  await openSettings(page);
  check('day names are one numbered field per day',
    (await page.locator('[data-day-name]').count()) === 8);
  await page.click('[data-action="day-name-preset"][data-preset="weekdays"]');
  check('weekday preset starts Monday and numbers the second week',
    (await page.locator('[data-day-name="0"]').inputValue()) === 'Mon' &&
    (await page.locator('[data-day-name="7"]').inputValue()) === 'Mon 2');
  await page.locator('[data-day-name="2"]').fill('');
  await page.locator('[data-day-name="2"]').dispatchEvent('change');
  check('an emptied day name falls back in place, later names do not shift',
    (await page.locator('[data-day-name="2"]').inputValue()) === 'Day 3' &&
    (await page.locator('[data-day-name="3"]').inputValue()) === 'Thu');
  await closeSettings(page);
  await page.click('[data-action="generate"]');
  await page.waitForSelector('.routine-table', { timeout: 5000 });
  check('day-names edit then Generate click is not swallowed',
    (await page.locator('.routine-table').count()) === 1);
  // 3. num-days 0 clamps to 1, not to the 8 default.
  await openSettings(page);
  await page.locator('#num-days').fill('0');
  await page.locator('#num-days').dispatchEvent('change');
  check('num-days 0 -> 1', (await page.locator('#num-days').inputValue()) === '1');
  await page.click('[data-action="cycle-step"][data-delta="1"]');
  check('cycle stepper resizes the day-name grid',
    (await page.locator('#num-days').inputValue()) === '2' &&
    (await page.locator('[data-day-name]').count()) === 2);
  await closeSettings(page);
  // 4. Dialog Close buttons work (inline onclick was blocked by the CSP).
  await page.click('[data-action="open-settings"]');
  await page.waitForSelector('#settings-dialog[open]');
  await page.locator('#settings-dialog [data-action="close-dialog"]').click();
  check('settings dialog Close button closes it',
    !(await page.locator('#settings-dialog').evaluate((d) => d.open)));
  // Settings: theme, language, and the demo's hidden delete zone.
  await page.click('.settings-gear');
  await page.waitForSelector('#settings-dialog[open]');
  await page.locator('[data-action="set-theme"][data-value="dark"]').click();
  await page.waitForTimeout(100);
  check('settings: Dark theme sets data-theme="dark"',
    (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark');
  await page.locator('[data-action="set-theme"][data-value="system"]').click();
  await page.waitForTimeout(100);
  check('settings: System theme clears data-theme',
    (await page.evaluate(() => document.documentElement.dataset.theme)) === undefined);
  await page.locator('[data-action="set-language"][data-value="fr"]').click();
  await page.waitForTimeout(200);
  check('settings: French translates the sidebar and Generate',
    (await page.locator('.programs h2').textContent()) === 'Programmes' &&
    (await page.locator('.row [data-action="generate"]').textContent()) === 'Générer la routine');
  await page.locator('[data-action="set-language"][data-value="en"]').click();
  await page.waitForTimeout(200);
  check('settings: back to English restores the labels',
    (await page.locator('.programs h2').textContent()) === 'Programs');
  check('settings: delete zone is hidden in demo mode',
    !(await page.locator('#settings-dialog .delete-zone').isVisible()));
  await page.locator('#settings-dialog [data-action="close-dialog"]').click();
  // Groups: cards (one piece per line, icon delete), and a picker with
  // search, a live selected count and Save gated on 2+ pieces. The
  // demo seed has no groups, so this creates one and removes it. The
  // flow above ends on the small test program — switch back to the
  // full program first (98 seed pieces + the one added above = 99).
  await page.click('#program-list [data-action="switch-program"]');
  await page.waitForFunction(() => document.querySelectorAll('#pieces-body tr').length === 99, null, { timeout: 10000 });
  await page.click('#groups-box [data-action="start-group"][data-kind="exclusion_groups"]');
  await page.waitForSelector('#group-draft:not([hidden])');
  await page.waitForTimeout(600); // the smooth scroll settles
  check('groups: opening the picker scrolls it into view and focuses search',
    await page.evaluate(() => {
      const r = document.querySelector('#group-draft').getBoundingClientRect();
      return r.top >= 0 && r.top < innerHeight && document.activeElement?.id === 'group-search';
    }));
  check('groups: picker lists every piece',
    (await page.locator('#group-draft [data-draft-piece]').count()) === 99);
  check('groups: Save is disabled until 2 pieces are picked',
    await page.locator('#group-draft [data-action="save-group"]').isDisabled() &&
    ((await page.locator('.group-selected-count').textContent()) || '') === 'Selected: 0');
  await page.locator('#group-search').fill('Casse-tête');
  await page.waitForTimeout(200);
  check('groups: picker search filters the list',
    (await page.locator('#group-draft [data-draft-piece]').count()) === 1);
  await page.locator('#group-draft [data-draft-piece]').check();
  await page.waitForTimeout(100);
  check('groups: the count follows the ticks and Save still waits for a second piece',
    ((await page.locator('.group-selected-count').textContent()) || '') === 'Selected: 1' &&
    await page.locator('#group-draft [data-action="save-group"]').isDisabled());
  await page.locator('#group-search').fill('zzz-no-match');
  await page.waitForTimeout(200);
  check('groups: a selected piece stays visible under a non-matching search',
    (await page.locator('#group-draft [data-draft-piece]').count()) === 1 &&
    await page.locator('#group-draft [data-draft-piece]').isChecked());
  await page.locator('#group-search').fill('');
  await page.waitForFunction(() => document.querySelectorAll('#group-draft [data-draft-piece]').length === 99, null, { timeout: 5000 }).catch(() => {});
  await page.locator('#group-draft .draft-piece', { hasText: "L'entraînement" })
    .locator('[data-draft-piece]').check();
  await page.waitForTimeout(100);
  check('groups: the second tick enables Save',
    ((await page.locator('.group-selected-count').textContent()) || '') === 'Selected: 2' &&
    !(await page.locator('#group-draft [data-action="save-group"]').isDisabled()));
  await page.evaluate(() => {
    const bar = document.querySelector('.group-draft-bar');
    window.scrollTo(0, window.scrollY + bar.getBoundingClientRect().top + 120);
  });
  await page.waitForTimeout(250);
  const stickTops = await page.evaluate(() => ({
    bar: document.querySelector('.group-draft-bar').getBoundingClientRect().top,
    title: document.querySelector('#group-draft h3').getBoundingClientRect().top,
  }));
  check('groups: the picker bar sticks while scrolling',
    stickTops.title < 0 && Math.abs(stickTops.bar) < 2, JSON.stringify(stickTops));
  await page.click('#group-draft [data-action="save-group"]');
  await page.waitForTimeout(300);
  check('groups: a saved group renders as a card, one piece per line',
    (await page.locator('#groups-box .group-card').count()) === 1 &&
    (await page.locator('#groups-box .group-card .group-piece').count()) === 2);
  check('groups: card pieces carry chips and titles, not a joined sentence',
    ((await page.locator('#groups-box .group-card').textContent()) || '').includes('[III. 1]') &&
    ((await page.locator('#groups-box .group-card').textContent()) || '').includes('Casse-tête') &&
    !((await page.locator('#groups-box .group-card').textContent()) || '').includes(' + '));
  check('groups: delete is an icon button in the card corner',
    (await page.locator('#groups-box .group-card [data-action="delete-group"] svg').count()) === 1);
  await page.click('#groups-box .group-card [data-action="delete-group"]');
  await page.waitForTimeout(300);
  check('groups: delete removes the card',
    (await page.locator('#groups-box .group-card').count()) === 0);

  // 5. Export of the default program ("Toutes les pièces") downloads
  //    under an ASCII name — Chrome falls back to "download" for
  //    non-ASCII blob filenames.
  await page.click('[data-action="switch-program"]');
  const dl = page.waitForEvent('download', { timeout: 5000 });
  await page.click('[data-action="export-json"]');
  check('export filename is ASCII-sanitised',
    (await dl).suggestedFilename() === 'Toutes_les_pieces.json');

  check('no console errors', consoleErrors.length === 0, consoleErrors.join(' | '));
  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));

  // ---- Mobile (390px): cards, not tables ----
  const mob = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const mobErrors = [];
  mob.on('pageerror', (e) => mobErrors.push(String(e)));
  await mob.goto(BASE, { waitUntil: 'networkidle' });
  await mob.waitForSelector('.piece-card', { timeout: 10000 });
  check('mobile: pieces table hidden, cards shown',
    !(await mob.locator('.pieces-table').isVisible()) && (await mob.locator('.piece-card').first().isVisible()));
  // Note: newPage() is a fresh browser context, so the mobile page reads
  // its own localStorage (the 98-piece seed), not the desktop page's.
  const cardCount = await mob.locator('.piece-card').count();
  const mobRows = await mob.locator('#pieces-body tr').count();
  check('mobile: one card per piece', cardCount === mobRows, `got ${cardCount} cards, ${mobRows} rows`);
  // View toggle (phone): Pieces edit vs Routine day view.
  check('mobile: view toggle visible', await mob.locator('.view-toggle').isVisible());
  check('mobile: Pieces view is the default (cards shown, routine hidden)',
    (await mob.locator('.piece-card').first().isVisible()) && !(await mob.locator('#routine-mobile').isVisible()));
  await mob.locator('[data-action="switch-view"][data-view="routine"]').click();
  await mob.waitForTimeout(200);
  check('mobile: Routine view hides the cards and shows the routine',
    !(await mob.locator('.piece-card').first().isVisible()) && (await mob.locator('#routine-mobile').isVisible()));
  check('mobile: Routine view with no routine yet shows the empty state',
    (await mob.locator('#routine-mobile').textContent())?.includes('No routine generated yet'));
  await mob.locator('[data-action="switch-view"][data-view="pieces"]').click();
  await mob.waitForTimeout(200);
  check('mobile: back to Pieces view shows the cards again',
    await mob.locator('.piece-card').first().isVisible());
  check('mobile: no horizontal page overflow',
    (await mob.evaluate(() => document.body.scrollWidth)) <= 391,
    `scrollWidth ${await mob.evaluate(() => document.body.scrollWidth)}`);
  check('mobile: sticky Generate bar visible',
    await mob.locator('.mobile-bar').isVisible());
  // Search narrows the cards.
  await mob.fill('#search-pieces', 'chop');
  await mob.waitForTimeout(200);
  const found = await mob.locator('.piece-card').count();
  check('mobile: search narrows cards', found > 0 && found < cardCount, `got ${found}`);
  await mob.fill('#search-pieces', '');
  await mob.waitForTimeout(200);
  // Card slider syncs to the (hidden) table slider.
  const cardSlider = mob.locator('.piece-card [data-piece-slider]').first();
  await cardSlider.fill('25');
  await mob.waitForTimeout(200);
  check('mobile: card slider updates its value',
    (await mob.locator('.piece-card .perc-val').first().textContent())?.trim() === '4 / 16'); // 25% of 16 days
  // Tap-to-edit on a card title (no double-click on touch).
  await mob.locator('.card-title').first().click();
  await mob.waitForSelector('.piece-card .inline-edit', { timeout: 5000 });
  await mob.locator('.piece-card .inline-edit').fill('Mobile edit test');
  await mob.keyboard.press('Enter');
  await mob.waitForTimeout(300);
  check('mobile: tap title edits it',
    (await mob.locator('.card-title').first().textContent())?.includes('Mobile edit test'));
  // Tap a card's tags to open the tags dialog (phone path: single tap).
  await mob.locator('.card-tags').first().click();
  await mob.waitForSelector('#tags-dialog[open]', { timeout: 5000 });
  const mobChipTags = () => mob.locator('#tags-chips [data-tag-remove]')
    .evaluateAll((els) => els.map((el) => el.dataset.tagRemove));
  const mobRemoved = await mob.locator('#tags-options .tag-option.selected').first().getAttribute('data-tag-toggle');
  await mob.locator('#tags-options .tag-option.selected').first().click();
  await mob.waitForTimeout(200);
  check('mobile: tags dialog toggles a tag off',
    !(await mobChipTags()).includes(mobRemoved));
  await mob.locator('#tags-dialog [data-action="close-dialog"]').click();
  await mob.waitForTimeout(200);
  check('mobile: Done closes the tags dialog', !(await mob.locator('#tags-dialog').evaluate((d) => d.open)));
  // Generate from the sticky bar, then day-by-day routine view.
  await mob.click('.mobile-bar [data-action="generate"]');
  await mob.waitForSelector('.day-list li', { timeout: 10000 });
  check('mobile: Generate auto-switches to the Routine view',
    (await mob.evaluate(() => document.body.classList.contains('mobile-view-routine'))) &&
    !(await mob.locator('.piece-card').first().isVisible()));
  const day1 = await mob.locator('.day-list li').count();
  check('mobile: day view lists one day of pieces', day1 > 0, `got ${day1}`);
  check('mobile: a 16-day chart lies down, one labelled row per day',
    await mob.evaluate(() => {
      const chart = document.querySelector('#tag-chart .tag-dist-chart');
      const labels = [...chart.querySelectorAll('.tag-dist-col-label')];
      return chart.classList.contains('horizontal') && labels.length === 16 &&
        labels.every((el) => el.scrollWidth <= el.clientWidth + 1);
    }));
  check('mobile: routine table hidden, day view shown',
    !(await mob.locator('.routine-table').isVisible()) && (await mob.locator('.routine-mobile').isVisible()));
  // Regression: with a late day selected, a fresh page load followed
  // by switching to the Routine view must show the strip scrolled to
  // the current day — not parked on days 1, 2, 3. (The render at load
  // happens while the day view is hidden, so the reveal has to run
  // on the view switch itself.)
  for (let i = 0; i < 10; i++) {
    await mob.locator('.day-nav > button').last().click();
    await mob.waitForTimeout(60);
  }
  check('mobile: next-day arrow reaches day 11',
    (await mob.evaluate(() => [...document.querySelectorAll('.day-chip')].findIndex((c) => c.classList.contains('active')))) === 10);
  await mob.waitForTimeout(2500); // let the selected day save
  await mob.reload({ waitUntil: 'networkidle' });
  await mob.waitForSelector('.piece-card', { timeout: 10000 });
  await mob.locator('[data-action="switch-view"][data-view="routine"]').click();
  await mob.waitForTimeout(200);
  check('mobile: after reload, Routine view opens on the current day chip',
    await mob.evaluate(() => {
      const strip = document.querySelector('#routine-mobile .day-chips');
      const chip = strip?.querySelector('.day-chip.active');
      if (!strip || !chip) return false;
      const sr = strip.getBoundingClientRect();
      const cr = chip.getBoundingClientRect();
      return cr.left >= sr.left - 1 && cr.right <= sr.right + 1;
    }));
  await mob.locator('.day-chip[data-day="1"]').click();
  await mob.waitForTimeout(200);
  check('mobile: switching to day 2 keeps a non-empty list',
    (await mob.locator('.day-list li').count()) > 0 &&
    (await mob.locator('.day-chip[data-day="1"].active').count()) === 1);
  // Tap a day-list item to mark it done (practice-session tracking).
  await mob.locator('.day-list li').first().click();
  await mob.waitForTimeout(200);
  check('mobile: tapping a day item marks it done',
    (await mob.locator('.day-list li.done').count()) === 1 &&
    (await mob.locator('.day-list li.done .day-tick').first().textContent())?.trim() === '✓');
  // The mark survives switching days (renderRoutine rebuilds from the set).
  await mob.locator('.day-chip[data-day="0"]').click();
  await mob.waitForTimeout(200);
  await mob.locator('.day-chip[data-day="1"]').click();
  await mob.waitForTimeout(200);
  check('mobile: done mark survives switching days',
    (await mob.locator('.day-list li.done').count()) === 1);
  await mob.locator('.day-list li.done').first().click();
  await mob.waitForTimeout(200);
  check('mobile: tapping a done item unmarks it',
    (await mob.locator('.day-list li.done').count()) === 0);
  // Untick all clears only the current day's done marks.
  check('mobile: no Untick all button when nothing is done',
    (await mob.locator('[data-action="routine-clear-done"]').count()) === 0);
  await mob.locator('.day-list li').nth(0).click(); // day 2: one item done
  await mob.waitForTimeout(200);
  await mob.locator('.day-chip[data-day="0"]').click(); // day 1
  await mob.waitForTimeout(200);
  await mob.locator('.day-list li').nth(0).click(); // day 1: one item done
  await mob.waitForTimeout(200);
  await mob.locator('.day-chip[data-day="1"]').click(); // back to day 2
  await mob.waitForTimeout(200);
  check('mobile: Untick all appears above and below the list when items are done',
    (await mob.locator('[data-action="routine-clear-done"]').count()) === 2);
  await mob.locator('[data-action="routine-clear-done"]').first().click();
  await mob.waitForTimeout(200);
  check('mobile: Untick all clears the current day',
    (await mob.locator('.day-list li.done').count()) === 0 &&
    (await mob.locator('[data-action="routine-clear-done"]').count()) === 0);
  await mob.locator('.day-chip[data-day="0"]').click();
  await mob.waitForTimeout(200);
  check('mobile: the other day keeps its done mark',
    (await mob.locator('.day-list li.done').count()) === 1);
  // ---- Gap mode: schedule by target gap, session from the play log ----
  await mob.locator('[data-action="switch-view"][data-view="pieces"]').click();
  await mob.waitForTimeout(200);
  await openSettings(mob);
  await mob.click('[data-action="set-schedule-mode"][data-value="gap"]');
  await mob.waitForTimeout(300);
  check('gap: switching modes shows gap inputs and hides the cycle settings',
    (await mob.locator('.piece-card [data-piece-gap]').first().isVisible()) &&
    (await mob.locator('#num-days').count()) === 0 &&
    (await mob.locator('#session-minutes').isVisible()) &&
    (await mob.locator('#freq-header').textContent()) === 'Gap' &&
    (await mob.locator('.mobile-bar [data-action="generate"]').textContent()) === "Generate today's session");
  await closeSettings(mob);
  // The first piece gets a 6-day gap (every 7 days); the rest stay daily.
  await mob.locator('.piece-card [data-piece-gap]').first().fill('6');
  await mob.locator('.piece-card [data-piece-gap]').first().blur();
  await mob.waitForTimeout(300);
  check('gap: gap input shows "every 7 days · never played"',
    (await mob.locator('.piece-card .gap-val').first().textContent())?.includes('every 7 days') &&
    (await mob.locator('.piece-card .gap-val').first().textContent())?.includes('never played'));
  // 120 min fits the whole program (~101 min of durations) — the point is
  // a fresh gap program sessions everything that is due today.
  await openSettings(mob);
  await mob.locator('#session-minutes').fill('120');
  await mob.locator('#session-minutes').blur();
  await closeSettings(mob);
  await mob.waitForTimeout(200);
  await mob.click('.mobile-bar [data-action="generate"]');
  await mob.waitForTimeout(400);
  const todayLabel = new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  check('gap: session is dated today with all 98 pieces',
    (await mob.locator('.day-chip.active').textContent()) === todayLabel &&
    (await mob.locator('.day-list li').count()) === 98);
  const firstTitle = await mob.locator('.day-list li .day-label').first().textContent();
  await mob.locator('.day-list li').first().click();
  await mob.waitForTimeout(300);
  check('gap: ticking writes the play to the log (persisted)',
    await mob.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.startsWith('practiae-gdrive:demo:v2.1.0:day:'));
      const log = JSON.parse(localStorage.getItem(key)).play_log;
      const d = new Date();
      const ds = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return log.length === 1 && log[0].date === ds;
    }));
  check('gap: Untick all is also above and below the session list',
    (await mob.locator('[data-action="routine-clear-done"]').count()) === 2);
  await mob.click('.mobile-bar [data-action="generate"]');
  await mob.waitForTimeout(400);
  check('gap: a ticked piece is not in the next session the same day',
    (await mob.locator('.day-list li').count()) === 97 &&
    (await mob.locator('.day-list li .day-label', { hasText: firstTitle }).count()) === 0);
  check('mobile: no page errors', mobErrors.length === 0, mobErrors.join(' | '));
  // ---- Delete my data (real app, not demo): confirm -> local copy gone,
  // back on the welcome page. Last check: it navigates away.
  const del = await browser.newPage();
  await del.goto(`${ROOT}app.html`, { waitUntil: 'networkidle' });
  await del.waitForSelector('#pieces-body tr', { timeout: 10000 });
  await del.click('.settings-gear');
  await del.waitForSelector('#settings-dialog[open]');
  check('delete: danger zone is visible in the real app',
    (await del.locator('#settings-dialog .delete-zone').isVisible()));
  await del.click('[data-action="delete-data"]');
  await del.waitForSelector('#ui-dialog[open]');
  await del.click('#ui-dialog-ok');
  await del.waitForURL('**/index.html', { timeout: 5000 });
  check('delete: data wiped and back on the welcome page',
    (await del.evaluate(() => localStorage.getItem('practiae-gdrive:v1') === null
      && localStorage.getItem('practiae-gdrive:v2.1.0:settings') === null
      && localStorage.getItem('practiae-gdrive:demo:v2.1.0:settings') === null
      && localStorage.getItem('practiae:mode') === null)) &&
    (await del.locator('.welcome-hero h1').textContent()) === 'Practiae');
} finally {
  await browser.close();
}

if (failures.length) { console.error(`\n${failures.length} check(s) failed`); process.exit(1); }
console.log('\nAll browser smoke checks passed');
