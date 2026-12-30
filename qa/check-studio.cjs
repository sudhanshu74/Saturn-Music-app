// Run from a local production build, like check-recovery.cjs. All traffic is intercepted.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { tone } = require('../tools/playback-lab/mock.cjs');
const base = 'https://saturn.invalid';
const audio = tone(100000, 220);
const preview = { _id: '123', title: 'Legacy', artist: 'Fixture',
  audioUrl: base + '/preview.wav', coverUrl: base + '/art/orbit.webp' };
const original = { ...preview, _id: 'a'.repeat(24), title: 'Original', audioUrl: '/api/releases/original/audio' };

function session(id, role, sid = id, version = 1) {
  const payload = Buffer.from(JSON.stringify({ id, role, sid, version })).toString('base64url');
  return { user: { id, username: id, role }, accessToken: 'fixture.' + payload + '.fixture' };
}

async function check(browser) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const errors = [];
  let releases = 0, writes = 0;
  const headers = { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Headers': 'content-type,authorization', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
  await context.route('**/*', route => {
    const req = route.request();
    const { origin, pathname } = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (pathname === '/preview.wav' || pathname === original.audioUrl) {
      return route.fulfill({ headers, body: audio, contentType: 'audio/wav' });
    }
    if (pathname.startsWith('/api/')) {
      if (pathname === '/api/releases') releases++;
      const json = pathname === '/api/playlists' ? [{ _id: 'mixed', name: 'Mixed', songs: [preview, original] }] : [];
      return route.fulfill({ headers, json });
    }
    if (origin !== base) return route.abort();
    if (pathname === '/other') return route.fulfill({ contentType: 'text/html', body: '<html></html>' });
    const path = req.isNavigationRequest() ? '/index.html' : pathname;
    return route.fulfill({ path: 'frontend/dist' + path });
  });
  const other = await context.newPage();
  await other.goto(base + '/other');
  const switchTo = data => other.evaluate(value => {
    if (!value) {
      localStorage.removeItem('saturn_token');
      localStorage.removeItem('saturn_user');
      return;
    }
    localStorage.setItem('saturn_user', JSON.stringify(value.user));
    localStorage.setItem('saturn_token', value.accessToken);
  }, data);
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => errors.push(error.name));
  const button = name => page.getByRole('button', { name, exact: true });
  const enable = button('Enable artist access');
  const upload = button('Upload track');
  const listener = session('First', 'user');
  const artist = session('First', 'artist');
  const mutation = /\/api\/(auth\/become-artist|releases)$/;
  let reply;
  await page.route(mutation, route => {
    if (route.request().method() !== 'POST') return route.fallback();
    writes++;
    return reply(route);
  });
  for (const upgrade of [true, false]) {
    const role = upgrade ? 'user' : 'artist';
    for (const mode of ['normal', 'logout', 'switch', 'new login', 'late error', 'renew']) {
      const initial = upgrade ? listener : artist;
      const succeeds = mode === 'normal' || mode === 'renew';
      await switchTo(initial);
      await page.goto(base + '/studio');
      const before = writes;
      let release;
      const pending = new Promise(resolve => { release = resolve; });
      reply = async route => {
        await pending;
        const json = mode === 'late error' ? { message: 'Old error' } : upgrade ? artist : original;
        await route.fulfill({ headers, status: mode === 'late error' ? 400 : 200, json });
      };
      const isWrite = req => req.method() === 'POST' && mutation.test(req.url());
      const sent = page.waitForRequest(isWrite);
      if (upgrade) await enable.click();
      else {
        await upload.click();
        await page.locator('input[name=audio]').setInputFiles({ name: 'Original.wav', mimeType: 'audio/wav', buffer: audio });
        await page.getByRole('checkbox').check();
        await button('Publish track').click();
      }
      await sent;
      let next = initial;
      if (mode === 'logout') next = null;
      if (mode === 'new login') next = session('First', role, 'replacement');
      if (mode === 'renew') next = session('First', role, 'First', 2);
      if (mode === 'switch' || mode === 'late error') next = session('Second', role);
      if (mode !== 'normal') await switchTo(next);
      if (!next) await page.getByText('Sign up as an artist').waitFor();
      else if (!succeeds) {
        await page.locator(upgrade ? '.studio-intro b' : '.studio-header .eyebrow')
          .filter({ hasText: next.user.username }).waitFor();
        if (upgrade) await page.waitForSelector('.studio-intro button:enabled');
        else await upload.click(); // The new artist's dialog must survive the previous upload.
      }
      const reads = releases;
      const received = page.waitForResponse(res => isWrite(res.request()));
      release();
      await (await received).finished();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      if (succeeds) {
        if (upgrade) await upload.waitFor();
        else {
          await button('Play Original').waitFor();
          await page.getByText('Published “Original” to Saturn').waitFor();
          assert.equal(await page.locator('dialog').count(), 0);
        }
      } else {
        assert.equal(releases, reads);
        assert.equal(await page.getByText(/Old error|Published “Original”/).count(), 0);
        assert.equal(await button('Play Original').count(), 0);
        if (next && !upgrade) assert.ok(await page.locator('dialog[open]').isVisible());
      }
      const expected = upgrade && succeeds ? artist : next;
      assert.ok(await page.evaluate(s => localStorage.getItem('saturn_token') === (s?.accessToken ?? null) &&
        JSON.parse(localStorage.getItem('saturn_user'))?.role === s?.user.role, expected));
      assert.equal(writes, before + 1);
      console.log(upgrade ? 'Upgrade' : 'Upload', mode, 'passed');
    }
  }
  await page.goto(base + '/playlist/mixed');
  for (const song of [preview, original]) {
    await button('Play ' + song.title).click();
    await page.waitForSelector('.master-play[aria-label="Pause"]');
    await button('Pause ' + song.title).waitFor();
    await page.locator('.master-play').click();
  }
  assert.deepEqual(errors, []);
  console.log('Legacy preview and artist-original playlist playback passed');
}

(async () => {
  const browser = await chromium.launch({ channel: 'chrome' });
  try { await check(browser); } finally { await browser.close(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
