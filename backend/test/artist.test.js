const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');
const request = require('supertest');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = crypto.randomUUID();
process.env.REFRESH_TOKEN_SECRET = crypto.randomUUID();
process.env.REDIS_URL = '';
process.env.FRONTEND_URL = 'http://localhost:5173';
process.env.BACKEND_URL = 'http://localhost:5000';
const app = require('../app');
const mail = require('../services/emailService');
const music = require('../services/musicService');
const User = require('../models/User');
const Snapshot = require('../models/DailyMix');
const { createDailyMix, windowStart } = require('../services/dailyMix');
let db, listener, artist, other;
let latestEmail;
mail.sendEmail = async (_, subject, body) => { latestEmail = body; };
music.searchSongs = async () => [];
music.topSongs = async () => [mockTrack('101', 'Chart artist'), mockTrack('102', 'New artist')];
function mockTrack(id, artist) {
  return { _id: id, artist, title: 'Preview ' + id, coverUrl: 'https://example.test/cover.png',
    audioUrl: 'https://example.test/preview.m4a', preview: true };
}

// Generate a small 1 second PCM WAV so tests do not rely on a bundled music catalog.
const audio = Buffer.alloc(44 + 16000);
audio.write('RIFF');
audio.writeUInt32LE(audio.length - 8, 4);
audio.write('WAVEfmt ', 8);
audio.writeUInt32LE(16, 16);
audio.writeUInt16LE(1, 20);
audio.writeUInt16LE(1, 22);
audio.writeUInt32LE(8000, 24);
audio.writeUInt32LE(16000, 28);
audio.writeUInt16LE(2, 32);
audio.writeUInt16LE(16, 34);
audio.write('data', 36);
audio.writeUInt32LE(16000, 40);
let cover;

async function account(username, role) {
  const data = { username, role, email: username + '@example.org', password: 'SaturnDemo1!' };
  const client = request.agent(app);
  const { body: { challenge } } = await client.post('/api/auth/signup').send(data).expect(200);
  assert.equal(await User.exists({ email: data.email }), null);
  const otp = latestEmail.match(/\b\d{6}\b/)[0];
  await client.post('/api/auth/signup/verify').send({ email: data.email, challenge, otp }).expect(201);
  const { body } = await client.post('/api/auth/login').send(data).expect(200);
  assert.equal(body.user.role, role || 'user');
  return { client, id: body.user.id, auth: 'Bearer ' + body.accessToken };
}

before(async () => {
  cover = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#393529' } }).png().toBuffer();
  db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(db.getUri());
  listener = await account('Listener');
  artist = await account('Star', 'artist');
  other = await account('Other', 'artist');
});
after(async () => {
  await mongoose.disconnect();
  await db?.stop();
});
test('only verified artists can upload and see their studio', async () => {
  await request(app).post('/api/auth/signup').send({ role: 'admin' }).expect(400);
  await request(app).post('/api/releases').expect(401);
  await request(app).post('/api/releases').set('Authorization', listener.auth).attach('audio', Buffer.from('test'), 'test.mp3').expect(403);
  await request(app).get('/api/releases/mine').set('Authorization', listener.auth).expect(403);
  await User.updateOne({ _id: other.id }, { role: 'user' });
  await request(app).post('/api/releases').set('Authorization', other.auth).expect(403);
  await User.updateOne({ _id: other.id }, { role: 'artist' });
  const session = await artist.client.post('/api/auth/refresh').expect(200);
  assert.equal(session.body.user.role, 'artist');
});
test('rejects disguised audio, empty titles and invalid cover data without saving media', async () => {
  const publish = () => request(app).post('/api/releases').set('Authorization', artist.auth);
  await publish().field('title', 'Test').attach('audio', Buffer.from('fake'), 'fake.mp3').expect(400);
  await publish().field('title', ' ').attach('audio', audio, 'recording.wav').expect(400);
  await publish().field('title', 'Test').attach('audio', audio, 'recording.wav').attach('cover', Buffer.from('bad'), 'x.png').expect(400);
  assert.equal(await mongoose.connection.db.collection('media.files').countDocuments(), 0);
});
test('publish, discover, seek, playlist, owner-only removal and cleanup', async () => {
  const { body: song } = await request(app).post('/api/releases').set('Authorization', artist.auth)
    .field('title', 'Orbit [1]').field('genre', 'Ambient').field('album', 'First')
    .attach('audio', audio, 'recording.wav').attach('cover', cover, 'cover.png').expect(201);
  assert.equal(song.artist, 'Star');
  assert.equal(song.duration, 1);
  assert(!song.owner && !song.audioFile);
  for (const url of ['/api/releases', '/api/songs/search?q=%5B1%5D', '/api/songs/search?q=star', '/api/releases/mine']) {
    const list = await request(app).get(url).set('Authorization', artist.auth).expect(200);
    assert.equal(list.body[0]._id, song._id);
  }
  const mix = await request(app).get('/api/songs/daily-mix').set('Authorization', artist.auth).expect(200);
  assert(mix.body.some(t => t._id === song._id));
  const otherSongs = await request(app).get('/api/releases/mine').set('Authorization', other.auth).expect(200);
  assert.equal(otherSongs.body.length, 0);
  await request(app).get(song.coverUrl).expect(200).expect('Content-Type', /image\/webp/);
  const bytes = audio;
  await request(app).head(song.audioUrl).expect(200).expect('Content-Length', String(bytes.length));
  const partial = await request(app).get(song.audioUrl).set('Range', 'bytes=20-119')
    .expect(206).expect('Content-Range', 'bytes 20-119/' + bytes.length);
  assert.deepEqual(partial.body, bytes.subarray(20, 120));
  await request(app).get(song.audioUrl).set('Range', 'bytes=999999999-').expect(416);
  const pl = await request(app).post('/api/playlists').set('Authorization', listener.auth).send({ name: 'Favorites' }).expect(201);
  const url = '/api/playlists/' + pl.body._id + '/add-song';
  await request(app).post(url).set('Authorization', listener.auth).send({ song }).expect(200);
  await request(app).post(url).set('Authorization', listener.auth).send({ song }).expect(400);
  const del = '/api/releases/' + song._id;
  await request(app).delete(del).set('Authorization', other.auth).expect(404);
  await request(app).delete(del).set('Authorization', listener.auth).expect(403);
  await request(app).delete(del).set('Authorization', artist.auth).expect(204);
  await request(app).get(song.audioUrl).expect(404);
  const updated = await request(app).get('/api/songs/daily-mix').set('Authorization', artist.auth).expect(200);
  assert(!updated.body.some(t => t._id === song._id));
  const result = await request(app).get('/api/playlists').set('Authorization', listener.auth);
  assert.equal(result.body[0].songs.length, 0);
  assert.equal(await mongoose.connection.db.collection('media.chunks').countDocuments(), 0);
});
test('external playlist additions preserve chart URLs, search metadata and legacy entries', async () => {
  const Playlist = require('../models/Playlist');
  const legacy = mockTrack('12', 'First');
  delete legacy.preview;
  const saved = { ...legacy, oldMetadata: 'unchanged' };
  const list = await Playlist.create({ name: 'Mixed', user: other.id, songs: [saved] });
  const path = '/api/playlists/' + list.id;
  const add = song => request(app).post(path + '/add-song').set('Authorization', other.auth).send({ song });
  const chart = { ...mockTrack('13', 'Artist & Friends'), genre: 'Pop', album: 'Extended',
    duration: 30, trackUrl: 'https://music.apple.com/us/album/example/1?i=13',
    audioUrl: 'https://audio.example.test/a%2Fb.m4a?x=' + 'a'.repeat(3000) + '&y=%2B',
    coverUrl: 'https://image.example.test/600x600bb.jpg?size=%2F&v=1' };
  const search = mockTrack('14', 'Second');
  const minimal = { ...legacy, _id: '15' };
  for (const song of [chart, search, minimal]) await add(song).expect(200);
  await add(chart).expect(400);
  const library = await request(app).get('/api/playlists').set('Authorization', other.auth).expect(200);
  assert.deepEqual(library.body.find(p => p._id === list.id).songs, [saved, chart, search, minimal]);
  const removed = await request(app).delete(path + '/remove-song/13').set('Authorization', other.auth).expect(200);
  assert.deepEqual(removed.body.songs, [saved, search, minimal]);
});

test('invalid external song fields are rejected without changing the playlist', async () => {
  const list = await request(app).post('/api/playlists').set('Authorization', other.auth)
    .send({ name: 'Validation' }).expect(201);
  const path = '/api/playlists/' + list.body._id + '/add-song';
  const base = mockTrack('22', 'Artist');
  for (const fields of [
    { extra: { nested: true } }, { constructor: 'unexpected' }, { owner: other.id },
    { _id: ' ' }, { title: '' }, { artist: [] }, { audioUrl: 'not a URL' }, { coverUrl: undefined },
    { album: {} }, { genre: 42 }, { trackUrl: ['link'] }, { preview: 'true' },
    { duration: -1 }, { duration: '30' }, { duration: 1.5 },
  ]) {
    await request(app).post(path).set('Authorization', other.auth).send({ song: { ...base, ...fields } }).expect(400);
  }
  for (const [key, max] of Object.entries({ _id: 128, title: 1024, artist: 1024, album: 1024,
    genre: 256, audioUrl: 8192, coverUrl: 8192, trackUrl: 8192 })) {
    const value = (key.endsWith('Url') ? 'https://example.test/' : '').padEnd(max + 1, 'x');
    await request(app).post(path).set('Authorization', other.auth).send({ song: { ...base, [key]: value } }).expect(400);
  }
  const stored = await require('../models/Playlist').findById(list.body._id).lean();
  assert.deepEqual(stored.songs, []);
});

test('verified listeners can enable artist tools on the same account', async () => {
  const r = await listener.client.post('/api/auth/become-artist').set('Authorization', listener.auth)
    .send({ role: 'admin' }).expect(200);
  assert.equal(r.body.user.role, 'artist');
  assert.equal(r.body.user.id, listener.id);
  const pl = await request(app).get('/api/playlists').set('Authorization', 'Bearer ' + r.body.accessToken).expect(200);
  assert.equal(pl.body[0].name, 'Favorites');
});
test('likes do not take over an existing playlist called Liked Songs', async () => {
  const api = request(app);
  const old = await api.post('/api/playlists').set('Authorization', artist.auth).send({ name: 'Liked Songs' }).expect(201);
  const likes = await api.post('/api/playlists/likes').set('Authorization', artist.auth).expect(200);
  const again = await api.post('/api/playlists/likes').set('Authorization', artist.auth).expect(200);
  assert.notEqual(old.body._id, likes.body._id);
  assert.equal(likes.body.isLikes, true);
  assert.equal(likes.body._id, again.body._id);
});
test('upload without artwork gets a default cover and preserves the released audio', async () => {
  const { body: item } = await request(app).post('/api/releases').set('Authorization', artist.auth)
    .field('title', 'Night').attach('audio', audio, 'recording.wav').expect(201);
  assert.equal(item.coverUrl, '/art/orbit.webp');
  const stream = await request(app).get(item.audioUrl).expect(200);
  assert.deepEqual(stream.body, audio);
  await request(app).delete('/api/releases/' + item._id).set('Authorization', artist.auth).expect(204);
});
test('chart, search and Daily Mix use live data, honoring listening history, cache and ownership', async () => {
  let calls = 0;
  music.searchSongs = async query => {
    calls++;
    return [mockTrack('333', query), mockTrack('333', query)];
  };
  const api = request(app);
  await api.get('/api/health').expect(200);
  await api.get('/api/songs/daily-mix').expect(401);
  const chart = await api.get('/api/songs/trending').set('Origin', process.env.FRONTEND_URL)
    .expect('Access-Control-Allow-Origin', process.env.FRONTEND_URL).expect(200);
  assert.deepEqual(chart.body.map(t => t._id), ['101', '102']);
  const denied = await api.get('/api/songs/trending').set('Origin', 'https://unrecognized.example');
  assert(!denied.headers['access-control-allow-origin']);
  const initial = await api.get('/api/songs/daily-mix').set('Authorization', artist.auth).expect(200);
  assert.equal(initial.body.length, 2);
  const artistName = 'Moon & Stars + Friends';
  const search = await api.get('/api/songs/search').query({ q: artistName }).expect(200);
  assert.equal(search.body.length, 1);
  for (let i = 0; i < 2; i++) {
    await api.post('/api/songs/log-play').set('Authorization', artist.auth).send({ artist: artistName }).expect(200);
  }
  assert.deepEqual([...(await User.findById(artist.id)).recentArtists], [artistName]);
  const mix = await api.get('/api/songs/daily-mix').set('Authorization', artist.auth).expect(200);
  assert.deepEqual(mix.body, initial.body);
  const next = createDailyMix({ now: () => Date.now() + 6 * 3600_000 });
  const following = await next(await User.findById(artist.id));
  assert.equal(following.songs[0].artist, artistName);
  assert.equal(following.songs.length, 3);
  const again = await api.get('/api/songs/daily-mix').set('Authorization', artist.auth);
  assert.deepEqual(mix.body, again.body);
  assert.equal(calls, 1);
  const otherMix = await api.get('/api/songs/daily-mix').set('Authorization', other.auth);
  assert(!otherMix.body.some(track => track.artist === artistName));
});
test('iTunes outage still returns uploaded matches and unpublishing is immediately reflected', async () => {
  music.searchSongs = async () => { throw new Error('Unavailable'); };
  const api = request(app);
  const { body: item } = await api.post('/api/releases').set('Authorization', artist.auth)
    .field('title', 'Offgrid').attach('audio', audio, 'test.wav').expect(201);
  const local = await api.get('/api/songs/search?q=Offgrid').expect('X-Saturn-Catalog', 'partial').expect(200);
  assert.equal(local.body[0]._id, item._id);
  await api.delete('/api/releases/' + item._id).set('Authorization', artist.auth).expect(204);
  await api.get('/api/songs/search?q=Offgrid').expect(503);
});

test('cloud admissions reject WAV disguised as MP3 and unsupported media before provider setup', async t => {
  const runtime = require('../services/mediaRuntime');
  const { CapacityError } = require('../services/mediaCapacity');
  const setup = t.mock.method(runtime, 'uploads', () => { throw new CapacityError(); });
  const previous = process.env.SATURN_MEDIA_UPLOAD_MODE;
  t.after(() => {
    if (previous == null) delete process.env.SATURN_MEDIA_UPLOAD_MODE;
    else process.env.SATURN_MEDIA_UPLOAD_MODE = previous;
  });
  process.env.SATURN_MEDIA_UPLOAD_MODE = 'cloud';
  await request(app).get('/api/releases/mine').set('Authorization', artist.auth)
    .expect('X-Saturn-Audio-Format', 'mp3').expect(200);
  const send = (bytes, name) => request(app).post('/api/releases').set('Authorization', artist.auth)
    .field('title', 'Fixture').attach('audio', bytes, name);
  for (const [bytes, name] of [[audio, 'test.mp3'], [audio, 'test.wav'], [Buffer.alloc(100), 'test.m4a']]) {
    const result = await send(bytes, name).expect(400);
    assert.match(result.body.message, /MP3/);
  }
  assert.equal(setup.mock.callCount(), 0);
  const frame = Buffer.alloc(417);
  frame.writeUInt32BE(0xfffb9000); // MPEG-1 Layer III, 128 kbps, 44.1 kHz
  await send(Buffer.concat(Array(40).fill(frame)), 'test.mp3').expect(503);
  assert.equal(setup.mock.callCount(), 1);
});

test('IST windows change at midnight, 06, noon and 18 across the year boundary', () => {
  for (const hour of ['00', '06', '12', '18']) {
    const start = Date.parse('2027-01-01T' + hour + ':00:00+05:30');
    assert.equal(windowStart(start - 1), start - 21600000);
    assert.equal(windowStart(start), start);
    assert.equal(windowStart(start + 21599999), start);
  }
});

function fakeRedis() {
  const values = new Map();
  return {
    isReady: true, values,
    withAbortSignal() { return this; },
    async get(key) { return values.get(key) || null; },
    async setEx(key, ttl, value) {
      this.ttl = ttl;
      values.set(key, value);
    },
  };
}

test('concurrent readers converge on one durable order across instances, outage and restart', async () => {
  const cache = fakeRedis();
  const account = { id: String(new mongoose.Types.ObjectId()) };
  let time = windowStart(Date.now()) + 21600000;
  const now = () => time;
  let calls = 0;
  const generate = async () => ({ songs: [mockTrack(String(++calls), 'Choice')], partial: false });
  const a = createDailyMix({ cache, generate, now });
  const b = createDailyMix({ cache, generate, now });
  const results = await Promise.all(Array.from({ length: 24 }, (_, n) => (n % 2 ? a : b)(account)));
  for (const result of results) assert.deepEqual(result, results[0]);
  assert.ok(calls <= 2);
  const id = account.id + ':' + time;
  const saved = await Snapshot.findById(id).lean();
  assert.deepEqual(saved.items, results[0].songs);
  assert.equal(saved.expiresAt.getTime(), time + 21600000);
  assert.ok((await Snapshot.collection.indexes()).some(i => i.key.expiresAt && i.expireAfterSeconds === 0));
  assert.equal(cache.ttl, 21600);
  const broken = { isReady: true, withAbortSignal() { throw Error('disconnected'); } };
  const restart = createDailyMix({ cache: broken, now, generate: assert.fail });
  assert.deepEqual(await restart(account), results[0]);
  cache.values.clear();
  assert.deepEqual(await a(account), results[0]);
  assert.equal(cache.values.size, 1);
  const otherUser = await b({ id: String(new mongoose.Types.ObjectId()) });
  assert.notDeepEqual(otherUser, results[0]);
  time += 21600000;
  assert.notDeepEqual(await createDailyMix({ cache: broken, generate, now })(account), results[0]);
});

test('Redis hits recheck local ownership, verified artist status and deletion without reordering', async t => {
  const Song = require('../models/Song');
  const local = await Song.create({ owner: other.id, artist: 'Other', title: 'Private',
    audioUrl: '/audio', coverUrl: '/cover' });
  const cache = fakeRedis();
  const account = { id: String(new mongoose.Types.ObjectId()) };
  const external = [mockTrack('78', 'First'), mockTrack('79', 'Last')];
  const mix = createDailyMix({ cache, now: () => windowStart(Date.now()) + 21600000,
    generate: async () => ({ songs: [external[0], local, external[1]], partial: false }) });
  const initial = await mix(account);
  assert.equal(initial.songs.length, 3);
  assert.equal(initial.songs[1].owner, undefined);
  assert.deepEqual(JSON.parse([...cache.values.values()][0]).items[1], { _id: String(local.id) });
  t.mock.method(Snapshot, 'findById', () => assert.fail('unexpected Mongo snapshot lookup'));
  await User.updateOne({ _id: other.id }, { role: 'user' });
  assert.deepEqual((await mix(account)).songs, external);
  await User.updateOne({ _id: other.id }, { role: 'artist' });
  await Song.updateOne({ _id: local.id }, { $unset: { owner: 1 } });
  assert.deepEqual((await mix(account)).songs, external);
  await Song.updateOne({ _id: local.id }, { owner: other.id });
  assert.equal((await mix(account)).songs.length, 3);
  await local.deleteOne();
  assert.deepEqual((await mix(account)).songs, external);
});

test('already issued signup links still verify until their original expiry', async () => {
  const jwt = require('jsonwebtoken');
  const details = { purpose: 'signup', role: 'user', username: 'Legacy', email: 'legacy@example.org',
    password: await require('bcryptjs').hash(crypto.randomUUID(), 4) };
  const verify = seconds => request(app).get('/api/auth/verify/' +
    jwt.sign(details, process.env.JWT_SECRET, { expiresIn: seconds }));
  await verify(-1).expect(400);
  await verify(-1).set('Accept', 'text/html').expect(302)
    .expect('Location', process.env.FRONTEND_URL + '/auth?verified=0');
  assert.equal(await User.exists({ email: details.email }), null);
  await verify(60).expect(302);
  assert.equal((await User.findOne({ email: details.email })).password, details.password);
});
