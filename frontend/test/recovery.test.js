import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { api } from '../src/utils/api.js';

const flush = () => new Promise(setImmediate);
const read = (path = '/songs/trending', extra) => api(path, { auth: false, recover: true, ...extra });
const reply = (status = 200, headers) => Response.json([], { status, headers });
let calls;
beforeEach(t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  t.mock.method(Math, 'random', () => 0);
  calls = [];
});
function respond(t, send) {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    assert.notEqual(url, '/api/health');
    return send(url, options);
  });
}
test('direct success', async t => {
  respond(t, () => reply());
  await read();
  assert.equal(calls.length, 1);
});
for (const status of [429, 502, 503, 504, 'network']) {
  test('independent retry after ' + status + ' even with unreachable health', async t => {
    respond(t, url => {
      if (url.endsWith('health')) return reply(429);
      if (calls.length > 1) return reply();
      if (status === 'network') throw new TypeError('network');
      return reply(status);
    });
    const failed = read();
    await flush();
    await read('/releases');
    t.mock.timers.tick(1500);
    await failed;
    assert.deepEqual(calls, ['/api/songs/trending','/api/releases','/api/songs/trending']);
  });
}
test('Retry-After seconds and HTTP dates', async t => {
  respond(t, () => calls.length === 3 ? reply() : reply(429, {
    'Retry-After': calls.length === 1 ? '6' : new Date(Date.now() + 6000).toUTCString(),
  }));
  const task = read();
  for (const n of [1,2]) {
    await flush();
    t.mock.timers.tick(5999);
    assert.equal(calls.length, n);
    t.mock.timers.tick(1);
  }
  await task;
});
test('cancel during backoff', async t => {
  respond(t, () => reply(503));
  const ctrl = new AbortController();
  const task = read(undefined, { signal: ctrl.signal });
  await flush();
  ctrl.abort();
  await assert.rejects(task, { name: 'AbortError' });
  assert.equal(calls.length, 1);
});
test('deadline rejects excess delay and manual retry starts independently', async t => {
  respond(t, () => calls.length === 1 ? reply(429, { 'Retry-After': '360' }) : reply());
  await assert.rejects(read(), /too long/);
  await read();
  assert.equal(calls.length, 2);
});
test('finite attempt budget', async t => {
  respond(t, () => reply(503));
  const done = assert.rejects(read());
  for (const delay of [1500,4000,9000,16000,25000,32000,32000]) {
    await flush();
    t.mock.timers.tick(delay);
  }
  await done;
  assert.equal(calls.length, 8);
});
test('permanent failures and mutation failures do not enter backoff', async t => {
  respond(t, () => reply([400,401,403,503][calls.length-1]));
  for (let i=0; i<3; i++) await assert.rejects(read());
  await assert.rejects(read('/auth/signup', { method: 'POST' }));
  assert.equal(calls.length, 4);
});
function session(t) {
  const store = new Map([['saturn_token','old'],['saturn_user','{"id":"a"}']]);
  globalThis.localStorage = { getItem: k => store.get(k), setItem: (k,v) => store.set(k,v), removeItem: k => store.delete(k) };
  globalThis.window = new EventTarget();
  t.after(() => { delete globalThis.localStorage; delete globalThis.window; });
  return store;
}
test('one concurrent refresh', async t => {
  session(t);
  respond(t, (url, opts) => url.endsWith('/refresh') ?
    Response.json({ accessToken: 'new', user: { id: 'a' } }) :
    reply(opts.headers.Authorization === 'Bearer new' ? 200 : 401));
  await Promise.all(['/playlists','/songs/daily-mix'].map(path => read(path, { auth: true })));
  assert.equal(calls.filter(url => url.endsWith('/refresh')).length, 1);
});
test('account change rejects stale response', async t => {
  const store = session(t);
  respond(t, () => { store.set('saturn_user','{"id":"b"}'); return reply(); });
  await assert.rejects(read('/playlists', { auth: true }), /account changed/);
});
test('transient refresh failure preserves session', async t => {
  const store = session(t);
  respond(t, url => reply(url.endsWith('/refresh') ? 503 : 401));
  await assert.rejects(read('/playlists', { auth: true }), /could not refresh/);
  assert.equal(store.get('saturn_token'), 'old');
});

test('401 does not replay writes and expired tokens renew before a write', async t => {
  const store = session(t);
  respond(t, url => url.endsWith('/refresh') ?
    Response.json({ user: { id: 'a' }, accessToken: 'renewed' }) : reply(401));
  const write = () => read('/playlists', { auth: true, method: 'POST' });
  await assert.rejects(write());
  assert.deepEqual(calls, ['/api/playlists']);
  store.set('saturn_token', 'header.' + btoa('{"exp":0}') + '.fixture');
  await assert.rejects(write());
  assert.deepEqual(calls.slice(1), ['/api/auth/refresh', '/api/playlists']);
});

test('an HTML wake page does not end a JSON read', async t => {
  respond(t, () => calls.length === 1 ? new Response('<html/>', { headers: { 'Content-Type': 'text/html' } }) : reply());
  const result = read();
  await flush();
  t.mock.timers.tick(1500);
  assert.deepEqual(await result, []);
});

test('a refresh replay shares the same seven transient retries', async t => {
  session(t);
  respond(t, url => url.endsWith('/refresh') ?
    Response.json({ user: { id: 'a' }, accessToken: 'new' }) : reply(calls.length === 2 ? 401 : 503));
  const done = assert.rejects(read('/playlists', { auth: true }));
  for (const delay of [1500,4000,9000,16000,25000,32000,32000]) {
    await flush();
    t.mock.timers.tick(delay);
  }
  await done;
  assert.equal(calls.filter(url => url.endsWith('/playlists')).length, 9);
});

test('only a recognized session rejection clears the account', async t => {
  const store = session(t);
  const replies = [reply(403), reply(), Response.json({ message: 'Invalid session.' }, { status: 403 })];
  respond(t, url => url.endsWith('/refresh') ? replies.shift() : reply(401));
  for (let i = 0; i < 2; i++) {
    await assert.rejects(read('/playlists', { auth: true }), /could not refresh/);
    assert.equal(store.get('saturn_token'), 'old');
  }
  await assert.rejects(read('/playlists', { auth: true }), /expired/);
  assert.equal(store.has('saturn_token'), false);
});
