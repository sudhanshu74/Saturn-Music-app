const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');
const request = require('supertest');
Object.assign(process.env, {
  NODE_ENV: 'test', JWT_SECRET: randomUUID(), REFRESH_TOKEN_SECRET: randomUUID(),
  REDIS_URL: '', FRONTEND_URL: 'http://localhost:5173', BACKEND_URL: 'http://localhost:5000',
  SATURN_CDN_REDIRECTS: 'true', SATURN_CDN_EMERGENCY_STOP: 'false', CLOUDINARY_CLOUD_NAME: 'fixture',
});
const app = require('../app');
const Song = require('../models/Song');
const User = require('../models/User');
const media = require('../services/media');
const sessions = require('../services/sessions');
const createPlayback = require('../services/playbackAuthorization');
const id = () => new mongoose.Types.ObjectId();
const ledger = () => mongoose.connection.db.collection('media_delivery');
let db, time, redis, env, api, account, song, input;

before(async () => {
  db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(db.getUri('isolated_playback'));
  await Promise.all([Song.init(), User.init()]);
});
after(async () => { await mongoose.disconnect(); await db?.stop(); });

// Model the Redis GET and atomic compare-and-set contract with deterministic TTL.
class FakeRedis {
  isReady = true;
  rows = new Map();
  withAbortSignal(signal) { signal.throwIfAborted(); return this; }
  read(k) {
    const row = this.rows.get(k);
    return row?.expires > time ? row.value : null;
  }
  async get(k) { return this.read(k); }
  async eval(script, { keys: [key], arguments: [expected, value, ttl] }) {
    if ((this.read(key) ?? '') !== expected) return 0;
    this.rows.set(key, { value, expires: time + Number(ttl) });
    return 1;
  }
}

async function listener() {
  const _id = id();
  const user = await User.create({ _id, username: 'listener', password: randomUUID(), email: randomUUID() + '@example.test',
    isVerified: true });
  async function login() {
    const res = { set() { return this; }, cookie() {}, json(body) { this.token = body.accessToken; } };
    await sessions.login({ cookies: {} }, res, user);
    return res.token;
  }
  const token = await login(), second = await login();
  return { _id, token, second };
}

async function recording() {
  const _id = id(), checksum = 'a'.repeat(64);
  const publicId = 'saturn/audio/' + _id + '-' + checksum;
  return Song.create({ _id, owner: id(), title: 'Recording', artist: 'Artist',
    audioUrl: '/api/releases/' + _id + '/audio', coverUrl: '/art/orbit.webp',
    audioStorage: { provider: 'cloudinary', deliveryType: 'authenticated', publicId, checksum, bytes: 100,
      assetId: randomUUID(), version: 1, format: 'mp4', duration: 2,
      secureUrl: 'https://res.cloudinary.com/fixture/video/authenticated/v1/' + publicId + '.mp4' } });
}
beforeEach(async () => {
  await ledger().deleteOne({ _id: 'protected' });
  time = Date.now();
  env = { SATURN_PLAYBACK_ENABLED: 'true', SATURN_PLAYBACK_BYTES: '1000', SATURN_PLAYBACK_REQUESTS: '100' };
  redis = new FakeRedis();
  api = createPlayback({ redis, env, clock: () => time });
  account = await listener();
  song = await recording();
  input = { token: account.token, songId: String(song._id) };
});
const deny = promise => assert.rejects(promise, { message: 'Playback denied' });
async function grant() { return { ...input, ...await api.issue(input) }; }

test('permission alone, wrong account, wrong session, track or generation cannot authorize a stream', async () => {
  const p = await grant();
  for (const invalid of [{ token: undefined }, { token: (await listener()).token },
    { token: account.second }, { songId: String((await recording())._id) }, { permission: randomUUID() }]) {
    await deny(api.reserve({ ...p, ...invalid }));
  }
  const next = await api.renew(p);
  await deny(api.reserve(p));
  await deny(api.renew(p));
  const lease = await api.reserve({ ...input, ...next, start: 3, end: 22 });
  assert.equal(lease.bytes, 20);
  await lease.release();
  await grant();
  await deny(api.reserve({ ...input, ...next }));
});

test('permission expiry, revoked sessions and deleted songs fail closed', async () => {
  const p = await grant();
  time += 60000;
  await deny(api.reserve(p));
  await deny(api.renew(p));
  const q = await grant();
  await Song.deleteOne({ _id: song._id });
  await deny(api.issue(input));
  await deny(api.reserve(q));
  input.songId = String((await recording())._id);
  const active = await grant();
  await User.updateOne({ _id: account._id }, { $set: { refreshTokens: [] } });
  await deny(api.reserve(active));
  await deny(api.issue(input));
});

test('defaults, invalid budgets, emergency stop, Redis loss and ambiguous writes deny access', async () => {
  await deny(createPlayback({ redis, env: {} }).issue(input));
  const p = await grant();
  for (const key of ['SATURN_PLAYBACK_BYTES', 'SATURN_PLAYBACK_REQUESTS', 'SATURN_PLAYBACK_STOP']) {
    const old = env[key];
    env[key] = key.endsWith('STOP') ? 'true' : '0';
    await deny(api.reserve(p));
    env[key] = old;
  }
  redis.isReady = false;
  await deny(api.reserve(p));
  redis.isReady = true;
  redis.eval = async () => { throw Error('sensitive detail'); };
  await deny(api.reserve(p));
  assert.equal(await ledger().countDocuments(), 0);
});

test('stream concurrency survives permission rotation, release and abandoned lease expiration', async () => {
  const p = await grant();
  const results = await Promise.allSettled([1, 2, 3].map(() => api.reserve(p)));
  const ok = results.filter(r => r.status === 'fulfilled');
  assert.equal(ok.length, 2);
  const q = await grant();
  await deny(api.reserve(q));
  await ok[0].value.release();
  await api.reserve(q);
  time += 90001;
  assert.equal((await api.reserve(await grant())).bytes, 100);
});

test('different accounts race the global byte budget and Redis reset cannot restore it', async () => {
  env.SATURN_PLAYBACK_BYTES = '150';
  const other = { ...input, token: (await listener()).token };
  const p = await grant(), q = { ...other, ...await api.issue(other) };
  const results = await Promise.allSettled([api.reserve(p), api.reserve(q)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  redis.rows.clear();
  await deny(api.reserve(await grant()));
  const record = await ledger().findOne({});
  assert.equal(record.days[0].bytes, 100);
  assert.equal(record.days[0].requests, 1);
});

test('request cap counts HEAD and concurrent GET, rejects malformed ranges and expires old totals', async () => {
  env.SATURN_PLAYBACK_REQUESTS = '2';
  const p = await grant();
  for (const invalid of [{start:-1}, {end:100}, {start:4,end:3}, {start:0.5}]) await deny(api.reserve({ ...p, ...invalid }));
  const head = await api.reserve({ ...p, head:true });
  assert.equal(head.bytes, 0);
  await head.release();
  const results = await Promise.allSettled([api.reserve(p), api.reserve(p)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  await ledger().updateOne({}, { $inc: { 'days.0.day': -31 } });
  redis.rows.clear();
  assert.equal((await api.reserve(await grant())).bytes, 100);
  assert.equal((await ledger().findOne({})).days.length, 1);
});

test('protected recordings never redirect or publicly stream even when a GridFS copy exists', async () => {
  const file = id();
  await media.storeMedia(file, Buffer.alloc(100), 'audio/mp4', song._id);
  await Song.updateOne({ _id: song._id }, { audioFile: file });
  for (const method of ['get', 'head']) {
    const res = await request(app)[method](song.audioUrl).redirects(0).expect(404);
    assert.equal(res.headers.location, undefined);
  }
  const response = await request(app).get('/api/releases').expect(200);
  assert.ok(response.text.includes(song.audioUrl));
  assert.doesNotMatch(response.text, /cloudinary|audioStorage|secureUrl|assetId|checksum|s--/);
  assert.deepEqual(Object.keys(await api.issue(input)).sort(), ['expiresAt', 'permission']);
  await Song.updateOne({ _id: song._id }, { $unset: { audioStorage: 1 } });
  assert.equal((await api.reserve(await grant())).bytes, 100);
  await request(app).get(song.audioUrl).set('Range','bytes=0-1').expect(206);
});

test('account request and byte ceilings survive renewal, then reset after a minute', async () => {
  env.SATURN_PLAYBACK_BYTES_PER_MINUTE = '90';
  env.SATURN_PLAYBACK_REQUESTS_PER_MINUTE = '4';
  const p = await grant();
  const lease = await api.reserve({ ...p, end: 89 });
  await lease.release();
  const renewed = await api.renew(p);
  await deny(api.reserve({ ...input, ...renewed, end: 0 }));
  await api.reserve({ ...input, ...renewed, head: true });
  await deny(api.issue(input));
  time += 60001;
  assert.equal((await api.reserve({ ...await grant(), end: 89 })).bytes, 90);
});

test('account state loss during durable admission refuses the lease without refunding the debit', async () => {
  const p = await grant();
  const get = redis.get.bind(redis);
  let reads = 0;
  redis.get = async key => (++reads === 1 ? get(key) : null);
  await deny(api.reserve(p));
  assert.equal((await ledger().findOne({})).days[0].bytes, 100);
});

test('trusted meter reconciles downstream only, counts queued writes and settles once', async () => {
  const p = await grant();
  const lease = await api.reserve(p);
  lease.beginOrigin();
  const sink = { write() { return false; } };
  assert.equal(lease.write(sink, Buffer.alloc(24)), false);
  assert.throws(() => lease.write(sink, Buffer.alloc(77)));
  await Promise.all([lease.finish(), lease.finish()]);
  assert.throws(() => lease.write(sink, Buffer.alloc(1)));
  const record = await ledger().findOne({});
  assert.equal(record.days[0].bytes, 24);
  assert.equal(record.days[0].origin, 100);
  assert.equal(record.holds.length, 0);
  const cancelled = await api.reserve(p);
  await cancelled.finish();
  assert.throws(() => cancelled.beginOrigin());
  assert.equal((await ledger().findOne({})).days[0].origin, 100);
  env.SATURN_PLAYBACK_ORIGIN_BYTES = '199';
  await deny(api.reserve({ ...p, end: 1 }));
});

test('ambiguous and abandoned leases retain their full charges and expire without refunds', async () => {
  env.SATURN_PLAYBACK_LEASE_SECONDS = '1';
  const p = await grant();
  const lost = await api.reserve(p);
  await lost.release();
  assert.throws(() => lost.finish());
  const abandoned = await api.reserve(p);
  time += 1100;
  assert.equal(await abandoned.finish(), false);
  const next = await api.reserve(p);
  assert.notEqual(next.id, lost.id);
  const record = await ledger().findOne({});
  assert.equal(record.days[0].bytes, 300);
  assert.equal(record.days[0].origin, 300);
  assert.equal(record.holds.length, 1);
});

test('bounded tab generations share limits and session logout invalidates all tabs', async () => {
  const a = { ...input, tab: '1'.repeat(32) }, b = { ...input, tab: '2'.repeat(32) };
  await deny(api.issue(a));
  env.SATURN_PLAYBACK_TABS = '2';
  env.SATURN_PLAYBACK_BYTES_PER_MINUTE = '150';
  Object.assign(a, await api.issue(a));
  Object.assign(b, await api.issue(b));
  await deny(api.issue({ ...input, tab: '3'.repeat(32) }));
  await deny(api.reserve({ ...a, token: (await listener()).token }));
  await deny(api.reserve({ ...a, permission: b.permission }));
  await deny(api.reserve({ ...b, token: undefined }));
  const active = await api.reserve(a);
  await deny(api.reserve(b));
  await api.reserve({ ...b, end: 49 });
  await active.release();
  await sessions.logout({ cookies: {}, get: () => 'Bearer ' + input.token },
    { clearCookie() {}, json() {} });
  await deny(api.renew(a));
  await deny(api.renew(b));
});

test('independent settlement calls cannot debit the same hold twice', async () => {
  const { settle } = require('../services/deliveryBudget');
  await api.reserve(await grant());
  const [hold] = (await ledger().findOne({})).holds;
  const outcomes = await Promise.all([settle(time, hold, 18, 100), settle(time, hold, 18, 100)]);
  assert.equal(outcomes.filter(Boolean).length, 1);
  const [day] = (await ledger().findOne({})).days;
  assert.equal(day.bytes, 18);
  assert.equal(day.origin, 100);
});

function gatewayFixture(t, fetchOrigin) {
  const express = require('express');
  const origin = 'http://localhost:5173';
  Object.assign(env, {
    CLOUDINARY_CLOUD_NAME: 'fixture', CLOUDINARY_API_KEY: randomUUID(), CLOUDINARY_API_SECRET: randomUUID(),
    BACKEND_URL: 'http://127.0.0.1', SATURN_PLAYBACK_ORIGIN_BYTES: '500',
    SATURN_PLAYBACK_CAPACITY_JSON: JSON.stringify({ backend: 'http://127.0.0.1', cloud: 'fixture',
      noOverages: true, renderBytes: 10000000, cloudBytes: 10000000, verifiedAt: new Date().toISOString() }),
  });
  const server = express();
  const calls = [];
  server.use('/api/playback', require('../routes/playback')({ origins: [origin], env, redis,
    fetchOrigin: async (url, options) => {
      calls.push({ url, options });
      if (fetchOrigin) return fetchOrigin(options);
      const range = options.headers.Range;
      const [first,last] = range ? range.slice(6).split('-').map(Number) : [0,99];
      const body = Buffer.from(Array.from({ length: last - first + 1 }, (_, i) => i + first));
      return new Response(body, { status: range ? 206 : 200, headers: {
        'Content-Length': String(body.length), 'Content-Type': 'video/mp4',
        'Content-Range': 'bytes ' + first + '-' + last + '/100', Location: url, 'Set-Cookie': 'unsafe=1',
      } });
    } }));
  const base = '/api/playback/' + input.songId;
  const send = (method, permission, bearer = input.token) => {
    const req = request(server)[method](base + (method === 'post' ? '/grant' : '/audio')).set('Origin', origin);
    if (bearer) req.set('Authorization', 'Bearer ' + bearer);
    if (permission) req.set('X-Playback', permission);
    return req;
  };
  return { server, send, calls, issue: async () => (await send('post').expect(200)).body.permission };
}

test('gateway requires fresh scoped capacity, exact origin and independent session proof', async t => {
  const { send, issue, calls } = gatewayFixture(t);
  const permission = await issue();
  await send('get', permission, null).set('Cookie', 'jwt_refresh=invalid').expect(403);
  await send('get', permission, account.second).expect(403);
  await send('get', permission).set('Origin', 'https://example.test').expect(403);
  await send('get').expect(403);
  await send('get', permission).query({ token: 'ignored' }).expect(403);
  redis.isReady = false;
  await send('get', permission).expect(403);
  redis.isReady = true;
  env.SATURN_PLAYBACK_STOP = 'true';
  await send('get', permission).expect(403);
  env.SATURN_PLAYBACK_STOP = 'false';
  const report = JSON.parse(env.SATURN_PLAYBACK_CAPACITY_JSON);
  for (const change of [{ renderBytes: undefined, localBytes: 10000000 },
    { verifiedAt: new Date(0).toISOString() }, { cloud: 'other' },
    { noOverages: false }, { renderBytes: 0 }, { cloudBytes: 499 }]) {
    env.SATURN_PLAYBACK_CAPACITY_JSON = JSON.stringify({ ...report, ...change });
    await send('post').expect(403);
  }
  env.SATURN_PLAYBACK_ENABLED = 'false';
  await send('get', permission).expect(404);
  assert.equal(calls.length, 0);
});

test('gateway normalizes ranges, maps audio-only MP4, strips upstream headers and never redirects', async t => {
  const { send, issue, calls } = gatewayFixture(t);
  const permission = await issue();
  for (const range of ['bytes=100-', 'bytes=-0', 'bytes=9-1', 'bytes=0-1,5-6', 'items=1-2']) {
    await send('get', permission).set('Range', range).expect(416).expect('Content-Range', 'bytes */100');
  }
  await send('head', permission).expect(200).expect('Content-Length', '100');
  assert.equal(calls.length, 0);
  for (const [range, start, last] of [['bytes=0-1',0,1],['bytes=50-',50,99],['bytes=-5',95,99],
    ['bytes=95-999',95,99], [null,0,99]]) {
    const req = send('get', permission);
    if (range) req.set('Range', range);
    const result = await req.expect(range ? 206 : 200).expect('Content-Type', 'audio/mp4')
      .expect('Cache-Control', 'private, no-store').expect('Content-Length', String(last - start + 1));
    assert.doesNotMatch(JSON.stringify(result.headers), /s--|cloudinary|unsafe|location/i);
    const { url, options } = calls.at(-1);
    assert.match(url, /\/video\/authenticated\/s--/);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, undefined);
    if (range) assert.equal(options.headers.Range, 'bytes=' + start + '-' + last);
  }
  await send('get', permission).expect(403);
  const [day] = (await ledger().findOne({})).days;
  assert.equal(day.origin, 500);
  assert.equal(day.bytes, 162);
  assert.equal(day.requests, 6);
  await request(app).get('/api/health').expect(200);
});

test('gateway keeps the overlapping UTC day and enforces downstream limits before origin I/O', async t => {
  const { send, issue, calls } = gatewayFixture(t);
  env.SATURN_PLAYBACK_BYTES = '100';
  const p = await issue();
  await send('get', p).expect(200);
  await ledger().updateOne({}, { $inc: { 'days.0.day': -31 } });
  await send('get', p).expect(403);
  assert.equal(calls.length, 1);
});

test('gateway cancels invalid upstream responses, retaining origin debits', async t => {
  const { send, issue, calls } = gatewayFixture(t, () => new Response(Buffer.alloc(100), {
    headers: { 'Content-Type': 'video/mp4', 'Content-Length': '100' },
  }));
  await send('get', await issue()).set('Range','bytes=0-1').expect(502);
  assert.ok(calls[0].options.signal.aborted);
  const [day] = (await ledger().findOne({})).days;
  assert.equal(day.origin, 100);
  assert.equal(day.bytes, 0);
});

test('logout cancels an in-flight origin and rejects subsequent grants', async t => {
  const { send, issue, calls } = gatewayFixture(t, async ({ signal }) => {
    await User.updateOne({ _id: account._id }, { $set: { refreshTokens: [] } });
    await require('node:timers/promises').setTimeout(4000, null, { signal });
    throw Error('deadline');
  });
  const p = await issue();
  await send('get', p).timeout(3000).expect(502);
  assert.ok(calls[0].options.signal.aborted);
  await send('post').expect(403);
});

test('emergency stop interrupts a pending upstream request without exposing the origin', async t => {
  const { send, issue, calls } = gatewayFixture(t, async ({ signal }) => {
    env.SATURN_PLAYBACK_STOP = 'true';
    await require('node:timers/promises').setTimeout(4000, null, { signal });
  });
  const res = await send('get', await issue()).timeout(3000).expect(502);
  assert.equal(res.text, '');
  assert.equal(calls[0].options.signal.aborted, true);
  await send('post').expect(403);
});

test('client cancellation aborts origin and settles only metered downstream writes', { timeout: 6000 }, async t => {
  const http = require('node:http');
  const { once } = require('node:events');
  let cancelled;
  const aborted = new Promise(resolve => { cancelled = resolve; });
  const { issue, server } = gatewayFixture(t, async ({ signal }) => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(Buffer.alloc(8));
      signal.addEventListener('abort', () => { controller.error(Error('aborted')); cancelled(); });
    },
  }), { headers: { 'Content-Type': 'video/mp4', 'Content-Length': '100' } }));
  const listener = server.listen(0, '127.0.0.1');
  t.after(() => { listener.close(); listener.closeAllConnections(); });
  await once(listener, 'listening');
  const req = http.get('http://127.0.0.1:' + listener.address().port + '/api/playback/' + input.songId + '/audio',
    { headers: { Authorization: 'Bearer ' + input.token, Origin: 'http://localhost:5173', 'X-Playback': await issue() } });
  const [res] = await once(req, 'response');
  const [chunk] = await once(res, 'data');
  req.destroy();
  assert.equal(chunk.length, 8);
  await aborted;
  for (let i = 0; i < 100 && (await ledger().findOne({})).holds.length; i++) {
    await require('node:timers/promises').setTimeout(10);
  }
  const record = await ledger().findOne({});
  assert.equal(record.days[0].bytes, 8);
  assert.equal(record.days[0].origin, 100);
  assert.equal(record.holds.length, 0);
});

if (process.env.SATURN_BROWSER_TEST === '1') {
  test('cross-site worker playback with bearer proof and no media cookies', async () => {
    await require('../integration/browserPlayback.cjs')({ redis, song, account, env });
  });
}
