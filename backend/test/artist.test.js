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
  await client.post('/api/auth/signup').send(data).expect(201);
  const link = new URL(latestEmail.match(/href="([^"]+)"/)[1]).pathname;
  await client.get(link).expect(302);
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
  assert.equal(mix.body[0].artist, artistName);
  assert.equal(mix.body.length, 3);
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
