const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server-core');
const request = require('supertest');
delete process.env.REDIS_URL;
Object.assign(process.env, { NODE_ENV: 'test', JWT_SECRET: randomUUID(),
  REFRESH_TOKEN_SECRET: randomUUID(), BACKEND_URL: 'http://localhost:5000', FRONTEND_URL: 'http://localhost:5173' });
const SignupChallenge = require('../models/SignupChallenge');
const { createChallenges, digest } = require('../services/signupOtp');
const app = require('../app');
const mail = require('../services/emailService');
const User = require('../models/User');
let db, code;
const post = (path, body) => request(app).post('/api/auth/signup' + path).send(body);
const data = () => ({ username: 'Listener', email: randomUUID() + '@example.invalid', password: randomUUID() + 'Z1!' });
const invalid = { status: 400 };
const limited = { status: 429 };
const email = 'fixture@example.invalid';
const start = { sealed: 'encrypted fixture' };

before(async () => {
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  await Promise.all([User.init(), SignupChallenge.init()]);
  mail.sendEmail = async (_, subject, message, html) => {
    code = message.match(/\b\d{6}\b/)[0];
    assert.ok(html.includes(code) && html.includes('15 minutes') && !html.includes('href='));
  };
});
beforeEach(async () => { await SignupChallenge.deleteMany({}); });
after(async () => { await mongoose.disconnect(); await db.stop(); });

function fixture() {
  let time = Date.now();
  const now = () => time;
  return { ...createChallenges(now), advance: ms => { time += ms; } };
}

test('signup, resend, verification and login work with no REDIS_URL', async t => {
  assert.equal(process.env.REDIS_URL, undefined);
  assert.equal(require('../config/redis'), null);
  const details = data();
  const first = await register(details);
  const future = Date.now() + 61000;
  t.mock.method(Date, 'now', () => future);
  await post('/resend', first).expect(200);
  assert.ok(code !== first.otp);
  await post('/verify', first).expect(400);
  await post('/verify', { ...first, otp: code }).expect(201);
  await request(app).post('/api/auth/login').send(details).expect(200);
});

test('unique email digest serializes concurrent first sends and replacements across instances', async () => {
  let time = Date.now();
  const clients = Array.from({ length: 8 }, () => createChallenges(() => time));
  const race = () => Promise.allSettled(clients.map((c, i) =>
    c.issue(i % 2 ? email.toUpperCase() : email, start)));
  for (let i = 1; i <= 6; i++) {
    const results = await race();
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.ok(results.every(r => r.status === 'fulfilled' || r.reason.status === 429));
    assert.equal(await SignupChallenge.countDocuments(), 1);
    assert.equal((await SignupChallenge.findById(digest('email', email))).sends.length, i);
    time += 60000;
  }
  assert.ok((await race()).every(r => r.status === 'rejected' && r.reason.status === 429));
});

test('concurrent misses keep all five attempts and remove the proof at the limit', async () => {
  const { challenge, code } = await createChallenges().issue(email, start);
  await Promise.all(Array.from({ length: 4 }, () =>
    assert.rejects(createChallenges().consume(email, challenge, '000000'), invalid)));
  assert.equal((await SignupChallenge.findOne()).attempts, 4);
  await assert.rejects(createChallenges().consume(email, challenge, '000000'), invalid);
  await assert.rejects(createChallenges().consume(email, challenge, code), invalid);
  const spent = await SignupChallenge.findOne().lean();
  assert.ok(!spent.sealed && !spent.used && !spent.id);
  assert.equal(spent.sends.length, 1);
});

test('TTL covers the last send while explicit expiration blocks a proof still in MongoDB', async () => {
  const indexes = await SignupChallenge.collection.indexes();
  assert.ok(indexes.some(i => i.key._id === 1));
  assert.ok(indexes.some(i => i.key.purgeAt === 1 && i.expireAfterSeconds === 0));
  const c = fixture();
  const { challenge } = await c.issue(email, start);
  c.advance(899000);
  const { code } = await c.issue(email, { challenge });
  const row = await SignupChallenge.findOne().lean();
  assert.equal(row.expires.getTime(), row.sends[0] + 900000);
  assert.equal(row.purgeAt.getTime(), row.sends[1] + 900000);
  c.advance(1000);
  await assert.rejects(c.consume(email, challenge, code), invalid);
  await assert.rejects(c.issue(email, { challenge }), invalid);
  assert.equal(await SignupChallenge.countDocuments(), 1);
});

test('database deadline fences a consume delayed between its read and write', async t => {
  const c = createChallenges();
  const { challenge, code } = await c.issue(email, start);
  const replace = SignupChallenge.replaceOne.bind(SignupChallenge);
  t.mock.method(SignupChallenge, 'replaceOne', async (filter, ...args) => {
    await SignupChallenge.updateOne({ _id: filter._id }, { expires: new Date(Date.now() - 1000) });
    return replace(filter, ...args);
  });
  await assert.rejects(c.consume(email, challenge, code), invalid);
  assert.equal((await SignupChallenge.findOne()).id, challenge);
});

test('MongoDB read or write failure cannot issue a code or verify an account', async t => {
  const details = data();
  const fail = () => { throw Error('unavailable'); };
  const create = t.mock.method(SignupChallenge, 'create', fail);
  const delivery = t.mock.method(mail, 'sendEmail', () => assert.fail());
  await post('', details).expect(503);
  assert.equal(delivery.mock.callCount(), 0);
  create.mock.restore();
  delivery.mock.restore();
  const input = await register(details);
  const find = t.mock.method(SignupChallenge, 'findOne', fail);
  await post('/verify', input).expect(503);
  find.mock.restore();
  t.mock.method(SignupChallenge, 'replaceOne', fail);
  await post('/verify', input).expect(503);
  assert.equal(await User.exists({ email: details.email }), null);
});

test('60 second cooldown, three resends, replacement and original deadline', async () => {
  const c = fixture();
  const first = await c.issue(email, start);
  const resend = () => c.issue(email, { challenge: first.challenge });
  c.advance(59999);
  await assert.rejects(resend(), limited);
  await assert.rejects(c.issue(email, start), limited);
  c.advance(1);
  const next = await resend();
  assert.ok(first.code !== next.code);
  await assert.rejects(c.consume(email, first.challenge, first.code), invalid);
  c.advance(60000);
  await resend();
  c.advance(60000);
  const last = await resend();
  c.advance(60000);
  await assert.rejects(resend(), limited);
  c.advance(660000);
  await assert.rejects(c.consume(email, last.challenge, last.code), invalid);
});
test('five cumulative incorrect attempts lock even across resend', async () => {
  const c = fixture();
  const { challenge } = await c.issue(email, start);
  for (let i=0; i<4; i++) await assert.rejects(c.consume(email, challenge, '000000'), invalid);
  c.advance(60000);
  const last = await c.issue(email, { challenge });
  await assert.rejects(c.consume(email, challenge, '000000'), invalid);
  await assert.rejects(c.consume(email, challenge, last.code), invalid);
});
test('resend and verification races each admit one winner and reject replay', async () => {
  const c = fixture();
  const { challenge } = await c.issue(email, start);
  c.advance(60000);
  const race = async fn => {
    const results = await Promise.allSettled(Array.from({ length: 5 }, fn));
    const winners = results.filter(r => r.status === 'fulfilled');
    assert.equal(winners.length, 1);
    return winners[0].value;
  };
  const next = await race(() => c.issue(email, { challenge }));
  await assert.rejects(c.consume('other@example.invalid', challenge, next.code), invalid);
  await race(() => c.consume(email, challenge, next.code));
  await assert.rejects(c.consume(email, challenge, next.code), invalid);
});
test('failed email delivery creates no user', async t => {
  t.mock.method(mail, 'sendEmail', async () => { throw Error(); });
  const details = data();
  await post('', details).expect(502);
  assert.equal(await User.exists({ email: details.email }), null);
});
async function register(details) {
  const { body } = await post('', details).expect(200).expect('Cache-Control', 'no-store');
  assert.deepEqual(Object.keys(body).sort(), ['challenge', 'message']);
  return { challenge: body.challenge, otp: code, email: details.email };
}
test('confirmed write with lost acknowledgement reconciles by exact ID, no privilege or duplicate', async t => {
  const details = data();
  const input = await register(details);
  const save = User.prototype.save;
  t.mock.method(User.prototype, 'save', async function(options) {
    await save.call(this, options);
    throw Error();
  });
  await post('/verify', { ...input, role: 'artist' }).expect(201);
  await post('/verify', input).expect(400);
  await post('', details).expect(400);
  assert.equal((await User.findOne({ email: details.email })).role, 'user');
  assert.equal(await User.countDocuments({ email: details.email }), 1);
});
test('database failure burns the code and requires fresh signup', async t => {
  const details = data();
  const input = await register(details);
  t.mock.method(User.prototype, 'save', async () => { throw Error(); });
  await post('/verify', input).expect(503);
  await post('/verify', input).expect(400);
  assert.equal(await User.exists({ email: details.email }), null);
});
test('demo codes work only with explicit demo mode and never send mail', async t => {
  app.locals.demo = true;
  t.after(() => { app.locals.demo = false; });
  const mock = t.mock.method(mail, 'sendEmail', () => assert.fail());
  const details = data();
  const { body } = await post('', details).expect(200);
  const otp = body.message.match(/\b\d{6}\b/)[0];
  await post('/verify', { email: details.email, challenge: body.challenge, otp }).expect(201);
  assert.equal(mock.mock.callCount(), 0);
});

test('late resend cannot extend verification or bypass cooldown at expiry', async () => {
  const c = fixture();
  const { challenge } = await c.issue(email, start);
  c.advance(899000);
  const late = await c.issue(email, { challenge });
  c.advance(1000);
  await assert.rejects(c.consume(email, challenge, late.code), invalid);
  await assert.rejects(c.issue(email, start), limited);
  c.advance(59000);
  await c.issue(email, start);
});

test('restarting challenges still shares the rolling email limit', async () => {
  const c = fixture();
  for (let i = 0; i < 6; i++) {
    await c.issue(email, start);
    c.advance(60000);
  }
  await assert.rejects(c.issue(email, start), limited);
  c.advance(540000);
  await c.issue(email, start);
});

test('a concurrent resend and correct proof cannot both win', async () => {
  const c = fixture();
  const { challenge, code } = await c.issue(email, start);
  c.advance(60000);
  const results = await Promise.allSettled([c.issue(email, { challenge }), c.consume(email, challenge, code)]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  await assert.rejects(c.consume(email, challenge, code), invalid);
});

test('unavailable verification cannot spend the login attempt allowance', async t => {
  t.mock.method(SignupChallenge, 'findOne', () => { throw Error('offline'); });
  const details = data();
  for (let i = 0; i < 10; i++) {
    await post('/verify', details).set('X-Forwarded-For', '192.0.2.99').expect(503);
  }
  await post('/verify', details).set('X-Forwarded-For', '192.0.2.99').expect(429);
  await request(app).post('/api/auth/login').set('X-Forwarded-For', '192.0.2.99').send(details).expect(400);
});

test('signup enforces 72 UTF-8 bytes, seals the bcrypt hash and consumes a single registration', async () => {
  const details = { ...data(), password: 'A1!' + 'a'.repeat(67) + 'é' };
  const record = () => SignupChallenge.findById(digest('email', details.email)).lean();
  const signup = body => post('', body).set('X-Forwarded-For', '192.0.2.79');
  await signup({ ...details, password: details.password + 'x' }).expect(400);
  assert.equal(await record(), null);
  const { body: { challenge } } = await signup(details).expect(200);
  assert.equal(await User.exists({ email: details.email }), null);
  const state = await record();
  assert.equal(state.used.length, 1);
  assert.ok(state.used[0] === digest('signup', details.email, challenge, code));
  const raw = JSON.stringify(state);
  assert.ok(!raw.includes('"' + code + '"') && !raw.includes(details.email) && !raw.includes(details.password));
  const crypto = require('node:crypto');
  const key = crypto.hkdfSync('sha256', process.env.JWT_SECRET, '', 'saturn/signup/v1', 32);
  const bytes = Buffer.from(state.sealed, 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  const pending = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]));
  assert.ok(await require('bcryptjs').compare(details.password, pending.password));
  const proof = { email: details.email, otp: code, challenge };
  const verify = () => post('/verify', proof).set('X-Forwarded-For', '192.0.2.79');
  const results = await Promise.all([verify(), verify()]);
  assert.deepEqual(results.map(r => r.status).sort(), [201, 400]);
  assert.equal(await User.countDocuments({ email: details.email, isVerified: true }), 1);
  const spent = await record();
  assert.ok(!spent.sealed && !spent.used && !spent.id && !spent.expires);
  assert.equal(spent.sends.length, 1);
  await verify().expect(400);
});

test('sealed signup links from the previous production flow keep their signed deadline', async () => {
  const crypto = require('node:crypto');
  const jwt = require('jsonwebtoken');
  const details = { ...data(), password: await require('bcryptjs').hash(randomUUID(), 4), role: 'artist' };
  const key = crypto.hkdfSync('sha256', process.env.JWT_SECRET, '', 'saturn/signup/v1', 32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(details)), cipher.final()]);
  const sealed = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
  const follow = expiresIn => request(app).get('/api/auth/verify/' +
    jwt.sign({ purpose: 'signup', sealed }, process.env.JWT_SECRET, { expiresIn }));
  await follow(-1).expect(400);
  assert.equal(await User.exists({ email: details.email }), null);
  await follow(60).expect('Referrer-Policy', 'no-referrer').expect('Cache-Control', 'no-store').expect(302);
  assert.ok(await User.exists({ email: details.email, isVerified: true, role: 'artist' }));
});
