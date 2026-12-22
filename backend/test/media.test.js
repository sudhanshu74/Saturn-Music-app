const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const sharp = require('sharp');
const bcrypt = require('bcryptjs');
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomUUID();
process.env.REFRESH_TOKEN_SECRET = randomUUID();
process.env.REDIS_URL = '';
process.env.FRONTEND_URL = 'http://localhost:5173';
process.env.BACKEND_URL = 'http://localhost:5000';

const app = require('../app');
const ArtistMedia = require('../models/ArtistMedia');
const Song = require('../models/Song');
const User = require('../models/User');
const Playlist = require('../models/Playlist');
const operations = require('../services/mediaOperations');
const media = require('../services/media');
const music = require('../services/musicService');
music.searchSongs = music.topSongs = async () => [];

const password = randomUUID();
let db, hash, png;
const files = () => mongoose.connection.db.collection('media.files');
const chunks = () => mongoose.connection.db.collection('media.chunks');

before(async () => {
  db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(db.getUri('saturn_media_test'));
  await Promise.all([Song.init(), User.init(), ArtistMedia.init(), Playlist.init()]);
  hash = await bcrypt.hash(password, 4);
  png = await sharp({ create: { width: 48, height: 48, channels: 3, background: '#663388' } }).png().toBuffer();
});
after(async () => {
  await mongoose.disconnect();
  await db?.stop();
});

function wav(bytes = 16044) {
  const data = Buffer.alloc(bytes);
  const pcm = (bytes - 44) & ~1;
  data.write('RIFF');
  data.writeUInt32LE(pcm + 36, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(8000, 24);
  data.writeUInt32LE(16000, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write('data', 36);
  data.writeUInt32LE(pcm, 40);
  return data;
}

async function artist() {
  const email = randomUUID() + '@example.test';
  const { _id: owner } = await User.create({ username: 'Musician', email, password: hash, isVerified: true, role: 'artist' });
  const login = await request(app).post('/api/auth/login').send({ email, password }).expect(200);
  const auth = 'Bearer ' + login.body.accessToken;
  function upload(audio = wav(), cover) {
    const req = request(app).post('/api/releases').set('Authorization', auth)
      .field('title', 'Recording').attach('audio', audio, 'recording.wav');
    if (cover) req.attach('cover', cover, 'art.png');
    return req;
  }
  const remove = id => request(app).delete('/api/releases/' + id).set('Authorization', auth);
  const journal = async () => (await ArtistMedia.findById(owner).lean())?.operations || [];
  return { owner, auth, upload, remove, journal };
}

function legacy(owner) {
  const _id = new mongoose.Types.ObjectId();
  const base = '/api/releases/' + _id;
  return { _id, owner, title: 'Existing ' + _id, artist: 'Musician', duration: 1,
    audioUrl: base + '/audio', coverUrl: base + '/cover' };
}

test('multipart audio is strictly below 2,000,000 bytes and covers accept exactly 100,000 bytes', async () => {
  const { upload, journal } = await artist();
  const padded = Buffer.alloc(100_000);
  png.copy(padded);
  await upload(wav(2_000_000)).expect(413);
  await upload(wav(2_000_001)).expect(413);
  await upload(wav(), Buffer.concat([padded, Buffer.alloc(1)])).expect(413);
  const { body } = await upload(wav(1_999_999), padded).expect(201);
  await request(app).head(body.audioUrl).expect(200).expect('Content-Length', '1999999');
  const image = await request(app).get(body.coverUrl).expect(200).expect('Content-Type', /image\/webp/);
  assert.equal((await sharp(image.body).metadata()).format, 'webp');
  assert.ok(image.body.length <= 100_000);
  assert.deepEqual(await journal(), []);
});

test('WebP output accepts exactly 100,000 bytes, retries larger results and fails closed', async t => {
  const { upload, journal } = await artist();
  const encode = t.mock.method(sharp.prototype, 'toBuffer', async () => Buffer.alloc(100_001));
  await upload(wav(), png).expect(413);
  assert.ok(encode.mock.callCount() > 1);
  assert.deepEqual(await journal(), []);
  encode.mock.mockImplementation(async () => Buffer.alloc(100_000));
  const { body } = await upload(wav(), png).expect(201);
  await request(app).head(body.coverUrl).expect(200).expect('Content-Length', '100000');
});

test('empty or truncated audio, zero duration, false headers and invalid image bytes are rejected', async () => {
  const { upload, owner, journal } = await artist();
  const unsupported = wav();
  unsupported.writeUInt16LE(2, 20); // ADPCM is not the supported PCM codec.
  for (const invalid of [Buffer.alloc(0), wav().subarray(0, 500), wav(44), unsupported, png, Buffer.from('not a wav')]) {
    await upload(invalid).expect(400);
  }
  await upload(wav(), wav()).expect(400);
  assert.equal(await Song.countDocuments({ owner }), 0);
  assert.deepEqual(await journal(), []);
});

test('three uploads, rejection of a fourth, owner-only removal and reuse of a released slot', async () => {
  const a = await artist(), b = await artist();
  const { body } = await a.upload().expect(201);
  await a.upload().expect(201);
  await a.upload().expect(201);
  await a.upload().expect(409);
  await b.remove(body._id).expect(404);
  await request(app).get(body.audioUrl).expect(200);
  await a.remove(body._id).expect(204);
  await request(app).get(body.audioUrl).expect(404);
  await a.upload().expect(201);
  assert.equal(await Song.countDocuments({ owner: a.owner }), 3);
  assert.deepEqual(await a.journal(), []);
});

test('concurrent requests compete for one remaining slot while another artist has independent capacity', async () => {
  const a = await artist(), b = await artist();
  await a.upload().expect(201);
  await a.upload().expect(201);
  const [last, fresh] = await Promise.all([a, b].map(user =>
    Promise.all(Array.from({ length: 6 }, () => user.upload()))));
  assert.deepEqual(last.map(r => r.status).sort(), [201, 409, 409, 409, 409, 409]);
  assert.deepEqual(fresh.map(r => r.status).sort(), [201, 201, 201, 409, 409, 409]);
  for (const user of [a, b]) {
    assert.equal(await Song.countDocuments({ owner: user.owner }), 3);
    assert.deepEqual(await user.journal(), []);
  }
});

test('legacy owners above quota keep every recording, including non-public records', async () => {
  const a = await artist();
  const songs = ['draft', 'pending', 'published', 'published'].map(status => ({ ...legacy(a.owner), status }));
  await Song.collection.insertMany(songs);
  await a.upload().expect(409);
  assert.deepEqual(await Song.collection.find({ owner: a.owner }).toArray(), songs);
  await a.remove(songs[3]._id).expect(204);
  await a.upload().expect(409);
  await a.remove(songs[2]._id).expect(204);
  await a.upload().expect(201);
  assert.equal(await Song.countDocuments({ owner: a.owner }), 3);
});

test('a failed cover write releases the slot and cleanup is retried on the next admission', async t => {
  const a = await artist();
  await a.upload().expect(201);
  await a.upload().expect(201);
  const store = media.storeMedia;
  let file;
  const upload = t.mock.method(media, 'storeMedia', async (...args) => {
    if (args[2] === 'image/webp') throw new Error('simulated cover failure');
    file = args[0];
    return store(...args);
  });
  const remove = t.mock.method(media, 'removeUpload', async () => { throw new Error('simulated cleanup failure'); });
  await a.upload(wav(), png).expect(500);
  assert.deepEqual((await a.journal()).map(op => op.state), ['cleanup']);
  assert.ok(await files().findOne({ _id: file }));
  upload.mock.restore();
  remove.mock.restore();
  await a.upload().expect(201);
  assert.equal(await files().findOne({ _id: file }), null);
  assert.equal(await chunks().countDocuments({ files_id: file }), 0);
  assert.deepEqual(await a.journal(), []);
});

test('expired interrupted upload is fenced, reclaimed and never published by a late writer', async () => {
  const a = await artist();
  await a.upload().expect(201);
  await a.upload().expect(201);
  const op = await operations.reserve(a.owner, true);
  await media.storeMedia(op.audioFile, wav(), 'audio/wav', op._id);
  await chunks().insertOne({ files_id: op.coverFile, n: 0, data: Buffer.from('partial') });
  await a.upload().expect(409);
  await ArtistMedia.updateOne({ _id: a.owner }, { $set: { 'operations.0.expiresAt': new Date(0) } });
  await a.upload().expect(201);
  await assert.rejects(operations.publish(a.owner, op, { title: 'Late', artist: 'Musician' }), /expired/);
  assert.equal(await files().countDocuments({ _id: op.audioFile }), 0);
  assert.equal(await chunks().countDocuments({ files_id: { $in: [op.audioFile, op.coverFile] } }), 0);
  assert.equal(await Song.countDocuments({ owner: a.owner }), 3);
  assert.deepEqual(await a.journal(), []);
});

test('a writer resuming after reclamation cannot publish or leave late GridFS bytes', async t => {
  const a = await artist();
  const original = media.storeMedia;
  let late, winner;
  t.mock.method(media, 'storeMedia', async (...args) => {
    if (!late) {
      late = args[0];
      await ArtistMedia.updateOne({ _id: a.owner }, { $set: { 'operations.0.expiresAt': new Date(0) } });
      winner = await a.upload().expect(201);
    }
    return original(...args);
  });
  await a.upload().expect(500);
  assert.deepEqual(await a.journal(), []);
  assert.equal(await files().countDocuments({ _id: late }), 0);
  assert.equal(await chunks().countDocuments({ files_id: late }), 0);
  assert.equal(await Song.countDocuments({ owner: a.owner }), 1);
  await request(app).get(winner.body.audioUrl).expect(200);
});

test('a database failure during publication rolls back the song and cleans only its new files', async t => {
  const a = await artist();
  const original = Song.create.bind(Song);
  let saved;
  const insert = t.mock.method(Song, 'create', async (...args) => {
    [saved] = await original(...args);
    throw new Error('simulated database abort');
  });
  await a.upload(wav(), png).expect(500);
  insert.mock.restore();
  assert.equal(await Song.countDocuments({ owner: a.owner }), 0);
  assert.equal(await files().countDocuments({ _id: { $in: [saved.audioFile, saved.coverFile] } }), 0);
  assert.deepEqual(await a.journal(), []);
  await a.upload().expect(201);
});

test('lost reservation acknowledgement releases only that reservation', async t => {
  const a = await artist();
  const original = mongoose.connection.transaction.bind(mongoose.connection);
  const run = t.mock.method(mongoose.connection, 'transaction', async (...args) => {
    await original(...args);
    throw new Error('simulated lost reservation acknowledgement');
  });
  await a.upload().expect(500);
  run.mock.restore();
  assert.deepEqual(await a.journal(), []);
  await a.upload().expect(201);
});

test('lost publish acknowledgement recovers the committed response without deleting playable bytes', async t => {
  const a = await artist();
  const original = mongoose.connection.transaction.bind(mongoose.connection);
  t.mock.method(mongoose.connection, 'transaction', async (...args) => {
    const result = await original(...args);
    if (result?.audioUrl) throw new Error('simulated lost commit acknowledgement');
    return result;
  });
  const { body } = await a.upload(wav(), png).expect(201);
  assert.equal(await Song.countDocuments({ owner: a.owner }), 1);
  assert.deepEqual(await a.journal(), []);
  const audio = await request(app).get(body.audioUrl).expect(200);
  assert.deepEqual(audio.body, wav());
  await request(app).get(body.coverUrl).expect(200);
});

test('legacy GridFS objects survive owner deletion while both URLs, playlists and public results stop exposing the track', async () => {
  const a = await artist(), b = await artist();
  const track = legacy(a.owner);
  const storage = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });
  const original = wav(2_000_002);
  for (const [kind, data, mime] of [['audio', original, 'audio/wav'], ['cover', png, 'image/png']]) {
    const stream = storage.openUploadStream(kind, { metadata: { mime } });
    await new Promise((resolve, reject) => stream.on('error', reject).on('finish', resolve).end(data));
    track[kind + 'File'] = stream.id;
  }
  await Song.collection.insertOne(track);
  const id = String(track._id);
  const liked = await Playlist.create({ name: 'Liked Songs', user: b.owner, isLikes: true, songs: [{ _id: id }] });
  await b.remove(id).expect(404);
  await request(app).head(track.audioUrl).expect(200).expect('Content-Length', String(original.length));
  const part = await request(app).get(track.audioUrl).set('Range', 'bytes=100-199').expect(206)
    .expect('Content-Range', 'bytes 100-199/2000002');
  assert.deepEqual(part.body, original.subarray(100, 200));
  await request(app).get(track.coverUrl).expect(200);
  await a.remove(id).expect(204);
  for (const url of [track.audioUrl, track.coverUrl]) await request(app).get(url).expect(404);
  assert.equal((await Playlist.findById(liked._id)).songs.length, 0);
  assert.equal((await request(app).get('/api/releases').expect(200)).body.some(s => s._id === id), false);
  const [retained] = await a.journal();
  assert.equal(retained.state, 'retained');
  assert.ok(track._id.equals(retained._id));
  for (const [field, expected] of [['audioFile', original], ['coverFile', png]]) {
    assert.ok(track[field].equals(retained[field]));
    const parts = [];
    for await (const chunk of storage.openDownloadStream(track[field])) parts.push(chunk);
    assert.deepEqual(Buffer.concat(parts), expected);
  }
});

test('provider metadata stays private across release, search, library and artist APIs', async () => {
  const a = await artist();
  const track = legacy(a.owner);
  const song = await Song.create({ ...track,
    audioStorage: { provider: 'cloudinary', publicId: 'private-audio', assetId: 'internal',
      secureUrl: 'https://example.test/audio', format: 'mp3', bytes: 42 },
    coverStorage: { provider: 'imagekit', fileId: 'private-cover', path: '/cover.webp', format: 'webp', bytes: 60 },
  });
  const hidden = await Song.findById(song.id).lean();
  assert.ok(!hidden.audioStorage && !hidden.coverStorage);
  const stored = await Song.findById(song.id).select('+audioStorage +coverStorage');
  assert.equal(stored.audioStorage.publicId, 'private-audio');
  assert.equal(stored.coverStorage.fileId, 'private-cover');
  const list = await Playlist.create({ name: 'Test', user: a.owner });
  const api = request(app);
  const saved = await api.post('/api/playlists/' + list.id + '/add-song')
    .set('Authorization', a.auth).send({ song: { _id: song.id } }).expect(200);
  const check = item => {
    assert.equal(item._id, song.id);
    assert.equal(item.audioUrl, track.audioUrl);
    assert.equal(item.coverUrl, track.coverUrl);
    for (const key of ['owner', 'audioStorage', 'coverStorage', 'managedGridFS', 'audioFile', 'coverFile']) {
      assert.equal(Object.hasOwn(item, key), false);
    }
  };
  check(saved.body.songs[0]);
  for (const url of ['/api/releases', '/api/releases/mine', '/api/songs/search?q=' + song.id]) {
    const { body } = await api.get(url).set('Authorization', a.auth).expect(200);
    check(body.find(s => s._id === song.id));
  }
});
