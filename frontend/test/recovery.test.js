import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { api } from '../src/utils/api.js';

const flush = () => new Promise(setImmediate);
const read = (path = '/songs/trending', extra) => api(path, { auth: false, ...extra });
const reply = (status = 200, headers) => Response.json([], { status, headers });
let calls;
beforeEach(t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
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

for (const failure of [429, 502, 503, 504, 'network', 'html']) {
  test('only explicit Retry repeats a failed read after ' + failure, async t => {
    respond(t, () => {
      if (calls.length > 1) return reply();
      if (failure === 'network') throw new TypeError('offline');
      if (failure === 'html') return new Response('<html/>', { headers: { 'Content-Type': 'text/html' } });
      return reply(failure, { 'Retry-After': '60' });
    });
    await assert.rejects(read());
    t.mock.timers.tick(240000);
    assert.equal(calls.length, 1);
    await read();
    assert.deepEqual(calls, ['/api/songs/trending', '/api/songs/trending']);
  });
}

test('slow native read remains pending past the old deadline without blocking peers', async t => {
  let finish;
  respond(t, url => url.endsWith('/releases') ? new Promise(resolve => { finish = resolve; }) : reply());
  const slow = read('/releases');
  await read();
  t.mock.timers.tick(240000);
  finish(reply());
  await slow;
  assert.equal(calls.length, 2);
});

test('caller cancellation reaches the native fetch', async t => {
  const ctrl = new AbortController();
  respond(t, (_, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }));
  const request = read('/releases', { signal: ctrl.signal });
  ctrl.abort();
  await assert.rejects(request, { name: 'AbortError' });
  assert.equal(calls.length, 1);
});

test('cancelling one waiter does not cancel the shared session refresh', async t => {
  session(t);
  const ctrl = new AbortController();
  let finish;
  respond(t, (url, opts) => url.endsWith('/refresh') ? new Promise(resolve => { finish = resolve; }) :
    reply(opts.headers.Authorization === 'Bearer new' ? 200 : 401));
  const cancelled = read('/playlists', { auth: true, signal: ctrl.signal });
  const peer = read('/songs/daily-mix', { auth: true });
  await flush();
  ctrl.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  t.mock.timers.tick(240000);
  finish(Response.json({ accessToken: 'new', user: { id: 'a' } }));
  await peer;
  assert.equal(calls.filter(path => path.endsWith('/refresh')).length, 1);
  assert.equal(calls.filter(path => path.endsWith('/playlists')).length, 1);
});
