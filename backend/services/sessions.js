// The existing refreshTokens array holds at most five devices. Each new entry
// retains a stable random session ID while its one-time refresh digest changes.
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { isObjectIdOrHexString } = require('mongoose');
const User = require('../models/User');

const now = () => Math.floor(Date.now() / 1000);
const secure = process.env.NODE_ENV === 'production' || process.env.BACKEND_URL?.startsWith('https://') === true;
const cookie = { httpOnly: true, secure, sameSite: secure ? 'none' : 'lax', path: '/' };
const partitioned = secure ? { ...cookie, partitioned: true } : cookie;
const validId = sid => typeof sid === 'string' && /^[a-f0-9]{32}$/.test(sid);
const sessionPattern = sid => new RegExp('^v2:' + sid + ':');
const record = (sid, token) => 'v2:' + sid + ':' + crypto.createHash('sha256').update(token).digest('hex');

function issue(id, sid = crypto.randomBytes(16).toString('hex'), end = now() + 7 * 86400) {
  const token = jwt.sign({ id, sid, purpose: 'refresh', exp: end }, process.env.REFRESH_TOKEN_SECRET,
    { algorithm: 'HS256', jwtid: crypto.randomUUID() });
  return { sid, end, token, entry: record(sid, token) };
}

function read(token, refresh = false) {
  try {
    const key = refresh ? process.env.REFRESH_TOKEN_SECRET : process.env.JWT_SECRET;
    const data = jwt.verify(token, key, { algorithms: ['HS256'] });
    if (!isObjectIdOrHexString(data.id) || !Number.isSafeInteger(data.exp)) return null;
    if (data.sid !== undefined && !validId(data.sid)) return null;
    if (refresh) {
      // Original refresh JWTs contain just the subject and timestamps.
      if (data.sid ? data.purpose !== 'refresh' : (data.purpose || data.role)) return null;
    } else if (data.purpose || !data.role) return null;
    return data;
  } catch { return null; }
}

function sendAccess(res, user, { sid, end }) {
  const { _id: id, username, email, role } = user;
  const exp = Math.min(now() + 900, end || Infinity);
  const accessToken = jwt.sign({ id, role, sid, end, exp }, process.env.JWT_SECRET, { algorithm: 'HS256' });
  res.set('Cache-Control', 'no-store').json({ accessToken, user: { id, username, email, role } });
}

function sendSession(res, user, next, migrate) {
  // Remove the old unpartitioned cookie before replacing it. A partitioned
  // cookie can work on separate Vercel and Render sites in CHIPS browsers.
  if (secure && migrate) res.clearCookie('jwt_refresh', cookie);
  res.cookie('jwt_refresh', next.token, { ...partitioned, maxAge: Math.max(0, next.end - now()) * 1000 });
  sendAccess(res, user, next);
}

async function login(req, res, user) {
  const next = issue(user.id);
  // A password reset racing the bcrypt check must not create a new session.
  const current = await User.findOneAndUpdate(
    { _id: user.id, password: user.password, isVerified: true },
    { $push: { refreshTokens: { $each: [next.entry], $slice: -5 } } }, { returnDocument: 'after' }
  );
  if (!current) return res.status(401).json({ message: 'Please log in again.' });
  sendSession(res, current, next, !!req.cookies.jwt_refresh);
}

async function refresh(req, res) {
  const raw = req.cookies.jwt_refresh;
  const data = read(raw, true);
  if (!data) return res.status(401).json({ message: 'Session expired. Please log in.' });
  const next = issue(data.id, data.sid, data.exp);
  const prior = data.sid ? record(data.sid, raw) : raw;
  // Compare and replace atomically. Collapse duplicate pre-upgrade cookies
  // from two logins issued in the same second during legacy migration.
  const change = data.sid ? { $set: { 'refreshTokens.$': next.entry } } : [
    { $set: { refreshTokens: { $concatArrays: [
      { $filter: { input: '$refreshTokens', as: 'item', cond: { $ne: ['$$item', prior] } } },
      [next.entry],
    ] } } },
  ];
  const user = await User.findOneAndUpdate(
    { _id: data.id, refreshTokens: prior, isVerified: true }, change,
    { returnDocument: 'after', ...(Array.isArray(change) && { updatePipeline: true }) }
  );
  if (!user) return res.status(403).json({ message: 'Invalid session.' });
  sendSession(res, user, next, !data.sid);
}

async function logout(req, res) {
  const raw = req.cookies.jwt_refresh;
  const data = read(raw, true);
  const access = read(req.get('Authorization')?.replace(/^Bearer /, ''));
  const session = data || access;
  if (session?.sid) {
    // The stable ID also revokes an in-flight renewal for this device.
    await User.updateOne({ _id: session.id }, { $pull: { refreshTokens: sessionPattern(session.sid) } });
  } else if (data) {
    await User.updateOne({ _id: data.id, refreshTokens: raw },
      { $pull: { refreshTokens: raw }, $set: { legacyAccessRevoked: true } });
  } else if (access) {
    await User.updateOne({ _id: access.id }, { $set: { legacyAccessRevoked: true } });
  }
  if (secure) res.clearCookie('jwt_refresh', cookie);
  res.clearCookie('jwt_refresh', partitioned);
  res.json({ message: 'Logged out.' });
}

async function activeUser(data) {
  if (!data) return null;
  const active = data.sid ? { refreshTokens: sessionPattern(data.sid) } :
    { legacyAccessRevoked: { $ne: true }, refreshTokens: /^[^.]+\.[^.]+\.[^.]+$/ };
  return User.findOne({ _id: data.id, isVerified: true, ...active }).select('username role').lean();
}

module.exports = { login, refresh, logout, sendAccess, read, activeUser };
