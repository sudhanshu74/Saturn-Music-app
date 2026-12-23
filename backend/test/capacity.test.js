const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const request = require('supertest');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

Object.assign(process.env, {
  NODE_ENV: 'test', REDIS_URL: '', JWT_SECRET: randomUUID(), REFRESH_TOKEN_SECRET: randomUUID(),
  FRONTEND_URL: 'http://localhost:5173', BACKEND_URL: 'http://localhost:5000',
  SATURN_MEDIA_UPLOAD_MODE: 'gridfs',
});
const app = require('../app');
const Song = require('../models/Song');
const User = require('../models/User');
const ArtistMedia = require('../models/ArtistMedia');
const capacity = require('../services/mediaCapacity');
const runtime = require('../services/mediaRuntime');
const operations = require('../services/mediaOperations');
const media = require('../services/media');
const cloudinary = require('../services/cloudinary');
const { TIMEOUT } = require('../services/providerRequest');
const { CapacityError } = capacity;

const id = () => new mongoose.Types.ObjectId();
const endpoint = 'https://ik.imagekit.io/fixture';
const cloudName = 'fixture';
const day = 86_400_000;
const wav = Buffer.alloc(16044);
Buffer.from('52494646a43e000057415645666d74201000000001000100401f0000803e00000200100064617461803e0000', 'hex').copy(wav);
const track = { artist: 'Fixture', title: 'Local test', duration: 1 };
let db;
before(async () => {
  db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(db.getUri('capacity_test'));
  await Promise.all([Song.init(), ArtistMedia.init(), User.init()]);
});
after(async () => {
  await mongoose.disconnect();
  await db?.stop();
});
beforeEach(async () => {
  delete process.env.SATURN_MEDIA_MAX_BYTES;
  Object.assign(process.env, { CLOUDINARY_CLOUD_NAME: cloudName, IMAGEKIT_URL_ENDPOINT: endpoint,
    SATURN_CDN_EMERGENCY_STOP: 'false', SATURN_CDN_REDIRECTS: 'false' });
  // Only the disposable replica set created above.
  await mongoose.connection.db.collection('media_capacity').deleteOne({ _id: 'admission' });
  await Song.deleteMany({});
  await ArtistMedia.deleteMany({});
});

function usage(credits = 0, now = Date.now()) {
  const date = new Date(now).toISOString().slice(0, 10);
  const empty = { usage: 0, credits_usage: 0 };
  return { plan: 'Free', date_requested: date + 'T00:00:00Z', last_updated: date,
    credits: { usage: credits, limit: 25, used_percent: credits * 4 },
    storage: empty, bandwidth: empty, transformations: empty };
}
const checkpoint = (overrides = {}) => JSON.stringify({ endpoint, plan: 'Forever Free',
  verifiedAt: new Date().toISOString(), storageBytes: 0, storageLimitBytes: 3e9,
  bandwidthBytes: 0, bandwidthLimitBytes: 20e9, ...overrides });
function providers(report = async () => usage(), json = checkpoint()) {
  return { audio: {}, cover: {}, verify: capacity.verifier({ usage: report, cloudName, endpoint, checkpoint: json }) };
}
const reserve = (adapters, audio = wav.length, cover = 0, artist = id()) =>
  operations.reserve(artist, !!cover, adapters, undefined, { audio, cover });

test('Cloudinary requests current usage and counts storage, transfer and transformations together', async () => {
  const adapter = cloudinary({ cloudName, apiKey: randomUUID(), apiSecret: randomUUID() }, {
    api: { usage(options) {
      assert.equal(options.cloud_name, cloudName);
      assert.equal(options.timeout, TIMEOUT);
      assert.equal(options.date, undefined);
      return { ...usage(17.5), storage: { usage: 1e9, credits_usage: 1 },
        bandwidth: { usage: 16e9, credits_usage: 16 }, transformations: { usage: 500, credits_usage: 0.5 } };
    } },
  });
  const cloud = capacity.cloudReport(await adapter.usage(), Date.now());
  assert.equal(cloud.credits, 17.5);
  await assert.rejects(reserve(providers(adapter.usage)), CapacityError);
});

test('unknown plans, missing counters, conflicting and stale Cloudinary periods fail closed', () => {
  const now = Date.parse('2026-10-14T12:00:00Z');
  const report = usage(1, now);
  for (const invalid of [{ plan: 'Plus' }, { plan: undefined }, { credits: {} },
    { credits: { usage: 1, limit: 26, used_percent: 4 } }, { credits: { usage: 1, limit: 25, used_percent: 0 } },
    { transformations: null }, { bandwidth: { usage: -1, credits_usage: 1 } },
    { storage: { usage: 0, credits_usage: 2 } }, { date_requested: '2026-10-13T00:00:00Z' },
    { last_updated: '2026-10-12' }, { last_updated: '2026-10-15' }, { last_updated: null }]) {
    assert.throws(() => capacity.cloudReport({ ...report, ...invalid }, now), CapacityError);
  }
  assert.equal(capacity.cloudReport({ ...report, last_updated: '2026-10-13' }, now).credits, 1);
});

test('ImageKit checkpoint is endpoint-bound, complete, non-future and strictly younger than seven days', () => {
  const now = Date.now();
  const stamp = offset => new Date(now + offset).toISOString();
  for (const invalid of [undefined, '', '{', '{}', checkpoint({ endpoint: endpoint + 'x' }),
    checkpoint({ verifiedAt: stamp(-7 * day) }), checkpoint({ verifiedAt: stamp(1) }),
    checkpoint({ plan: 'Pro' }), checkpoint({ bandwidthBytes: '0' }), checkpoint({ storageLimitBytes: 3e9 + 1 }),
    checkpoint({ storageBytes: -1 }), checkpoint({ bandwidthLimitBytes: 0 })]) {
    assert.throws(() => capacity.imageReport(invalid, endpoint, now), CapacityError);
  }
  assert.equal(capacity.imageReport(checkpoint({ verifiedAt: stamp(1 - 7 * day) }), endpoint, now).expires, now + 1);
});

test('exact 60, 70 and 80 percent boundaries apply to the strictest dimension', () => {
  const empty = { audio: 0, grid: 0, cover: 0 };
  for (const used of [59, 60, 69, 70, 79, 80]) {
    const expected = { warning: used >= 60, uploads: used < 70, discretionary: used < 80 };
    assert.deepEqual(capacity.policy({ ...empty, grid: used }, 100), expected);
    assert.deepEqual(capacity.policy({ ...empty, audio: 50, cover: used - 50 }, 100), expected);
    const image = capacity.imageReport(checkpoint(), endpoint, Date.now() + 10);
    const cloud = { credits: 0, limit: 25 };
    assert.deepEqual(capacity.policy(empty, 100, { cloud: { ...cloud, credits: used / 4 }, image }), expected);
    assert.deepEqual(capacity.policy(empty, 100, { cloud, image: { ...image, bandwidthBytes: used * 2e8 } }), expected);
  }
  assert.equal(capacity.ceiling(), 268435456);
  assert.equal(capacity.ceiling('1234'), 1234);
  for (const bad of ['0', '-1', '1.5', '268435457', '', '1e7']) assert.throws(() => capacity.ceiling(bad), CapacityError);
});

test('usage refresh is shared, expires, and provider failures are throttled without serving stale readings', async () => {
  let calls = 0, now = Date.now();
  const verify = capacity.verifier({ endpoint, cloudName, now: () => now, checkpoint: checkpoint({ verifiedAt: new Date(now).toISOString() }),
    usage: async () => { if (++calls > 1) throw new Error('private'); return usage(0, now); } });
  const check = () => capacity.prepare({ audio: {}, verify });
  await Promise.all(Array.from({ length: 8 }, check));
  await check();
  assert.equal(calls, 1);
  now += 300_000;
  await assert.rejects(check(), CapacityError);
  await assert.rejects(check(), CapacityError);
  assert.equal(calls, 2);
});

test('a cached worker and regressing reports cannot undo a higher reading', async () => {
  const json = checkpoint();
  const old = providers(async () => usage(), json);
  await capacity.prepare(old);
  await assert.rejects(reserve(providers(async () => usage(20), json)), CapacityError);
  await assert.rejects(reserve(old), CapacityError);
  await assert.rejects(reserve(providers(async () => usage(), json)), CapacityError);
  await assert.rejects(reserve(providers(async () => usage(20), checkpoint({ verifiedAt: new Date(0).toISOString() }))), CapacityError);
});

test('different artists compete for the same final space including incoming artwork', async () => {
  process.env.SATURN_MEDIA_MAX_BYTES = '50000';
  const adapters = providers();
  const results = await Promise.allSettled(Array.from({ length: 4 }, () => reserve(adapters, 16044, 1500)));
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal(results.filter(item => item.reason instanceof CapacityError).length, 3);
  assert.equal(await ArtistMedia.countDocuments({ 'operations.state': 'reserved' }), 1);
});

test('provider-specific headroom counts unreported bytes and does not invent bandwidth consumption', async () => {
  const adapters = providers(async () => usage(17.49998),
    checkpoint({ storageBytes: 2.1e9 - 100, bandwidthBytes: 14e9 - 1 }));
  assert.ok(await reserve(adapters, 10000, 99));
  await assert.rejects(reserve(adapters, 1, 1), CapacityError);
  await assert.rejects(reserve(adapters, 10000), CapacityError);
  assert.ok(await reserve(adapters, 9999));
});

test('bounded pending work fails closed without discarding unresolved records', async () => {
  const owner = id();
  await ArtistMedia.create({ _id: owner, operations: Array.from({ length: 256 },
    () => ({ _id: id(), state: 'cleanup', reservedAudio: 1 })) });
  await assert.rejects(reserve(providers()), CapacityError);
  assert.equal((await ArtistMedia.findById(owner)).operations.length, 256);
});

function fixture() {
  const assets = new Map();
  const audio = {
    usage: async () => usage(),
    prepare: async () => ({ data: wav, meta: { provider: 'cloudinary', bytes: wav.length,
      format: 'wav', duration: 1, checksum: 'a'.repeat(64) } }),
    identify: (song, meta) => ({ ...meta, publicId: 'saturn/audio/' + song + '-' + meta.checksum }),
    async upload(data, intent) {
      const asset = { ...intent, assetId: randomUUID(),
        secureUrl: 'https://res.cloudinary.com/fixture/video/upload/v1/' + intent.publicId + '.wav' };
      assets.set(intent.publicId, asset);
      return asset;
    },
    lookup: async asset => assets.get(asset.publicId) || null,
    remove: async asset => assets.delete(asset.publicId),
  };
  const env = { CLOUDINARY_CLOUD_NAME: cloudName, IMAGEKIT_URL_ENDPOINT: endpoint,
    IMAGEKIT_CAPACITY_JSON: checkpoint(), SATURN_MEDIA_UPLOAD_MODE: 'cloud', SATURN_PROTECTED_UPLOADS: 'true' };
  const uploads = runtime.createRuntime(env, { cloudinary: () => audio, imagekit: () => ({}) });
  const owner = id();
  const send = () => operations.upload(owner, track, {}, null, uploads());
  return { env, uploads, owner, assets, audio, send };
}

test('commit transfers the reservation, failed delete keeps the charge, verified cleanup frees it', async t => {
  const { send, owner, assets, audio, uploads } = fixture();
  process.env.SATURN_MEDIA_MAX_BYTES = '30000';
  const song = await send();
  assert.equal(song.coverUrl, '/art/orbit.webp');
  assert.equal(song.audioStorage, undefined);
  assert.equal((await ArtistMedia.findById(owner)).operations.length, 0);
  await assert.rejects(reserve(uploads()), CapacityError);
  const failed = t.mock.method(audio, 'remove', async () => { throw Error('offline'); });
  await operations.unpublish(owner, song._id, uploads());
  assert.equal(assets.size, 1);
  await assert.rejects(reserve(uploads()), CapacityError);
  failed.mock.restore();
  assert.ok(await reserve(uploads(), wav.length, 0, owner));
  assert.equal(assets.size, 0);
});

test('a missing response and no visible asset retain the charge until the late write is reconciled', async () => {
  const { send, owner, audio, uploads } = fixture();
  process.env.SATURN_MEDIA_MAX_BYTES = '30000';
  const original = audio.upload;
  let finish;
  audio.upload = async (...args) => { finish = () => original(...args); throw Error('timeout'); };
  await assert.rejects(send(), /timeout/);
  await assert.rejects(reserve(uploads(), wav.length, 0, owner), CapacityError);
  await finish();
  assert.ok(await reserve(uploads(), wav.length, 0, owner));
});

test('aborted publication frees storage only after compensation', async t => {
  const { send, assets, uploads } = fixture();
  process.env.SATURN_MEDIA_MAX_BYTES = '30000';
  t.mock.method(Song, 'create', async () => { throw Error('rollback'); });
  await assert.rejects(send(), /rollback/);
  assert.equal(assets.size, 0);
  assert.ok(await reserve(uploads()));
});

test('explicit cloud mode with unavailable usage or broken adapters never writes GridFS', async t => {
  assert.deepEqual(runtime.createRuntime({})(), {});
  assert.throws(runtime.createRuntime({ SATURN_MEDIA_UPLOAD_MODE: 'typo' }), CapacityError);
  assert.throws(runtime.createRuntime({ SATURN_MEDIA_UPLOAD_MODE: 'cloud' }), CapacityError);
  await assert.rejects(reserve({ audio: {} }), CapacityError);
  const password = randomUUID(), email = randomUUID() + '@example.test';
  await User.create({ email, username: 'Fixture', password: await bcrypt.hash(password, 4), isVerified: true, role: 'artist' });
  const login = await request(app).post('/api/auth/login').send({ email, password }).expect(200);
  const send = () => request(app).post('/api/releases').set('Authorization', 'Bearer ' + login.body.accessToken)
    .field('title', 'Test').attach('audio', wav, 'test.wav');
  const absent = fixture();
  delete absent.env.IMAGEKIT_CAPACITY_JSON;
  const missing = t.mock.method(runtime, 'uploads', absent.uploads);
  await send().expect(503);
  missing.mock.restore();
  const offline = fixture();
  offline.audio.usage = async () => { throw Error('internal detail'); };
  const failed = t.mock.method(runtime, 'uploads', offline.uploads);
  const response = await send().expect(503);
  assert.ok(!response.text.includes('internal detail'));
  failed.mock.restore();
  const unavailable = fixture();
  unavailable.audio.upload = async () => { throw Error('upload failure'); };
  t.mock.method(runtime, 'uploads', unavailable.uploads);
  await send().expect(500);
  assert.equal(await Song.countDocuments(), 0);
  assert.equal(await mongoose.connection.db.collection('media.files').countDocuments(), 0);
  assert.equal(await mongoose.connection.db.collection('media.chunks').countDocuments(), 0);
});

function artwork(song) {
  const checksum = 'b'.repeat(64);
  return { provider: 'imagekit', fileId: randomUUID(), format: 'webp', bytes: 78, checksum,
    path: '/saturn/covers/' + song + '-' + checksum + '.webp' };
}

test('cloud delivery defaults off, 307 preserves GET/HEAD and stops immediately for missing/deleted songs', async () => {
  const { send, owner, uploads, assets } = fixture();
  const song = await send();
  const [asset] = assets.values();
  await request(app).get(song.audioUrl).expect(404);
  process.env.SATURN_CDN_REDIRECTS = 'true';
  for (const method of ['get', 'head']) {
    const result = await request(app)[method](song.audioUrl).redirects(0).set('Range', 'bytes=100-')
      .expect(307).expect('Location', asset.secureUrl).expect('Content-Length', '0')
      .expect('Cache-Control', 'private, no-store').expect('Referrer-Policy', 'no-referrer');
    assert.ok(!result.text);
    assert.ok(!JSON.stringify(result.headers).includes(asset.assetId));
  }
  await request(app).get('/api/releases/' + song._id + '/cover').expect(404);
  await request(app).get('/api/releases/' + id() + '/audio').expect(404);
  for (const value of ['true', 'typo']) {
    process.env.SATURN_CDN_EMERGENCY_STOP = value;
    await request(app).get(song.audioUrl).expect(404);
  }
  process.env.SATURN_CDN_EMERGENCY_STOP = 'false';
  await operations.unpublish(owner, song._id, uploads());
  await request(app).head(song.audioUrl).expect(404);
  await request(app).get(song.audioUrl).expect(404);
});

test('rejects noncanonical hosts, credentials, transforms, query strings, path escapes and foreign asset IDs', async () => {
  const { send, assets } = fixture();
  const song = await send();
  const [asset] = assets.values();
  const url = asset.secureUrl;
  const resolve = audioStorage => runtime.destination({ ...song, audioStorage }, 'audio', process.env);
  for (const secureUrl of [url.replace('https:', 'http:'), url.replace('.com/', '.com.example/'),
    url.replace('https://', 'https://key@'), url.replace('fixture/', 'other/'), url.replace('v1/', 'f_auto/'),
    url.replace('v1/', 'v1/../'), url + '?secret=x', url + '#a', url + '%0a', 123]) {
    assert.equal(resolve({ ...asset, secureUrl }), null);
  }
  for (const bad of [{ publicId: 'foreign' }, { checksum: null }, { assetId: '' }, { format: 'pdf' }]) {
    assert.equal(resolve({ ...asset, ...bad }), null);
  }
  const coverStorage = artwork(song._id);
  assert.equal(runtime.destination({ ...song, coverStorage }, 'cover', { IMAGEKIT_URL_ENDPOINT: endpoint + '/..' }), null);
  assert.equal(runtime.destination({ ...song, coverStorage: artwork(id()) }, 'cover', process.env), null);
  process.env.SATURN_CDN_REDIRECTS = 'true';
  await Song.updateOne({ _id: song._id }, { $set: { 'audioStorage.secureUrl': 'https://example.test' } });
  await request(app).get(song.audioUrl).expect(404);
});

test('mixed GridFS audio and ImageKit cover support local seeking, emergency stop and legacy retention', async () => {
  const _id = id(), owner = id(), audioFile = id(), coverStorage = artwork(_id);
  const base = '/api/releases/' + _id;
  await media.storeMedia(audioFile, wav, 'audio/wav', _id);
  const song = await Song.create({ ...track, owner, _id, audioFile, coverStorage,
    audioUrl: base + '/audio', coverUrl: base + '/cover' });
  process.env.SATURN_CDN_REDIRECTS = 'true';
  await request(app).get(song.coverUrl).redirects(0).expect(307).expect('Location', endpoint + coverStorage.path);
  await request(app).head(song.coverUrl).redirects(0).expect(307);
  process.env.SATURN_CDN_EMERGENCY_STOP = 'true';
  await request(app).get(song.coverUrl).expect(404);
  await request(app).head(song.audioUrl).expect(200).expect('Content-Type', 'audio/wav').expect('Accept-Ranges', 'bytes');
  await request(app).get(song.audioUrl).set('Range', 'bytes=10-29').expect(206)
    .expect('Content-Range', 'bytes 10-29/' + wav.length).expect('Content-Length', '20');
  await request(app).get(song.audioUrl).set('Range', 'bytes=20000-').expect(416);
  await operations.unpublish(owner, _id);
  await request(app).get(song.audioUrl).expect(404);
  assert.ok(await mongoose.connection.db.collection('media.files').findOne({ _id: audioFile }));
  process.env.SATURN_MEDIA_MAX_BYTES = '22000';
  await assert.rejects(reserve({}, 1), CapacityError);
});

test('installed Cloudinary SDK targets the current Admin usage resource with no historical date', async t => {
  const { Writable, Readable } = require('node:stream');
  let sent, timeout;
  function intercept(options, reply) {
    sent = options;
    const sink = new Writable({
      final(done) {
        reply(Object.assign(Readable.from([Buffer.from(JSON.stringify(usage(1)))]), { statusCode: 200, headers: {} }));
        done();
      },
    });
    sink.setTimeout = ms => { timeout = ms; };
    return sink;
  }
  t.mock.method(require('node:https'), 'request', intercept);
  t.mock.method(require('node:http'), 'request', intercept);
  const adapter = cloudinary({ cloudName, apiKey: randomUUID(), apiSecret: randomUUID() });
  const report = await adapter.usage();
  assert.equal(sent.protocol, 'https:');
  assert.equal(sent.hostname, 'api.cloudinary.com');
  assert.equal(sent.method, 'GET');
  assert.equal(sent.path, '/v1_1/fixture/usage');
  assert.equal(timeout, TIMEOUT);
  assert.equal(capacity.cloudReport(report, Date.now()).credits, 1);
});

test('a dual reference keeps local playback during shutdown and cannot delete the original', async () => {
  const { send, owner, uploads } = fixture();
  const song = await send();
  const audioFile = id();
  await media.storeMedia(audioFile, wav, 'audio/wav', song._id);
  await Song.updateOne({ _id: song._id }, { $set: { audioFile, managedGridFS: true } });
  process.env.SATURN_CDN_REDIRECTS = 'true';
  await request(app).get(song.audioUrl).redirects(0).expect(307);
  process.env.SATURN_CDN_EMERGENCY_STOP = 'true';
  await request(app).get(song.audioUrl).set('Range', 'bytes=0-99').expect(206).expect('Content-Length', '100');
  await operations.unpublish(owner, song._id, uploads());
  await request(app).get(song.audioUrl).expect(404);
  assert.ok(await mongoose.connection.db.collection('media.files').findOne({ _id: audioFile }));
});

test('cloud mode requires separate protected upload opt-in before any provider initialization', () => {
  const config = { SATURN_MEDIA_UPLOAD_MODE: 'cloud', CLOUDINARY_CLOUD_NAME: cloudName, IMAGEKIT_URL_ENDPOINT: endpoint };
  let calls = 0;
  const uploads = runtime.createRuntime(config, {
    cloudinary: () => { calls++; return { usage }; }, imagekit: () => ({}),
  });
  assert.throws(uploads, CapacityError);
  assert.equal(calls, 0);
  config.SATURN_PROTECTED_UPLOADS = 'true';
  assert.ok(uploads().audio);
  config.SATURN_PROTECTED_UPLOADS = 'false';
  assert.throws(uploads, CapacityError);
});
