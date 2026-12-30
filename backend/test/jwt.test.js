// Regression tests for Saturn's public login, token renewal and logout contract.
// Run in a separate Node test process against an isolated MongoDB database.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server-core');

process.env.NODE_ENV = 'production';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.REFRESH_TOKEN_SECRET = randomBytes(32).toString('hex');
process.env.FRONTEND_URL = 'https://app.saturn-client.test';
process.env.BACKEND_URL = 'https://api.saturn-server.test';
process.env.REDIS_URL = '';
process.env.EXTRA_FRONTEND_ORIGINS = '';
const app = require('../app');
const User = require('../models/User');
const mail = require('../services/emailService');
const { digest } = require('../services/signupOtp');
const password = randomUUID() + 'A1!';
let database, hash, user, testId = 0;
const accessSeconds = 15 * 60;
const refreshSeconds = 7 * 24 * 60 * 60;
const accessClaims = token => jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
const refreshClaims = token => jwt.verify(token, process.env.REFRESH_TOKEN_SECRET, { algorithms: ['HS256'] });

before(async () => {
  database = await MongoMemoryServer.create();
  await mongoose.connect(database.getUri('saturn_jwt_tests'));
  hash = await bcrypt.hash(password, 4);
  mail.sendEmail = async () => {};
});
after(async () => {
  await mongoose.disconnect();
  await database?.stop();
});
beforeEach(async () => {
  testId++;
  user = await User.create({
    email: 'listener' + testId + '@example.test', username: 'Listener ' + testId,
    password: hash, isVerified: true,
  });
});

// Use a different test client address per case so login limits remain enabled.
const post = route => request(app).post('/api/auth/' + route).set('X-Forwarded-For', '192.0.2.' + testId);
const refresh = cookie => post('refresh').set('Cookie', cookie);
function newCookie(response) {
  const header = response.headers['set-cookie']?.find(h => /^jwt_refresh=[^;]/.test(h));
  assert.ok(header, 'Expected a rotated refresh cookie');
  return header.split(';')[0];
}
const playlists = token => request(app).get('/api/playlists').set('Authorization', 'Bearer ' + token);
async function login(secret = password) {
  const response = await post('login').send({ email: user.email, password: secret }).expect(200);
  const header = response.headers['set-cookie']?.find(value => value.startsWith('jwt_refresh='));
  assert.ok(header, 'Expected a refresh cookie');
  const cookie = header.split(';')[0];
  return { header, cookie, raw: cookie.slice('jwt_refresh='.length), access: response.body.accessToken, body: response.body };
}
function clock(t) {
  // Only this test process sees the simulated time. Real signing and verification stay enabled.
  const start = Math.floor(Date.now() / 1000) * 1000;
  let elapsed = 0;
  t.mock.method(Date, 'now', () => start + elapsed * 1000);
  return seconds => { elapsed = seconds; };
}

test('login issues a 15-minute access JWT and a separate 7-day HttpOnly HTTPS refresh cookie', async () => {
  const { access, raw, header, body } = await login();
  const a = accessClaims(access), r = refreshClaims(raw);
  assert.ok(a.sid && a.sid === r.sid);
  assert.equal(r.purpose, 'refresh');
  assert.equal(a.id, user.id);
  assert.equal(a.role, 'user');
  assert.equal(r.id, user.id);
  assert.equal(a.exp - a.iat, accessSeconds);
  assert.equal(r.exp - r.iat, refreshSeconds);
  assert.ok(!JSON.stringify(body).includes(raw));
  for (const field of ['HttpOnly', 'Secure', 'SameSite=None', 'Partitioned', 'Max-Age=604800', 'Path=/']) {
    assert.ok(header.split('; ').includes(field), 'Missing cookie setting ' + field);
  }
  const entries = (await User.findById(user.id)).refreshTokens;
  assert.equal(entries.length, 1);
  assert.ok(/^v2:[a-f0-9]{32}:[a-f0-9]{64}$/.test(entries[0]) && !entries[0].includes(raw));
  await playlists(access).expect(200);
});

test('an unverified account or incorrect password receives no tokens', async () => {
  const wrong = await post('login').send({ email: user.email, password: 'wrong' }).expect(400);
  await User.updateOne({ _id: user.id }, { isVerified: false });
  const pending = await post('login').send({ email: user.email, password }).expect(403);
  for (const response of [wrong, pending]) {
    assert.ok(!response.body.accessToken && !response.headers['set-cookie']);
  }
  assert.equal((await User.findById(user.id)).refreshTokens.length, 0);
});

test('missing and invalid credentials are rejected and the two token types cannot be exchanged', async () => {
  const { access, raw } = await login();
  await request(app).get('/api/playlists').expect(401);
  await playlists('invalid').expect(401);
  await playlists(raw).expect(401);
  await post('refresh').expect(401);
  for (const cookie of ['jwt_refresh=invalid', 'jwt_refresh=' + access]) {
    const res = await refresh(cookie);
    assert.ok([401, 403].includes(res.status) && !res.body.accessToken);
  }
});

test('access succeeds at 14:59, expires at 15:00 and refresh restores authorized access', async t => {
  const at = clock(t);
  const { access, cookie } = await login();
  at(accessSeconds - 1);
  await playlists(access).expect(200);
  at(accessSeconds);
  await playlists(access).expect(401);
  const { body } = await refresh(cookie).expect(200);
  assert.ok(body.accessToken !== access);
  const updated = accessClaims(body.accessToken);
  assert.equal(updated.id, user.id);
  assert.equal(updated.exp - updated.iat, accessSeconds);
  await playlists(body.accessToken).expect(200);
});

test('refresh works one second before day seven and fails at the expiry boundary', async t => {
  const at = clock(t);
  const { cookie } = await login();
  at(refreshSeconds - 1);
  const renewal = await refresh(cookie).expect(200);
  const latest = newCookie(renewal);
  await playlists(renewal.body.accessToken).expect(200);
  at(refreshSeconds);
  await playlists(renewal.body.accessToken).expect(401);
  const expired = await refresh(latest).expect(401);
  assert.ok(!expired.body.accessToken);
});

test('logout clears only the current refresh session and preserves another device', async t => {
  const at = clock(t);
  const first = await login();
  at(2);
  const second = await login();
  const out = await post('logout').set('Cookie', first.cookie).expect(200);
  assert.ok(out.headers['set-cookie']?.some(value => value.startsWith('jwt_refresh=;') && value.includes('1970')));
  await refresh(first.cookie).expect(403);
  await playlists(first.access).expect(401);
  await playlists(second.access).expect(200);
  await refresh(second.cookie).expect(200);
  const active = (await User.findById(user.id)).refreshTokens;
  assert.equal(active.length, 1);
});

test('the sixth login retires the oldest of five refresh sessions', async t => {
  const at = clock(t);
  const sessions = [];
  for (let i = 0; i < 6; i++) {
    at(i);
    sessions.push(await login());
  }
  assert.equal((await User.findById(user.id)).refreshTokens.length, 5);
  await refresh(sessions[0].cookie).expect(403);
  await playlists(sessions[0].access).expect(401);
  for (const session of sessions.slice(1)) await refresh(session.cookie).expect(200);
});

test('unexpired legacy reset code works once during rollout', async () => {
  const otp = String(require('node:crypto').randomInt(100000, 1000000));
  await User.updateOne({ _id: user.id }, { resetPasswordOtp: otp, resetPasswordExpires: Date.now() + 60000 });
  const body = { email: user.email, otp, newPassword: randomUUID() + 'Z7#' };
  await post('reset-password').send(body).expect(200);
  await post('reset-password').send(body).expect(400);
});

test('password reset revokes all refresh sessions and replaces the old password', async t => {
  const at = clock(t);
  const first = await login();
  at(1);
  const second = await login();
  const newPassword = randomUUID() + 'Z7#';
  let otp;
  t.mock.method(mail, 'sendEmail', async (_, subject, text) => { otp = text.match(/\b\d{6}\b/)[0]; });
  await post('forgot-password').send({ email: user.email }).expect(200);
  const stored = await User.findById(user.id);
  assert.ok(otp && stored.resetPasswordOtp === digest('reset', user.email, otp));
  assert.equal(stored.resetPasswordExpires.getTime() - Date.now(), 600000);
  await post('reset-password').send({ email: user.email, otp, newPassword }).expect(200);
  assert.equal((await User.findById(user.id)).refreshTokens.length, 0);
  await refresh(first.cookie).expect(403);
  await refresh(second.cookie).expect(403);
  await post('login').send({ email: user.email, password }).expect(400);
  await login(newPassword);
  await playlists(first.access).expect(401);
  await playlists(second.access).expect(401);
});

function recovery(t) {
  const at = clock(t);
  const codes = [];
  t.mock.method(mail, 'sendEmail', async (_, subject, text) => { codes.push(text.match(/\b\d{6}\b/)[0]); });
  const send = () => post('forgot-password').send({ email: user.email }).expect('Cache-Control', 'no-store').expect(200);
  const verify = (otp, newPassword = randomUUID() + 'Z7#') =>
    post('reset-password').send({ email: user.email, otp, newPassword });
  return { at, codes, send, verify };
}

test('parallel reset sends share one cooldown and resending preserves failed attempts', async t => {
  const { at, send, codes, verify } = recovery(t);
  let value = 100000;
  t.mock.method(require('node:crypto'), 'randomInt', () => ++value);
  const responses = await Promise.all(Array.from({ length: 4 }, send));
  assert.equal(codes.length, 1);
  for (const response of responses) assert.deepEqual(response.body, responses[0].body);
  for (let i = 0; i < 3; i++) await verify('000000').expect(400);
  at(59);
  await send();
  assert.equal(codes.length, 1);
  at(60);
  await Promise.all([send(), send()]);
  assert.equal(codes.length, 2);
  await verify(codes[0]).expect(400);
  assert.equal((await User.findById(user.id)).resetPasswordAttempts, 4);
  await verify('000000').expect(400);
  await verify(codes[1]).expect(400);
  at(120);
  await send();
  assert.equal(codes.length, 2);
  at(660);
  await send();
  assert.equal(codes.length, 3);
  await verify(codes[2]).expect(200);
});

test('concurrent incorrect proofs from different addresses stop at five without revoking sessions', async t => {
  const { send, codes, verify } = recovery(t);
  const session = await login();
  await send();
  await Promise.all(Array.from({ length: 7 }, (_, i) =>
    verify('000000').set('X-Forwarded-For', '198.51.100.' + (i + 1)).expect(400)));
  assert.equal((await User.findById(user.id)).resetPasswordAttempts, 5);
  await verify(codes[0]).expect(400);
  await playlists(session.access).expect(200);
  await login();
});

test('concurrent valid reset proofs change the password exactly once', async t => {
  const { send, codes, verify } = recovery(t);
  await send();
  const passwords = [randomUUID() + 'Z7#', randomUUID() + 'K2!'];
  const results = await Promise.all(passwords.map(p => verify(codes[0], p)));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
  await login(passwords[results.findIndex(r => r.status === 200)]);
  await verify(codes[0]).expect(400);
  const updated = await User.findById(user.id);
  assert.ok(!updated.resetPasswordOtp && !updated.resetPasswordExpires && updated.resetPasswordAttempts === undefined);
});

test('expired digest and expired legacy reset codes cannot be used', async t => {
  const { at, send, codes, verify } = recovery(t);
  await send();
  at(600);
  await verify(codes[0]).expect(400);
  await User.updateOne({ _id: user.id }, { resetPasswordOtp: codes[0] });
  await verify(codes[0]).expect(400);
  await login();
});

test('forgot-password gives the same response for absent accounts, failed delivery and cooldown', async t => {
  const fail = t.mock.method(mail, 'sendEmail', async () => { throw Error('fixture'); });
  t.mock.method(console, 'warn', () => {});
  const forgot = email => post('forgot-password').send({ email }).expect(200);
  const absent = await forgot(randomUUID() + '@example.invalid');
  const failed = await forgot(user.email);
  const limited = await forgot(user.email);
  assert.deepEqual(failed.body, absent.body);
  assert.deepEqual(limited.body, absent.body);
  assert.equal(fail.mock.callCount(), 1);
});

test('reset enforces 72 UTF-8 bytes but existing longer passwords still log in', async t => {
  const { send, codes, verify } = recovery(t);
  const boundary = 'A1!' + 'a'.repeat(67) + 'é';
  const longer = boundary + 'x';
  await User.updateOne({ _id: user.id }, { password: await bcrypt.hash(longer, 4) });
  await login(longer);
  await send();
  await verify(codes[0], longer).expect(400);
  await verify(codes[0], boundary).expect(200);
  await login(boundary);
});

test('refresh rotation is single use, retains the deadline and logout revokes active access', async t => {
  const at = clock(t);
  const { access, cookie, raw } = await login();
  at(5);
  const response = await refresh(cookie).expect(200);
  const replacement = newCookie(response);
  assert.ok(replacement !== cookie);
  assert.equal(refreshClaims(replacement.split('=')[1]).exp, refreshClaims(raw).exp);
  await refresh(cookie).expect(403);
  await playlists(access).expect(200);
  await post('logout').set('Cookie', replacement).expect(200);
  await refresh(replacement).expect(403);
  await playlists(access).expect(401);
  await playlists(response.body.accessToken).expect(401);
});

test('two simultaneous renewals cannot both spend the same refresh token', async () => {
  const { cookie } = await login();
  const results = await Promise.all([refresh(cookie), refresh(cookie)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 403]);
  const success = results.find(r => r.status === 200);
  await refresh(newCookie(success)).expect(200);
});

test('sign-out revokes access even when a browser omits its refresh cookie', async () => {
  const { access, cookie } = await login();
  await post('logout').set('Authorization', 'Bearer ' + access).expect(200);
  await playlists(access).expect(401);
  await refresh(cookie).expect(403);
});

test('a disabled account cannot use its former access token or refresh cookie', async () => {
  const { access, cookie } = await login();
  await User.updateOne({ _id: user.id }, { isVerified: false });
  await playlists(access).expect(401);
  await refresh(cookie).expect(403);
});

test('same-second login behavior on two devices', async t => {
  clock(t);
  const a = await login(), b = await login();
  await post('logout').set('Cookie', a.cookie).expect(200);
  const other = await refresh(b.cookie);
  t.diagnostic('Distinct refresh cookies: ' + (a.raw !== b.raw) + '. Other device after logout: HTTP ' + other.status);
  assert.ok(a.raw !== b.raw && other.status === 200, 'Same-second sessions must remain independent');
});

test('a refreshed token inherits the current artist role and both protected routes still work', async () => {
  const { access, cookie } = await login();
  await request(app).get('/api/releases/mine').set('Authorization', 'Bearer ' + access).expect(403);
  await post('become-artist').set('Authorization', 'Bearer ' + access).expect(200);
  const { body } = await refresh(cookie).expect(200);
  assert.equal(body.user.role, 'artist');
  assert.equal(accessClaims(body.accessToken).role, 'artist');
  await request(app).get('/api/releases/mine').set('Authorization', 'Bearer ' + body.accessToken).expect(200);
  await playlists(body.accessToken).expect(200);
});

test('the configured web origin receives credentialed CORS and unrelated origins do not', async () => {
  const { cookie } = await login();
  const other = await refresh(cookie).set('Origin', 'https://unrelated.test').expect(403);
  assert.ok(!other.body.accessToken && !other.headers['set-cookie']);
  await refresh(cookie).set('Origin', process.env.FRONTEND_URL).expect(200)
    .expect('Access-Control-Allow-Origin', process.env.FRONTEND_URL)
    .expect('Access-Control-Allow-Credentials', 'true');
  assert.notEqual(other.headers['access-control-allow-origin'], 'https://unrelated.test');
});
