// Run from the updated Saturn repository root. Supply a separate copy of the old repository.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const { createRequire } = require('node:module');

if (!process.argv[2]) throw new Error('Pass the path to a separate checkout of the original repository.');
const current = createRequire(path.resolve('backend/app.js'));
const legacy = createRequire(path.resolve(process.argv[2], 'backend/server.js'));
if (legacy('mongoose') === current('mongoose')) throw new Error('Use separate installs for both versions.');

const key = () => randomBytes(32).toString('hex');
Object.assign(process.env, {
  JWT_SECRET: key(), REFRESH_TOKEN_SECRET: key(), NODE_ENV: 'production', REDIS_URL: '',
  FRONTEND_URL: 'https://app.example.test', BACKEND_URL: 'https://api.example.test',
});
const { MongoMemoryServer } = current('mongodb-memory-server-core');
const request = current('supertest');

// Mount the original route modules without running the production bootstrap or loading .env.
function legacyApp() {
  const express = legacy('express');
  const app = express();
  app.set('trust proxy', 1);
  app.use(legacy('cors')({ origin: process.env.FRONTEND_URL, credentials: true }));
  app.use(express.json());
  app.use(legacy('cookie-parser')());
  app.use('/api/auth', legacy('./routes/auth'));
  app.use('/api/playlists', legacy('./routes/playlists'));
  return app;
}

test('listener session survives the API update with the same database and keys', async t => {
  const password = key() + 'A!4', email = 'migration@example.test';
  const old = legacyApp(), latest = current('./app');
  const db = await MongoMemoryServer.create();
  const uri = db.getUri('saturn_migration');
  const start = Math.floor(Date.now() / 1000) * 1000;
  let offset = 0;
  t.mock.method(Date, 'now', () => start + offset);
  try {
    await legacy('mongoose').connect(uri);
    const user = await legacy('./models/User').create({
      username: 'Migration', email, password: await legacy('bcryptjs').hash(password, 4), isVerified: true,
    });
    const song = { _id: '202', title: 'First', artist: 'Test', audioUrl: 'https://example.test/song.m4a', coverUrl: 'https://example.test/art.jpg' };
    await legacy('./models/Playlist').create({ user: user.id, name: 'Old playlist', songs: [song] });
    const login = await request(old).post('/api/auth/login').send({ email, password }).expect(200);
    const cookie = login.headers['set-cookie'][0].split(';')[0];
    const access = login.body.accessToken;
    await legacy('mongoose').disconnect();

    await current('mongoose').connect(uri);
    const playlists = token => request(latest).get('/api/playlists').set('Authorization', 'Bearer ' + token);
    const refresh = () => request(latest).post('/api/auth/refresh').set('Cookie', cookie);
    const before = await playlists(access).expect(200);
    assert.ok(before.body.some(p => p.name === 'Old playlist'));

    offset = 901000;
    await playlists(access).expect(401);
    const response = await refresh().expect(200);
    assert.equal(response.body.user.id, user.id);
    assert.equal(response.body.user.role, 'user');
    const after = await playlists(response.body.accessToken).expect(200);
    assert.ok(after.body.some(p => p.name === 'Old playlist'));
    assert.deepEqual(after.body.find(p => p.name === 'Old playlist').songs, [song]);
    const renewed = response.headers['set-cookie'].find(h => /^jwt_refresh=[^;]/.test(h)).split(';')[0];
    assert.ok(renewed !== cookie);
    await refresh().expect(403);
    const migrated = await current('./models/User').findById(user.id);
    assert.ok(migrated.refreshTokens.length === 1 && migrated.refreshTokens[0].startsWith('v2:'));
    await request(latest).post('/api/auth/logout').set('Cookie', renewed).expect(200);
    await playlists(response.body.accessToken).expect(401);
    await request(latest).post('/api/auth/refresh').set('Cookie', renewed).expect(403);
  } finally {
    await legacy('mongoose').disconnect();
    await current('mongoose').disconnect();
    await db.stop();
  }
});
