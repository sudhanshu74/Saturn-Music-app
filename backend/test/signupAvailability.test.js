const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server-core');
const request = require('supertest');
const redis = require('redis');

// The real app loads its shared cache at startup. Substitute only its client,
// before loading any routes, and count even attempts to check cache readiness.
let db, app, ready, touches, code;
const client = new EventEmitter();
client.connect = async () => {};
Object.defineProperty(client, 'isReady', { get() { touches++; return ready; } });
client.withAbortSignal = client.get = client.eval = client.set = () => {
  touches++;
  throw Error('Redis unavailable');
};

before(async t => {
  Object.assign(process.env, {
    NODE_ENV: 'test', REDIS_URL: 'redis://127.0.0.1:1', JWT_SECRET: randomUUID(),
    REFRESH_TOKEN_SECRET: randomUUID(), BACKEND_URL: 'http://localhost:5000', FRONTEND_URL: 'http://localhost:5173',
  });
  t.mock.method(redis, 'createClient', () => client);
  app = require('../app');
  assert.equal(require('../config/redis'), client);
  require('../services/emailService').sendEmail = async (_, subject, body) => {
    code = body.match(/\b\d{6}\b/)[0];
  };
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  await require('../models/User').init();
});
after(async () => { await mongoose.disconnect(); await db?.stop(); });

for (const mode of ['disconnected', 'commands fail', 'outage during signup']) {
  test('registration, login and password reset bypass Redis when ' + mode, async t => {
    ready = mode !== 'disconnected';
    touches = 0;
    let time = Date.now();
    t.mock.method(Date, 'now', () => time);
    const post = (path, body) => request(app).post('/api/auth/' + path).send(body);
    const email = randomUUID() + '@example.invalid';
    const password = randomUUID() + 'A7!';
    const role = mode === 'disconnected' ? 'user' : 'artist';
    const first = await post('signup', { email, password, username: 'Fixture', role }).expect(200);
    const challenge = first.body.challenge;
    if (mode === 'outage during signup') ready = false;
    time += 60000;
    await post('signup/resend', { email, challenge }).expect(200);
    await post('signup/verify', { email, challenge, otp: code }).expect(201);
    const login = await post('login', { email, password }).expect(200);
    assert.equal(login.body.user.role, role);
    await post('forgot-password', { email }).expect(200);
    const newPassword = randomUUID() + 'B8#';
    await post('reset-password', { email, otp: code, newPassword }).expect(200);
    await post('login', { email, password: newPassword }).expect(200);
    assert.equal(touches, 0);
  });
}
