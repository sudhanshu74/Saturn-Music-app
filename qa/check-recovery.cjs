// Run against a local build with external Playwright. Intercept every request.
const pw = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tone } = require('../tools/playback-lab/mock.cjs');
const base = 'https://saturn.invalid';
const audio = tone(500000, 220);

async function check() {
  const browser = await pw.chromium.launch({ channel: 'chrome' });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const errors = [], requests = [];
    let fail = true, resumeChart;
    const stalled = new Promise(resolve => { resumeChart = resolve; });
    context.on('page', page => page.on('pageerror', e => errors.push(e.name)));
    await context.route('**/*', route => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      const headers = { 'Access-Control-Allow-Origin': base, 'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Headers': 'content-type,authorization', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (path.endsWith('.wav')) return route.fulfill({ body: audio, contentType: 'audio/wav', headers });
      if (path.startsWith('/api/')) {
        requests.push(path);
        if (path.endsWith('/trending') && fail) return stalled.then(() =>
          route.fulfill({ status: 400, json: { message: 'Fixture failure' }, headers }));
        const local = path.endsWith('/releases');
        let json = Array.from({ length: 9 }, (_, i) => ({
          _id: path + i, artist: 'Fixture', title: (local ? 'Original ' : 'Preview ') + i,
          preview: !local, audioUrl: base + '/' + i + '.wav', coverUrl: '/art/orbit.webp',
        }));
        if (path.endsWith('/playlists')) json = [];
        if (path.endsWith('/signup')) json = { challenge: 'synthetic', message: 'Check email' };
        if (path.endsWith('/verify')) {
          assert.ok(req.postDataJSON().otp.length === 6 && req.postDataJSON().challenge === 'synthetic');
          json = { message: 'Verified' };
        }
        if (path.endsWith('/login')) json = { user: { id: 'fixture', username: 'Listener', role: 'user' }, accessToken: 'synthetic' };
        return route.fulfill({ headers, json });
      }
      if (url.origin !== base) return route.abort();
      const file = 'frontend/dist' + (['/', '/auth', '/search'].includes(path) ? '/index.html' : path);
      return fs.existsSync(file) ? route.fulfill({ path: file }) : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const click = name => page.getByRole('button', { name, exact: true }).first().click();
    const start = Date.now();
    await page.goto(base);
    await page.waitForSelector('[aria-label="Artist Originals"] .song-card');
    console.log('First local cards ms', Date.now() - start);
    await page.waitForSelector('[aria-label="Trending Now"] .home-skeletons');
    resumeChart();
    const originals = requests.filter(p => p.endsWith('/releases')).length;
    fail = false;
    await click('Retry');
    await page.waitForSelector('[aria-label="Trending Now"] .song-card');
    assert.equal(requests.filter(p => p.endsWith('/releases')).length, originals);
    await page.locator('[aria-label="Trending Now"] .card-main').first().click();
    await page.waitForSelector('.master-play[aria-label="Pause"]');
    await click('Pause');
    await click('Shuffle');
    await click('Repeat track');
    await click('Next track');
    await click('Previous track');
    await page.locator('[aria-label="Artist Originals"] .card-main').first().click();
    await page.waitForSelector('.master-play[aria-label="Pause"]');
    for (const width of [1440,768,390]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        document.querySelectorAll('.saturn-home > section').length === 4));
    }
    await page.goto(base + '/search?q=Fixture');
    await page.waitForSelector('main .song-card');
    await page.waitForResponse(response => response.url().includes('/songs/search?')).catch(() => {
      assert.ok(requests.includes('/api/songs/search'));
    });
    await page.goto(base + '/auth?mode=signup');
    await page.fill('[name=username]', 'Listener');
    await page.fill('[name=email]', 'listener@example.invalid');
    await page.fill('#password', 'Fixture123!');
    await page.locator('form button.primary').click();
    await page.locator('.reset-digits input').first().fill('123456');
    await click('Verify account');
    await click('Continue to login');
    await page.fill('#password', 'Fixture123!');
    await page.locator('form button.primary').click();
    await page.waitForSelector('a[href="/daily"]');
    assert.ok(requests.includes('/api/playlists') && requests.includes('/api/songs/daily-mix'));
    const second = await context.newPage();
    await second.goto(base);
    await second.waitForSelector('a[href="/daily"]');
    await second.evaluate(() => { localStorage.removeItem('saturn_token'); localStorage.removeItem('saturn_user'); });
    await page.waitForSelector('a[href="/daily"]', { state: 'detached' });
    assert.ok(!requests.includes('/api/health'));
    assert.deepEqual(errors, []);
    console.log('Guest, retry, player, layouts, signup, logged-in home, cross-tab sign-out passed');
  } finally { await browser.close(); }
}
check().catch(err => { console.error(err.name, err.stack.split('\n').find(line => line.includes('check-recovery.cjs:'))); process.exitCode = 1; });
