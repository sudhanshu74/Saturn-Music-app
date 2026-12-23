const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const sharp = require('sharp');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');
const request = require('supertest');

process.env.REDIS_URL = '';
process.env.NODE_ENV = 'test';
process.env.FRONTEND_URL = 'http://localhost:5173';
process.env.BACKEND_URL = 'http://localhost:5000';
const app = require('../app');
const operations = require('../services/mediaOperations');
const cloudinary = require('../services/cloudinary');
const imagekit = require('../services/imagekit');
const Song = require('../models/Song');
const ArtistMedia = require('../models/ArtistMedia');
const { TIMEOUT, checksum } = require('../services/providerRequest');

const id = () => new mongoose.Types.ObjectId();
const track = { title: 'Local recording', artist: 'Fixture', album: 'Single', genre: '', duration: 1 };
const endpoint = 'https://example.test/fixtures';
const config = { cloudName: 'fixture', apiKey: randomUUID(), apiSecret: randomUUID() };
const wav = Buffer.alloc(16044);
Buffer.from('52494646a43e000057415645666d74201000000001000100401f0000803e00000200100064617461803e0000', 'hex').copy(wav);
let db, audio, cover;

before(async () => {
  db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(db.getUri('cloud_tests'));
  await Promise.all([ArtistMedia.init(), Song.init()]);
  audio = { path: path.join(os.tmpdir(), randomUUID() + '.wav'), mime: 'audio/wav' };
  await fs.writeFile(audio.path, wav, { flag: 'wx' });
  cover = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#336699' } }).webp().toBuffer();
});
after(async () => {
  if (audio) await fs.unlink(audio.path);
  await mongoose.disconnect();
  await db?.stop();
});

// Use the same admission gate as the real route, with synthetic empty accounts.
const verify = require('../services/mediaCapacity').verifier({
  cloudName: config.cloudName, endpoint,
  checkpoint: JSON.stringify({ endpoint, plan: 'Forever Free', verifiedAt: new Date().toISOString(),
    storageBytes: 0, storageLimitBytes: 3e9, bandwidthBytes: 0, bandwidthLimitBytes: 20e9 }),
  usage: async () => {
    const day = new Date().toISOString().slice(0, 10);
    const empty = { usage: 0, credits_usage: 0 };
    return { plan: 'Free', date_requested: day + 'T00:00:00Z', last_updated: day,
      credits: { usage: 0, limit: 25, used_percent: 0 }, storage: empty, bandwidth: empty, transformations: empty };
  },
});

function mocks() {
  const sounds = new Map(), covers = new Map();
  const calls = { audio: [], cover: [], removed: [] };
  const cloud = {
    uploader: {
      async upload(data, options) {
        calls.audio.push({ data, options });
        const key = options.public_id;
        if (sounds.has(key)) throw { http_code: 409 };
        const asset = { asset_id: randomUUID(), public_id: key, bytes: data.length, duration: 1,
          resource_type: 'video', type: 'authenticated', version: 1, audio: { codec: 'pcm_s16le' }, format: 'wav',
          secure_url: 'https://res.cloudinary.com/fixture/video/authenticated/v1/' + key + '.wav' };
        sounds.set(key, asset);
        return asset;
      },
    },
    api: {
      async resource(key, options) {
        assert.equal(options.type, 'authenticated');
        assert.equal(options.media_metadata, true);
        if (!sounds.has(key)) throw { error: { http_code: 404 } };
        return sounds.get(key);
      },
      async delete_resources_by_asset_ids([key], options) {
        assert.equal(options.type, 'authenticated');
        calls.removed.push(key);
        for (const [name, item] of sounds) if (item.asset_id === key) sounds.delete(name);
        return { deleted: { [key]: 'deleted' } };
      },
    },
  };
  const kit = {
    files: {
      async upload(input) {
        calls.cover.push(input);
        const filePath = input.folder + '/' + input.fileName;
        if ([...covers.values()].some(file => file.filePath === filePath)) throw { status: 409 };
        const item = { fileId: randomUUID(), filePath, fileType: 'image', url: endpoint + filePath,
          mime: 'image/webp', size: input.file.size, width: 64, height: 64 };
        covers.set(item.fileId, item);
        return item;
      },
      async get(fileId) {
        if (!covers.has(fileId)) throw { status: 404 };
        return covers.get(fileId);
      },
      async delete(fileId) { calls.removed.push(fileId); covers.delete(fileId); },
    },
    assets: {
      async list({ path, searchQuery }) {
        return [...covers.values()].filter(file => file.filePath === path + searchQuery.split('"')[1]);
      },
    },
  };
  const providers = { verify, audio: cloudinary(config, cloud), cover: imagekit({ privateKey: randomUUID(), urlEndpoint: endpoint }, kit) };
  const owner = id();
  const send = (adapters = providers, song = track) => operations.upload(owner, song, audio, cover, adapters);
  const journal = async () => (await ArtistMedia.findById(owner).lean())?.operations ?? [];
  return { owner, providers, send, journal, sounds, covers, cloud, kit, calls };
}

test('signed, non-overwriting audio and WebP requests yield private metadata and stable public fields', async () => {
  const { send, calls, owner, journal } = mocks();
  const song = await send();
  const { data, options } = calls.audio[0];
  assert.deepEqual(data, wav);
  assert.equal(options.resource_type, 'video');
  assert.equal(options.type, 'authenticated');
  assert.ok(options.api_key && options.api_secret && options.timeout === TIMEOUT);
  assert.equal(options.overwrite, false);
  assert.equal(options.public_id, 'saturn/audio/' + song._id + '-' + checksum(wav));
  const image = calls.cover[0];
  assert.deepEqual(Buffer.from(await image.file.arrayBuffer()), cover);
  assert.equal(image.file.type, 'image/webp');
  assert.equal(image.overwriteFile, false);
  assert.equal(image.useUniqueFileName, false);
  const saved = await Song.findById(song._id).select('+audioStorage +coverStorage').lean();
  assert.ok(saved.owner.equals(owner));
  assert.equal(saved.audioStorage.checksum, checksum(wav));
  assert.equal(saved.audioStorage.duration, 1);
  assert.equal(saved.audioStorage.format, 'wav');
  assert.equal(saved.audioStorage.bytes, wav.length);
  assert.equal(saved.coverStorage.bytes, cover.length);
  assert.equal(saved.coverStorage.path, image.folder + '/' + image.fileName);
  assert.equal(saved.coverStorage.checksum, checksum(cover));
  assert.ok(saved.audioStorage.assetId && saved.coverStorage.fileId);
  const releases = await request(app).get('/api/releases').expect(200);
  assert.deepEqual(releases.body.find(s => s._id === String(song._id)), JSON.parse(JSON.stringify(song)));
  for (const key of ['audioStorage', 'coverStorage', 'uploadFingerprint', 'owner']) {
    assert.ok(!(key in song));
    if (key !== 'owner') assert.ok(!(key in (await Song.findById(song._id).lean())));
  }
  assert.equal(song.audioUrl, '/api/releases/' + song._id + '/audio');
  assert.equal(song.coverUrl, '/api/releases/' + song._id + '/cover');
  await request(app).get(song.audioUrl).expect(404); // No cloud delivery in Phase 2.2.
  assert.deepEqual(await journal(), []);
});

test('only local validated artist audio and bounded WebP enter the SDKs', async () => {
  const { providers, calls } = mocks();
  await assert.rejects(providers.audio.prepare({ path: 'https://example.test/preview.mp3', mime: 'audio/mpeg' }));
  await assert.rejects(providers.audio.prepare({ ...audio, mime: 'audio/mpeg' }));
  await assert.rejects(providers.cover.prepare(Buffer.alloc(100001)));
  await assert.rejects(providers.cover.prepare(await sharp(cover).png().toBuffer()));
  assert.deepEqual(calls.audio, []);
  assert.deepEqual(calls.cover, []);
});

test('incorrect audio responses and artwork dimensions, sizes, IDs or endpoints fail validation', async () => {
  const { providers, cloud, kit } = mocks();
  for (const [adapter, sdk, input, errors] of [
    [providers.audio, cloud.uploader, audio, [{ duration: 0 }, { bytes: 5 }, { format: 'mp3' }, { video: { codec: 'h264' } },
      { asset_id: '' }, { public_id: 'other' }, { secure_url: 'https://elsewhere.test/a' }]],
    [providers.cover, kit.files, cover, [{ fileId: '' }, { width: 4 }, { size: 100001 }, { filePath: '/other' },
      { mime: 'image/png' }, { url: 'https://elsewhere.test/cover' }]],
  ]) {
    const original = sdk.upload;
    const { data, meta } = await adapter.prepare(input);
    for (const invalid of errors) {
      sdk.upload = async (...args) => ({ ...await original(...args), ...invalid });
      await assert.rejects(adapter.upload(data, adapter.identify(id(), meta)), /Unexpected media/);
    }
  }
});

test('lost responses and duplicate provider writes resolve by exact identity without overwrites', async () => {
  const { send, sounds, covers, cloud, kit, calls, providers } = mocks();
  for (const sdk of [cloud.uploader, kit.files]) {
    const original = sdk.upload;
    sdk.upload = async (...args) => { await original(...args); throw new Error('timeout'); };
  }
  const song = await send();
  const retry = await send();
  assert.deepEqual(song, retry);
  assert.equal(calls.audio.length, 1);
  assert.equal(calls.cover.length, 1);
  for (const [adapter, input] of [[providers.audio, audio], [providers.cover, cover]]) {
    const { data, meta } = await adapter.prepare(input);
    const expected = adapter.identify(song._id, meta);
    assert.deepEqual(await adapter.upload(data, expected), await adapter.lookup(expected));
  }
  assert.equal(sounds.size, 1);
  assert.equal(covers.size, 1);
  assert.equal(calls.removed.length, 0);
});

test('parallel duplicates cannot allocate a second slot while provider I/O is pending', async () => {
  const { send, cloud, calls, journal } = mocks();
  const original = cloud.uploader.upload;
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  cloud.uploader.upload = async (...args) => { started.resolve(); await release.promise; return original(...args); };
  const first = send();
  await started.promise;
  try {
    await assert.rejects(send(), /already in progress/);
    assert.equal((await journal()).length, 1);
  } finally { release.resolve(); }
  assert.deepEqual(await first, await send());
  assert.equal(calls.audio.length, 1);
});

test('cover timeout releases the slot, removes audio, then recovers a late cover by reserved path', async () => {
  const { send, owner, providers, kit, sounds, covers, journal } = mocks();
  const original = kit.files.upload;
  let late;
  kit.files.upload = input => { late = input; throw new Error('sensitive upstream detail'); };
  await assert.rejects(send(), { message: 'Media provider request failed' });
  assert.equal(sounds.size, 0);
  assert.equal((await journal())[0].state, 'cleanup');
  assert.equal(await Song.countDocuments({ owner }), 0);
  await original(late);
  kit.files.upload = original;
  const result = await send(providers, { ...track, title: 'New attempt' });
  assert.ok(result);
  assert.equal(covers.size, 1);
  assert.equal(sounds.size, 1);
  assert.deepEqual(await journal(), []);
});

test('an interrupted reservation recovers its remote write without a stored provider ID', async () => {
  const { owner, providers, sounds, journal } = mocks();
  const op = await operations.reserve(owner, false, providers);
  const { data, meta } = await providers.audio.prepare(audio);
  const intent = providers.audio.identify(op._id, meta);
  await ArtistMedia.updateOne({ _id: owner }, {
    $set: { 'operations.0.audioStorage': intent, 'operations.0.expiresAt': new Date(0) },
  });
  await providers.audio.upload(data, intent);
  const next = await operations.reserve(owner, false, providers);
  await assert.rejects(operations.publish(owner, op, track), /expired/);
  assert.equal(sounds.size, 0);
  assert.deepEqual((await journal()).map(item => item._id), [next._id]);
});

test('late cloud writer cannot publish or delete its replacement after lease reclamation', async () => {
  const { send, owner, providers, cloud, sounds, covers, journal } = mocks();
  const original = cloud.uploader.upload;
  let winner;
  cloud.uploader.upload = async (...args) => {
    cloud.uploader.upload = original;
    await ArtistMedia.updateOne({ _id: owner }, { $set: { 'operations.0.expiresAt': new Date(0) } });
    winner = await send(providers, { ...track, title: 'Replacement' });
    return original(...args);
  };
  await assert.rejects(send(), /expired/);
  assert.equal(sounds.size, 1);
  assert.equal(covers.size, 1);
  assert.ok([...sounds.keys()][0].includes(String(winner._id)));
  assert.deepEqual(await journal(), []);
});

test('failed database write compensates both cloud assets, failed deletion remains retryable', async t => {
  const { send, sounds, covers, cloud, journal } = mocks();
  const failure = t.mock.method(Song, 'create', async () => { throw new Error('database abort'); });
  const unavailable = t.mock.method(cloud.api, 'delete_resources_by_asset_ids', async () => { throw new Error(); });
  await assert.rejects(send(), /database abort/);
  assert.equal(sounds.size, 1);
  assert.equal(covers.size, 0);
  assert.equal((await journal())[0].state, 'cleanup');
  const [old] = sounds.keys();
  unavailable.mock.restore();
  failure.mock.restore();
  await send();
  assert.equal(sounds.has(old), false);
  assert.equal(sounds.size, 1);
  assert.deepEqual(await journal(), []);
});

test('ambiguous commit and a stale cleanup record cannot delete committed media', async t => {
  const { send, owner, providers, calls, journal } = mocks();
  const original = mongoose.connection.transaction.bind(mongoose.connection);
  t.mock.method(mongoose.connection, 'transaction', async (...args) => {
    const result = await original(...args);
    if (result?.audioUrl) throw new Error('lost acknowledgement');
    return result;
  });
  const committed = await send();
  const { audioStorage, coverStorage } = await Song.findById(committed._id).select('+audioStorage +coverStorage').lean();
  await ArtistMedia.updateOne({ _id: owner }, { $push: { operations: {
    _id: committed._id, audioStorage, coverStorage, state: 'cleanup',
  } } });
  assert.deepEqual(await send(), committed);
  assert.equal(calls.removed.length, 0);
  assert.equal((await journal())[0].state, 'cleanup');
  assert.equal(await operations.unpublish(id(), String(committed._id), providers), false);
  assert.equal(await Song.countDocuments({ owner }), 1);
});

test('mixed storage keeps GridFS seeking or artwork, handles cloud deletion and leaves no public record', async () => {
  for (const kind of ['cover', 'audio']) {
    const { send, owner, providers, sounds, covers, journal } = mocks();
    const selected = { verify, [kind]: providers[kind] };
    const result = await send(selected);
    if (kind === 'cover') {
      const part = await request(app).get(result.audioUrl).set('Range', 'bytes=5-25').expect(206);
      assert.deepEqual(part.body, wav.subarray(5, 26));
    } else {
      const image = await request(app).get(result.coverUrl).expect(200);
      assert.deepEqual(image.body, cover);
    }
    assert.ok(await operations.unpublish(owner, String(result._id), selected));
    await request(app).get(result.audioUrl).expect(404);
    await request(app).get(result.coverUrl).expect(404);
    assert.equal(sounds.size + covers.size, 0);
    assert.deepEqual(await journal(), []);
  }
});

test('an immutable ID mismatch prevents deleting a replaced asset even at the same public URL', async () => {
  const { send, owner, providers, sounds, calls, journal } = mocks();
  const song = await send();
  const [asset] = sounds.values();
  asset.asset_id = randomUUID();
  await operations.unpublish(owner, String(song._id), providers);
  assert.equal(sounds.size, 1);
  assert.ok(!calls.removed.includes(asset.asset_id));
  assert.equal((await journal())[0].state, 'cleanup');
});

test('a hung SDK call is bounded and raw provider errors are not propagated', async t => {
  const { providers, cloud } = mocks();
  const { meta } = await providers.audio.prepare(audio);
  const expected = providers.audio.identify(id(), meta);
  cloud.api.resource = () => new Promise(() => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = assert.rejects(providers.audio.lookup(expected), { message: 'Media provider request failed' });
  t.mock.timers.tick(TIMEOUT);
  await pending;
});

test('installed SDK entry points are compatible without live requests', () => {
  const sdk = require('cloudinary').v2;
  assert.equal(typeof sdk.uploader.upload, 'function');
  assert.equal(typeof sdk.api.resource, 'function');
  assert.equal(typeof sdk.api.delete_resources_by_asset_ids, 'function');
  const ImageKit = require('@imagekit/nodejs');
  const client = new ImageKit({ privateKey: randomUUID(), timeout: TIMEOUT, maxRetries: 0 });
  assert.equal(client.maxRetries, 0);
  assert.equal(client.timeout, TIMEOUT);
  for (const method of ['upload', 'get', 'delete']) assert.equal(typeof client.files[method], 'function');
  assert.equal(typeof client.assets.list, 'function');
});

test('official ImageKit SDK serializes an authenticated server-side multipart request into a mock transport', async () => {
  const ImageKit = require('@imagekit/nodejs');
  let received;
  const client = new ImageKit({
    privateKey: randomUUID(), maxRetries: 0, logLevel: 'off',
    fetch: async (url, init) => {
      const req = new Request(url, init);
      const form = await req.formData();
      const filePath = form.get('folder') + '/' + form.get('fileName');
      received = { auth: req.headers.has('authorization'), form };
      return Response.json({ fileId: 'mock-file', filePath, url: endpoint + filePath, fileType: 'image',
        width: 64, height: 64, size: cover.length });
    },
  });
  const adapter = imagekit({ privateKey: randomUUID(), urlEndpoint: endpoint }, client);
  const { data, meta } = await adapter.prepare(cover);
  const asset = await adapter.upload(data, adapter.identify(id(), meta));
  assert.equal(asset.fileId, 'mock-file');
  assert.ok(received.auth);
  assert.equal(received.form.get('overwriteFile'), 'false');
  assert.equal(received.form.get('useUniqueFileName'), 'false');
  assert.deepEqual(Buffer.from(await received.form.get('file').arrayBuffer()), cover);
});

test('a second committed reference protects the provider asset during removal', async () => {
  const { owner, providers, send, sounds, covers, journal } = mocks();
  const song = await send();
  const { audioStorage } = await Song.findById(song._id).select('+audioStorage').lean();
  await Song.create({ ...track, owner: id(), audioStorage, audioUrl: '/other/audio', coverUrl: '/art/orbit.webp' });
  await operations.unpublish(owner, String(song._id), providers);
  assert.equal(sounds.size, 1);
  assert.equal(covers.size, 0);
  assert.equal((await journal())[0].state, 'cleanup');
});

test('a lost deletion response is reconciled by lookup without repeating a successful delete', async () => {
  const { send, owner, providers, cloud, calls, journal } = mocks();
  const original = cloud.api.delete_resources_by_asset_ids;
  cloud.api.delete_resources_by_asset_ids = async (...args) => { await original(...args); throw new Error('timeout'); };
  const song = await send();
  await operations.unpublish(owner, String(song._id), providers);
  assert.equal((await journal())[0].state, 'cleanup');
  await send();
  assert.equal(calls.removed.length, 2);
  assert.deepEqual(await journal(), []);
});

test('Cloudinary SDK signs a bounded video upload without sending credentials or bytes over the network', async t => {
  const { Writable, Readable } = require('node:stream');
  const adapter = cloudinary(config);
  const { data, meta } = await adapter.prepare(audio);
  const expected = adapter.identify(id(), meta);
  const chunks = [];
  let sent, timeout;
  function intercept(options, callback) {
    sent = options;
    const sink = new Writable({
      write(chunk, encoding, next) { chunks.push(chunk); next(); },
      final(done) {
        const result = { asset_id: randomUUID(), resource_type: 'video', type: 'authenticated', version: 1, audio: { codec: 'pcm_s16le' }, format: 'wav',
          bytes: data.length, duration: 1, public_id: expected.publicId,
          secure_url: 'https://res.cloudinary.com/fixture/video/authenticated/v1/' + expected.publicId + '.wav' };
        callback(Object.assign(Readable.from([Buffer.from(JSON.stringify(result))]), { statusCode: 200, headers: {} }));
        done();
      },
    });
    sink.setTimeout = ms => { timeout = ms; };
    return sink;
  }
  t.mock.method(require('node:https'), 'request', intercept);
  t.mock.method(require('node:http'), 'request', intercept);
  await adapter.upload(data, expected);
  assert.equal(timeout, TIMEOUT);
  assert.ok(sent.path.endsWith('/fixture/video/upload'));
  const body = Buffer.concat(chunks);
  assert.ok(body.includes('name="signature"') && body.includes('name="api_key"'));
  assert.ok(body.includes(data) && !body.includes(config.apiSecret));
});

test('authenticated AAC origin is versioned, signed privately without analytics, and never downgraded', async () => {
  const sdk = require('cloudinary').v2;
  const fixture = id();
  let item;
  const adapter = cloudinary(config, {
    url: sdk.url,
    api: { resource: async (key, options) => {
      assert.equal(options.type, 'authenticated');
      return item;
    } },
  });
  const meta = { deliveryType: 'authenticated', provider: 'cloudinary', bytes: 49527,
    format: 'm4a', checksum: 'b'.repeat(64), duration: 3 };
  const expected = adapter.identify(fixture, meta);
  item = { public_id: expected.publicId, resource_type: 'video', type: 'authenticated',
    version: 42, asset_id: randomUUID(), format: 'mp4', bytes: meta.bytes, duration: 3.018,
    audio: { codec: 'aac' }, secure_url: 'https://res.cloudinary.com/fixture/video/authenticated/v42/' +
      expected.publicId + '.mp4' };
  const asset = await adapter.lookup(expected);
  assert.equal(asset.format, 'mp4');
  const origin = new URL(adapter.signedOrigin(fixture, asset));
  assert.equal(origin.search, '');
  assert.ok(origin.pathname.startsWith('/fixture/video/authenticated/s--'));
  assert.ok(origin.pathname.endsWith('/v42/' + expected.publicId + '.mp4'));
  assert.throws(() => adapter.signedOrigin(id(), asset));
  assert.throws(() => adapter.signedOrigin(fixture, { ...asset, deliveryType: 'upload' }));
  const original = item;
  for (const invalid of [{ type: 'upload' }, { version: 43 }, { duration: undefined }, { video: { codec: 'h264' } },
    { audio: undefined }, { audio: { codec: 'mp3' } }, { secure_url: item.secure_url + '?unexpected' }]) {
    item = { ...original, ...invalid };
    await assert.rejects(adapter.lookup(asset), /Unexpected media/);
  }
});

test('historical public audio metadata uses its original lookup and deletion type only', async () => {
  const key = 'saturn/audio/' + id() + '-' + checksum(wav);
  const assetId = randomUUID();
  const adapter = cloudinary(config, { api: {
    async resource(publicId, options) {
      assert.equal(options.type, 'upload');
      return { public_id: publicId, asset_id: assetId, type: 'upload', resource_type: 'video',
        duration: 1, bytes: wav.length, format: 'wav',
        secure_url: 'https://res.cloudinary.com/fixture/video/upload/v1/' + key + '.wav' };
    },
    async delete_resources_by_asset_ids(ids, options) {
      assert.deepEqual(ids, [assetId]);
      assert.equal(options.type, 'upload');
      return { deleted: { [assetId]: 'deleted' } };
    },
  } });
  const legacy = await adapter.lookup({ publicId: key, assetId, duration: 1, bytes: wav.length, format: 'wav' });
  await adapter.remove(legacy);
});

test('signed audio metadata and ambiguous video descriptors require matching audio-only lookup', async () => {
  const sdk = require('cloudinary').v2;
  const fixture = id();
  const data = Buffer.from('synthetic audio fixture');
  let upload, detail;
  const adapter = cloudinary(config, {
    url: sdk.url, uploader: { upload: async () => upload }, api: { resource: async () => detail },
  });
  const expected = adapter.identify(fixture, { provider: 'cloudinary', deliveryType: 'authenticated',
    checksum: checksum(data), format: 'm4a', duration: 16, bytes: data.length });
  const canonical = 'https://res.cloudinary.com/fixture/video/authenticated/v42/' + expected.publicId + '.mp4';
  const asset = { ...expected, assetId: randomUUID(), version: 42, format: 'mp4', secureUrl: canonical };
  const signed = adapter.signedOrigin(fixture, asset);
  const base = { asset_id: asset.assetId, resource_type: 'video', type: 'authenticated',
    public_id: asset.publicId, bytes: data.length, duration: 16.02, format: 'mp4', version: 42,
    secure_url: signed, is_audio: true, width: 0, height: 0 };
  upload = { ...base, audio: { codec: 'aac' }, video: {} };
  const trusted = { ...base, has_audio: true, has_video: false, audio_codec: 'aac' };
  detail = trusted;
  const result = await adapter.upload(data, expected);
  assert.equal(result.secureUrl, canonical);
  detail = { ...trusted, is_audio: undefined };
  assert.equal((await adapter.upload(data, expected)).assetId, asset.assetId);
  assert.ok(!JSON.stringify(result).includes('s--'));
  for (const invalid of [{ has_video: true }, { has_video: undefined }, { has_audio: false },
    { asset_id: randomUUID() }, { version: 44 }, { audio_codec: 'mp3' }, { is_audio: false },
    { secure_url: signed.replace('s--', 's--x') }]) {
    detail = { ...trusted, ...invalid };
    await assert.rejects(adapter.upload(data, expected), /Unexpected media/);
  }
  detail = trusted;
  upload.video = { codec: 'h264' };
  await assert.rejects(adapter.upload(data, expected), /Unexpected media/);
});

test('ImageKit lookup accepts only the exact provider modification timestamp', async () => {
  const { providers, kit, send } = mocks();
  const release = await send();
  const { coverStorage } = await Song.findById(release._id).select('+coverStorage').lean();
  const file = await kit.files.get(coverStorage.fileId);
  const updatedAt = new Date().toISOString();
  const url = file.url + '?updatedAt=' + Date.parse(updatedAt);
  kit.files.get = async () => ({ ...file, updatedAt, url });
  assert.equal((await providers.cover.lookup(coverStorage)).fileId, file.fileId);
  for (const invalid of [url + '0', url + '&tr=w-1', 'https://example.test/' + url]) {
    kit.files.get = async () => ({ ...file, updatedAt, url: invalid });
    await assert.rejects(providers.cover.lookup(coverStorage), /Unexpected media/);
  }
});
