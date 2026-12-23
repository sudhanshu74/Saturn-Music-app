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
