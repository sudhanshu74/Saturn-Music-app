const assert = require('node:assert/strict');
const playwright = require('playwright');
const mock = require('./mock.cjs');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function run(engine) {
  const state = await mock();
  let browser;
  const log = (...args) => console.log(engine, ...args);
  try {
    browser = await playwright[engine].launch(engine === 'chromium'
      ? { channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'] }
      : engine === 'firefox' ? { firefoxUserPrefs: { 'media.autoplay.default': 0, 'media.autoplay.blocking_policy': 0 } } : {});
    log(browser.version());
    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const evaluate = (...args) => page.evaluate(...args);
    const token = state.session();
    async function init(p, key) {
      await p.goto(state.origin);
      await p.evaluate(() => Promise.race([lab.init(), new Promise((_, reject) =>
        setTimeout(() => reject(Error('activation timeout')), 5000))]));
      if (key) await p.evaluate(t => lab.login(t), key);
    }
    await init(page, token);
    const stop = async () => { await evaluate(() => lab.stop()); await wait(120); };
    const codecs = await evaluate(() => ['audio/wav','audio/mpeg','audio/mp4'].map(type => lab.audio.canPlayType(type)));
    log('codecs', codecs);
    const control = await evaluate(async () => {
      const a = new Audio('/codec-control.wav');
      try {
        await Promise.race([a.play(), new Promise((_, reject) => setTimeout(() => reject(Error('timeout')), 4000))]);
        return 'ok';
      } catch (err) { return [err.name, a.error?.code, a.error?.message]; }
      finally { a.pause(); }
    });
    log('unprotected WAV control', control);
    assert.equal(control, 'ok');
    for (const mode of ['worker','blob']) {
      // Windows WebKit may use a native loader outside Service Worker control.
      // Probe explicitly and report MEDIA_ERR_SRC_NOT_SUPPORTED separately.
      if (engine === 'webkit' && process.platform === 'win32') {
        const count = state.transfers.length;
        const result = await evaluate(async m => {
          try { await lab.play(m, '1'); return 'supported'; }
          catch (error) {
            if (error.name !== 'NotSupportedError' || lab.audio.error?.code !== 4) throw error;
            return 'UNSUPPORTED: native MEDIA_ERR_SRC_NOT_SUPPORTED';
          }
        }, mode);
        log(mode, result, 'protected transfers', state.transfers.length - count);
        await stop();
        if (result !== 'supported') continue;
      }
      const play = track => evaluate(async ([mode, track]) => {
        const heap = lab.memory(), start = performance.now();
        await Promise.race([lab.play(mode, track), new Promise((_, reject) =>
          setTimeout(() => reject(Error('play timeout')), 7500))]);
        return { ms: Math.round(performance.now() - start), heap: heap === null ? null : lab.memory() - heap };
      }, [mode, track]);
      try {
        for (const track of ['1','2','3']) {
          const bytes = state.bytes(), count = state.transfers.length, grants = state.grants, options = state.preflights;
          const metrics = await play(track);
          const atStart = state.bytes() - bytes;
          await wait(150);
          await stop();
          const rows = state.transfers.slice(count);
          log(mode, track, { ...metrics, atStart, skip: state.bytes() - bytes, requests: rows.length,
            grants: state.grants - grants, options: state.preflights - options, closed: rows.every(r => r.closed) });
          assert.ok(rows.length && rows.every(r => r.closed));
        }
        const base = state.transfers.length;
        await play('3');
        const old = state.transfers.length;
        await play('3');
        assert.equal(state.transfers.length, old);
        await evaluate(() => lab.audio.pause());
        assert.equal(await evaluate(() => lab.audio.paused), true);
        const before = state.bytes();
        const seek = position => evaluate(pos => new Promise((resolve, reject) => {
          const a = lab.audio;
          const timer = setTimeout(() => reject(Error('seek timeout')), 5000);
          a.addEventListener('seeked', () => { clearTimeout(timer); resolve(a.currentTime); }, { once: true });
          a.currentTime = pos < 0 ? a.duration + pos : pos;
        }), position);
        assert.ok(await seek(-1) > 20);
        assert.ok(await seek(0.3) < 1);
        await play('3');
        await stop();
        log(mode, 'seek bytes', state.bytes() - before, 'total transfer requests', state.transfers.length - base);
        await play('1');
        for (const [direction, expected] of [[1,'2'],[-1,'1'],['shuffle',null]]) {
          await evaluate(d => lab.skip(d), direction);
          const current = await evaluate(() => lab.current());
          if (expected) assert.equal(current, expected);
          else assert.notEqual(current, '1');
        }
        await play('1');
        for (const action of ['repeat','advance']) {
          const events = await evaluate(action => {
            lab.ended(action);
            return lab.stats.started;
          }, action);
          await seek(-0.20);
          await page.waitForFunction(([action, events]) => lab.stats.started > events &&
            lab.current() === (action === 'repeat' ? '1' : '2') && lab.audio.currentTime < 2,
          [action, events]);
        }
        await evaluate(() => lab.ended('stop'));
        await stop();
        log(mode, 'controls PASS');
        await play('1');
        const blank = await context.newPage();
        await blank.bringToFront();
        const beforeHide = await evaluate(() => [document.hidden, lab.audio.currentTime]);
        await wait(400);
        log(mode, 'hidden', beforeHide[0], 'progress', await evaluate(() => lab.audio.currentTime) - beforeHide[1]);
        await blank.close();
        await stop();
        const start = state.transfers.length;
        await evaluate(m => { lab.play(m, '3').catch(() => {}); }, mode);
        for (let n = 0; n < 100 && state.transfers.length === start; n++) await wait(20);
        await wait(60);
        await play('1');
        await wait(100);
        assert.equal(await evaluate(() => lab.current()), '1');
        assert.ok(state.transfers[start].closed && state.transfers[start].sent < 1999998);
        await stop();
        log(mode, 'rapid switch PASS');
        if (mode === 'blob') {
          assert.equal(await evaluate(() => lab.play('blob', '4').then(() => false, () => true)), true);
          await stop();
        }
        state.interrupt = true;
        await play('2').catch(() => {});
        await wait(160);
        await stop();
        assert.equal(state.interrupt, false);
        await play('2');
        await stop();
        log(mode, 'interruption + explicit retry PASS');
        // Force the grant to expire between issuance and the audio request.
        state.expireNext = true;
        const grants = state.grants;
        await play('1');
        assert.equal(state.grants - grants, 2);
        await stop();
        state.sessions.delete(token);
        const denied = await play('1').then(() => false, () => true);
        assert.ok(denied);
        await evaluate(() => lab.logout());
        assert.ok(await play('2').then(() => false, () => true));
        await stop();
        state.sessions.set(token, {});
        await evaluate(t => lab.login(t), token);
        const stats = await evaluate(() => lab.stats);
        assert.equal(stats.created, stats.revoked);
        log(mode, 'renew/revoke/logout PASS', stats);
      } catch (error) {
        process.exitCode = 1;
        log(mode, 'FAIL', error.message.slice(0, 170));
      } finally { state.expireNext = false; await stop(); }
    }
    await init(page, token);
    const probe = (p, path, range) => p.evaluate(async ([path, range]) => {
      const res = await fetch(path, { headers: range ? { Range: range } : {} });
      return [res.status, res.headers.get('Content-Range'), (await res.arrayBuffer()).byteLength];
    }, [path, range]);
    const path = '/protected/1';
    assert.equal((await probe(page, path))[0], 403);
    await evaluate(() => lab.select('1'));
    assert.deepEqual(await probe(page, path), [200, null, 500000]);
    assert.deepEqual(await probe(page, path, 'bytes=12-35'), [206, 'bytes 12-35/500000', 24]);
    assert.deepEqual(await probe(page, path, 'bytes=500000-'), [416, 'bytes */500000', 0]);
    const count = state.transfers.length;
    for (const bad of ['/protected/4','/protected/1?anything','/other/1','/protected/1/extra']) {
      assert.equal((await probe(page, bad))[0], 404);
    }
    assert.equal(state.transfers.length, count);
    const other = await context.newPage();
    await init(other);
    assert.equal((await probe(other, path))[0], 403);
    const secondToken = state.session();
    await other.evaluate(t => { lab.login(t); lab.select('2'); }, secondToken);
    assert.deepEqual(await probe(other, '/protected/2', 'bytes=0-3'), [206, 'bytes 0-3/1000000', 4]);
    assert.equal((await probe(page, path, 'bytes=1-2'))[0], 206);
    const visitor = await browser.newPage();
    await init(visitor);
    assert.equal((await probe(visitor, path))[0], 403);
    const grant = state.sessions.get(token).grant;
    const direct = () => visitor.evaluate(async ([url, id]) => (await fetch(url + '/audio/1',
      { headers: { 'X-Playback': id }, credentials: 'omit' })).status, [state.gateway, grant]);
    assert.equal(await direct(), 403);
    await visitor.close();
    await other.close();
    log('HTTP 200/206/416, scope, independent proof and tab isolation PASS');
    if (engine === 'chromium') {
      const cdp = await context.newCDPSession(page);
      await cdp.send('ServiceWorker.enable');
      await cdp.send('ServiceWorker.stopAllWorkers');
      await wait(350);
      assert.equal((await probe(page, path, 'bytes=0-7'))[0], 206);
      log('worker stop + recovery PASS');
    }
    state.sessions.delete(token);
    assert.equal((await probe(page, path))[0], 403);
    await page.reload();
    await evaluate(() => lab.init());
    assert.equal((await probe(page, path))[0], 403);
    await evaluate(t => { lab.login(t); lab.select('1'); }, state.session());
    assert.equal((await probe(page, path, 'bytes=1-2'))[0], 206);
    const storage = await evaluate(async () => [localStorage.length, (await caches.keys()).length,
      indexedDB.databases ? (await indexedDB.databases()).length : null]);
    assert.equal(state.leaks, 0);
    assert.ok(storage.every(n => n === 0 || n === null));
    assert.equal(await evaluate(() => lab.stats.created === lab.stats.revoked), true);
    log('revocation, reload + recovery PASS, storage counts', storage);
  } finally { await browser?.close(); state.close(); }
}

const engines = process.argv.slice(2);
Promise.all((engines.length ? engines : ['chromium','firefox','webkit']).map(engine => run(engine).catch(error => {
  console.error(engine, error.message.slice(0, 250));
  process.exitCode = 1;
})));
