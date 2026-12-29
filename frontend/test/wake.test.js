import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import https from 'node:https';

const origin = 'https://fixture.vercel.app';
const proof = { origin, 'sec-fetch-site': 'same-origin', 'x-saturn-wake': '1' };
const json = { 'content-type': 'application/json; charset=utf-8' };
const ok = '{"status":"ok"}';
const flush = () => new Promise(setImmediate);
let handler, calls, respond;

beforeEach(async t => {
  const previous = process.env;
  process.env = { ...previous, VERCEL_ENV: 'preview', VERCEL_URL: new URL(origin).host };
  t.after(() => { process.env = previous; });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  t.mock.method(console, 'info', () => {});
  calls = [];
  // Each test simulates a fresh Preview instance. Never open a network socket.
  handler = (await import('../api/wake.js?case=' + encodeURIComponent(t.name))).default;
  t.mock.method(https, 'get', (url, options, callback) => {
    calls.push({ url, options });
    const req = new EventEmitter();
    const res = new PassThrough();
    let received = false;
    options.signal.addEventListener('abort', () => {
      if (received) res.destroy(options.signal.reason);
      else req.emit('error', options.signal.reason);
    });
    respond = ({ status = 200, headers = json, body = ok, network = false, stall = false } = {}) => {
      if (network) return req.emit('error', new Error('private network detail'));
      received = true;
      callback(Object.assign(res, { statusCode: status, headers }));
      if (!stall) res.end(body);
    };
    return req;
  });
});

function submit(headers = {}, method = 'POST', path = '/api/wake') {
  return handler.fetch(new Request(origin + path, { method, headers: {
    ...proof, cookie: 'synthetic', authorization: 'synthetic', ...headers,
  } }));
}

async function check(response, status, count = 1) {
  assert.equal(calls.length, count);
  for (const { url, options } of calls) {
    assert.equal(url, 'https://saturn-music-app.onrender.com/api/health');
    assert.deepEqual(options.headers, { Accept: 'application/json' });
    assert.equal(options.agent, false);
  }
  assert.equal(response.status, status);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.equal(response.headers.get('location'), null);
  assert.equal(response.headers.get('access-control-allow-origin'), null);
  assert.deepEqual(await response.json(), { ready: status === 200 });
}

for (const [name, scenario, status] of [
  ['immediate readiness', {}, 200],
  ['hibernate rate limit', { status: 429, headers: { 'x-render-routing': 'hibernate-rate-limited' } }, 503],
  ['challenge despite success status and body', { headers: { ...json, 'cf-mitigated': 'challenge' } }, 503],
  ['HTML wake page', { headers: { 'content-type': 'text/html' }, body: '<html>starting</html>' }, 503],
  ['misleading content type', { headers: { 'content-type': 'text/html' } }, 503],
  ['malformed JSON', { body: '{' }, 503],
  ['invalid encoding', { body: Buffer.from([255]) }, 503],
  ['starting JSON', { body: '{"status":"starting"}' }, 503],
  ['oversized body', { body: ok + ' '.repeat(4096) }, 503],
  ['redirect refused', { status: 302, headers: { location: 'https://other.invalid' } }, 503],
  ['non-200 successful status', { status: 201 }, 503],
  ['server error', { status: 503 }, 503],
  ['network failure', { network: true }, 503],
]) {
  test('one GET for ' + name, async t => {
    const result = submit();
    respond(scenario);
    await check(await result, status);
    t.mock.timers.tick(300000);
    assert.equal(calls.length, 1);
  });
}

test('90 second startup, concurrent duplicate and cooldown', async t => {
  const result = submit();
  t.mock.timers.tick(90000);
  await check(await submit(), 429);
  assert.equal(calls[0].options.signal.aborted, false);
  respond();
  await check(await result, 200);
  t.mock.timers.tick(59999);
  await check(await submit(), 429);
  t.mock.timers.tick(1);
  const second = submit();
  respond();
  await check(await second, 200, 2);
});

for (const stall of ['headers', 'body']) {
  test('one GET and total deadline for stalled ' + stall, async t => {
    const result = submit();
    if (stall === 'body') respond({ stall: true });
    await flush();
    t.mock.timers.tick(109999);
    assert.equal(calls[0].options.signal.aborted, false);
    t.mock.timers.tick(1);
    await check(await result, 504);
    assert.equal(calls[0].options.signal.aborted, true);
  });
}

test('production, cross-site, unsolicited, prefetch and URL overrides make zero GETs', async () => {
  for (const method of ['GET', 'HEAD', 'OPTIONS']) await check(await submit({}, method), 405, 0);
  for (const headers of [
    { origin: 'https://other.invalid' }, { 'sec-fetch-site': 'cross-site' },
    { 'x-saturn-wake': '' }, { purpose: 'prefetch' }, { 'sec-purpose': 'prefetch' },
  ]) await check(await submit(headers), 403, 0);
  await check(await submit({}, 'POST', '/api/wake?url=https://other.invalid'), 403, 0);
  process.env.VERCEL_URL = 'different.vercel.app';
  await check(await submit(), 404, 0);
  process.env.VERCEL_URL = new URL(origin).host;
  process.env.VERCEL_ENV = 'production';
  await check(await submit(), 404, 0);
});
