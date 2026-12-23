// Run from the repo root with the temporary directory printed by fixtures.ps1.
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const pw = require('playwright');
const mock = require('./mock.cjs');
const read = file => readFileSync(join(process.argv[2], file));
const tls = { key: read('key.pem'), cert: read('cert.pem') };
const samples = {
  1: { data: mock.tone(500000, 330), mime: 'audio/wav' },
  2: { data: read('tone.mp3'), mime: 'audio/mpeg' },
  3: { data: read('tone.m4a'), mime: 'audio/mp4' },
};
for (const sample of Object.values(samples)) assert.ok(sample.data.length > 0 && sample.data.length < 2000000);

async function run(engine) {
  const state = await mock({ tls, samples });
  let browser;
  try {
    browser = await pw[engine].launch(engine === 'chromium' ? {
      channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required','--ignore-certificate-errors'],
    } : engine === 'firefox' ? { firefoxUserPrefs: { 'media.autoplay.default': 0 } } : {});
    if (engine === 'webkit') {
      // Isolate the Windows native loader from the self-signed HTTPS and worker paths.
      const plain = require('node:http').createServer((req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        const file = /^\/[123]$/.test(req.url) && samples[req.url.slice(1)];
        if (!file?.data) return res.end('<!doctype html><title>Control</title>');
        res.setHeader('Content-Type', file.mime);
        res.end(file.data);
      });
      await new Promise(resolve => plain.listen(0, '127.0.0.1', resolve));
      const control = await browser.newPage();
      try {
        await control.goto('http://127.0.0.1:' + plain.address().port);
        for (const key of ['1', '2', '3']) {
          const status = await control.evaluate(async key => {
            const a = new Audio('/' + key);
            try {
              await Promise.race([a.play(), new Promise((_, reject) =>
                setTimeout(() => reject(Error('timeout')), 4000))]);
              return 'ok';
            } catch (e) { return e.name; }
            finally { a.pause(); }
          }, key);
          console.log(engine, 'plain HTTP control', samples[key].mime, status);
        }
      } finally { await control.close(); plain.close(); }
    }
    const page = await browser.newPage({ ignoreHTTPSErrors: true });
    const token = state.session();
    await page.goto(state.origin);
    await page.evaluate(async t => {
      await Promise.race([lab.init(), new Promise((_, reject) => setTimeout(() => reject(Error('activation')), 6000))]);
      lab.login(t);
      const res = await fetch('/bind', { method: 'POST', headers: { Authorization: 'Bearer ' + t } });
      if (res.status !== 204 || document.cookie.includes('mock=')) throw Error('binding failed');
    }, token);
    const visitor = await browser.newPage({ ignoreHTTPSErrors: true });
    const path = state.origin + '/native/2/aaa';
    assert.equal((await visitor.request.get(path)).status(), 403);
    await visitor.close();
    for (const [track, mime] of [['1','audio/wav'],['2','audio/mpeg'],['3','audio/mp4'],['3','video/mp4']]) {
      samples[track].mime = mime;
      const range = await page.evaluate(async track => {
        lab.select(track);
        const r = await fetch('/protected/' + track, { headers: { Range: 'bytes=0-1' } });
        return [r.status, r.headers.get('Content-Type'), (await r.arrayBuffer()).byteLength];
      }, track);
      assert.deepEqual(range, [206, mime, 2]);
      if (engine === 'webkit') {
        const previous = state.transfers.length;
        const status = await page.evaluate(async track => {
          const control = new Audio('/control/' + track);
          try { await control.play(); return 'ok'; }
          catch (err) { return err.name; }
          finally { control.pause(); }
        }, track);
        console.log(engine, mime, 'public HTTPS control', status, state.transfers.length - previous);
      }
      for (const mode of ['worker','blob','cookie']) {
        const denied = state.denied || 0;
        const count = state.transfers.length;
        const outcome = await page.evaluate(async ([mode, track]) => {
          const start = performance.now();
          try {
            await Promise.race([lab.play(mode, track), new Promise((_, reject) =>
              setTimeout(() => reject(Error('timeout')), 6000))]);
            return Math.round(performance.now() - start);
          } catch (e) {
            if (e.name === 'NotSupportedError' && lab.audio.error?.code === 4) return 'unsupported';
            throw e;
          }
        }, [mode, track]);
        const rows = () => state.transfers.slice(count);
        const sent = () => rows().reduce((sum,r) => sum + r.sent, 0);
        const initial = sent();
        if (typeof outcome === 'number') {
          await page.evaluate(async () => {
            const a = lab.audio;
            a.pause();
            for (const target of [a.duration - 1, 0.25]) {
              await new Promise((resolve, reject) => {
                const timeout = setTimeout(() => reject(Error('seek timeout')), 5000);
                a.onseeked = () => {
                  clearTimeout(timeout);
                  if (Math.abs(a.currentTime - target) > 0.3) reject(Error('seek mismatch'));
                  else resolve();
                };
                a.currentTime = target;
              });
            }
            await a.play();
          });
        } else if (engine !== 'webkit' || process.platform !== 'win32') throw Error('unexpected unsupported codec');
        await page.evaluate(() => lab.stop());
        await page.waitForTimeout(100);
        console.log(engine, mime, samples[track].data.length, mode, outcome, initial, sent(), rows().length,
          rows().filter(r => r.range).length, 'denied', (state.denied || 0) - denied);
      }
    }
    state.sessions.delete(token);
    assert.equal((await page.request.get(path)).status(), 403);
    assert.equal(state.leaks, 0);
    console.log(engine, 'range MIME, visitor and revocation PASS');
  } finally { await browser?.close(); state.close(); }
}
Promise.all(['chromium','firefox','webkit'].map(engine => run(engine).catch(e => {
  console.error(engine, e.message.slice(0, 220)); process.exitCode = 1;
})));
