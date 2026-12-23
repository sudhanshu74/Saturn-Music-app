// Optional Playwright smoke check. Loopback only, no system trust changes.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const createLab = require('./mobile.cjs');

async function main() {
  const lab = createLab(process.argv[2], '127.0.0.1', '127.0.0.1', 0);
  let browser;
  try {
    await once(lab.start(), 'listening');
    browser = await chromium.launch({ channel: 'chrome', args: ['--ignore-certificate-errors'] });
    const context = await browser.newContext({ viewport: { width: 390, height: 820 } });
    async function pair() {
      const p = await context.newPage();
      p.setDefaultTimeout(6000);
      await p.goto('https://127.0.0.1:' + lab.server.address().port);
      await p.waitForFunction(() => !!navigator.serviceWorker.controller);
      await p.fill('#code', lab.code);
      await p.click('#pair');
      await p.waitForFunction(() => !document.querySelector('#panel').disabled);
      assert.ok(await p.evaluate(() => document.body.scrollWidth <= innerWidth));
      return p;
    }
    const p = await pair();
    const check = async (page, key, expected) => {
      await page.click('#clear');
      await page.click('#' + key);
      await page.waitForFunction(s => document.querySelector('#log').value.includes(s), expected);
    };
    for (const mode of ['control','worker','blob','native']) {
      await p.selectOption('#mode', mode);
      for (const track of ['1','2','3']) {
        await p.selectOption('#track', track);
        await check(p, 'play', 'startup');
        await check(p, 'forward', 'seeked');
        await check(p, 'back', 'seeked');
        await check(p, 'pause', 'pause ');
        await check(p, 'pause', 'playing ');
        console.log(mode, track, 'OK');
      }
      await check(p, 'next', 'startup');
      await check(p, 'prev', 'startup');
      if (mode !== 'control') {
        await check(p, 'copy', '403 · 0 B · PASS');
        await check(p, 'expire', '401 · 0 B · PASS');
        await check(p, 'renew', '206 · 2 B · PASS');
      }
    }
    const other = await pair();
    await other.selectOption('#mode', 'native');
    await check(other, 'renew', '206 · 2 B · PASS');
    await check(p, 'logout', '403 · 0 B · PASS');
    await check(other, 'probe', 'Access HTTP 403');
    assert.ok(!(await p.inputValue('#log')).includes(lab.code));
    console.log('Two-tab revocation OK');
  } finally {
    await browser?.close();
    lab.server.close();
    lab.server.closeAllConnections();
  }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
