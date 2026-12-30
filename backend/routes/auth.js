const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('node:crypto');
const rateLimit = require('express-rate-limit');
const User = require('../models/User');
const emailService = require('../services/emailService');
const { verifyToken } = require('../middleware/authMiddleware');
const router = express.Router();
const sessions = require('../services/sessions');
const { createChallenges, redisStore, ChallengeError, digest } = require('../services/signupOtp');
const signup = createChallenges(redisStore(require('../config/redis')));

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 10, skipSuccessfulRequests: true,
  message: { message: 'Too many attempts. Please try again in 15 minutes.' },
  standardHeaders: true, legacyHeaders: false,
});
// Failed signup proofs must not consume the login/password reset allowance.
const verifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 10, skipSuccessfulRequests: true,
  message: { message: 'Too many attempts. Please try again in 15 minutes.' },
});
const sendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 10,
  message: { message: 'Too many requests. Please try again in 15 minutes.' },
});
const passwordError = 'Use at least 8 characters and at most 72 bytes, including an uppercase letter, a number and a special character.';
const validPassword = value => typeof value === 'string' && !bcrypt.truncates(value) &&
  /^(?=.*[A-Z])(?=.*\d)(?=.*[^\w\s]|.*_).{8,}$/.test(value);
const roles = ['user', 'artist'];

// Signed JWT claims are readable in URLs. Seal the signup details (including
// the bcrypt hash) with a separate purpose-derived key before signing.
function signupKey() {
  return crypto.hkdfSync('sha256', process.env.JWT_SECRET, '', 'saturn/signup/v1', 32);
}

function sealSignup(details) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', signupKey(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(details)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
}

function openSignup(claims) {
  // Accept previously emailed links only under the original JWT expiry.
  if (claims.sealed === undefined) return claims;
  const bytes = Buffer.from(claims.sealed, 'base64url');
  const decipher = crypto.createDecipheriv('aes-256-gcm', signupKey(), bytes.subarray(0, 12));
  decipher.setAuthTag(bytes.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString());
}

// Only the server's explicit demo entrypoint may display synthetic codes.
function challengeRoute(handler) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      await handler(req, res, req.app.locals.signupChallenges || signup);
    } catch (error) {
      if (error instanceof ChallengeError) return res.status(error.status).json({ message: error.message });
      res.status(503).json({ message: 'Verification unavailable. Please try again later.' });
    }
  };
}

async function sendSignupCode(req, res, result) {
  const { challenge, code, sealed } = result;
  const { email } = openSignup({ sealed });
  if (email !== req.body.email) return res.status(400).json({ message: 'Check your email address.' });
  const message = 'Check your email for your six-digit verification code.';
  if (req.app.locals.demo) return res.json({ challenge, message: 'Local demo code: ' + code });
  try {
    await emailService.sendEmail(email, 'Verify your Saturn account',
      'Your Saturn verification code is ' + code + '. It expires 15 minutes after signup. Never share this code.',
      emailService.resetEmail(code, true));
    res.json({ challenge, message });
  } catch {
    res.status(502).json({ message: 'Could not send your code. Wait 60 seconds and try again.' });
  }
}

router.post('/signup', sendLimiter, challengeRoute(async (req, res, challenges) => {
  const { username, email, password, role = 'user' } = req.body;
  if (!roles.includes(role)) return res.status(400).json({ message: 'Choose Listener or Artist.' });
  if (typeof username !== 'string' || !username.trim() || username.trim().length > 64 ||
      typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ message: 'Enter a name and a valid email address.' });
  }
  if (!validPassword(password)) return res.status(400).json({ message: passwordError });
  if (await User.exists({ email })) return res.status(400).json({ message: 'Email already in use.' });

  const sealed = sealSignup({ username: username.trim(), email, role, password: await bcrypt.hash(password, 10) });
  await sendSignupCode(req, res, await challenges.issue(email, { sealed }));
}));

router.post('/signup/resend', sendLimiter, challengeRoute(async (req, res, challenges) => {
  const { email, challenge } = req.body;
  await sendSignupCode(req, res, await challenges.issue(email, { challenge }));
}));

router.post('/signup/verify', verifyLimiter, challengeRoute(async (req, res, challenges) => {
  const { email, challenge, otp } = req.body;
  // Consume before any write. Never restore a code on an ambiguous DB result.
  const sealed = await challenges.consume(email, challenge, otp);
  const details = openSignup({ sealed });
  if (details.email !== email || !roles.includes(details.role)) throw new Error();
  const user = new User({ ...details, isVerified: true });
  try {
    await user.save({ w: 'majority' });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ message: 'Email already in use.' });
    const saved = await User.exists({ _id: user._id, email, isVerified: true }).readConcern('majority').catch(() => null);
    if (!saved) return res.status(503).json({ message: 'Registration could not be confirmed. Try logging in before signing up again.' });
  }
  res.status(201).json({ message: 'Account verified.' });
}));

router.get('/verify/:token', async (req, res) => {
  res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  try {
    const claims = jwt.verify(req.params.token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    if (claims.purpose && claims.purpose !== 'signup') throw new Error();
    const { username, email, password, role = 'user' } = openSignup(claims);
    if (!roles.includes(role) || !username || !password || !email) throw new Error();
    if (!await User.exists({ email })) {
      await User.create({ username, email, password, role, isVerified: true });
    }
    res.redirect((req.app.locals.demo ? '' : process.env.FRONTEND_URL) + '/auth?verified=1');
  } catch {
    if (req.accepts(['text', 'html']) === 'html') {
      return res.redirect((req.app.locals.demo ? '' : process.env.FRONTEND_URL) + '/auth?verified=0');
    }
    res.status(400).send('Invalid or expired verification link. Please sign up again.');
  }
});

router.post('/login', authLimiter, async (req, res) => {
  const { email, password } = req.body;
  const user = typeof email === 'string' && await User.findOne({ email });
  if (!user || typeof password !== 'string' || !await bcrypt.compare(password, user.password)) {
    return res.status(400).json({ message: 'Incorrect email or password.' });
  }
  if (!user.isVerified) return res.status(403).json({ message: 'Verify your email to log in.' });
  return sessions.login(req, res, user);
});

router.post('/become-artist', verifyToken, async (req, res) => {
  const artist = await User.findOneAndUpdate(
    { _id: req.user.id, isVerified: true, role: 'user' },
    { $set: { role: 'artist' } }, { returnDocument: 'after' }
  );
  if (!artist) return res.status(403).json({ message: 'Only verified listeners can enable artist access.' });
  sessions.sendAccess(res, artist, req.user);
});

router.post('/refresh', sessions.refresh);
router.post('/logout', sessions.logout);

const resetLifetime = 10 * 60_000;
const resetCooldown = 60_000;
const remainingAttempts = [
  { resetPasswordAttempts: { $exists: false } }, // Includes unexpired legacy codes.
  { resetPasswordAttempts: { $lt: 5 } },
];

router.post('/forgot-password', sendLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { email } = req.body;
  const message = 'If the account exists, check your email for a six-digit code.';
  if (typeof email !== 'string') return res.json({ message });
  const now = Date.now();
  const otp = String(crypto.randomInt(100000, 1000000));
  // Claim the send and replace the code together. Resends keep the active
  // account's failed attempts and cannot extend a lockout.
  const issued = await User.updateOne({
    email,
    $and: [
      { $or: [{ resetPasswordNextSend: { $exists: false } }, { resetPasswordNextSend: { $lte: now } }] },
      { $or: [...remainingAttempts, { resetPasswordExpires: { $lte: now } }] },
    ],
  }, [{ $set: {
    resetPasswordOtp: digest('reset', email, otp),
    resetPasswordExpires: new Date(now + resetLifetime),
    resetPasswordNextSend: new Date(now + resetCooldown),
    resetPasswordAttempts: { $cond: [
      { $gt: ['$resetPasswordExpires', new Date(now)] }, { $ifNull: ['$resetPasswordAttempts', 0] }, 0,
    ] },
  } }], { updatePipeline: true });
  if (!issued.matchedCount) return res.json({ message });
  if (req.app.locals.demo) return res.json({ message: 'Local demo · Your reset code is ' + otp });
  // Keep provider latency and delivery failures out of the public response.
  res.json({ message });
  try {
    await emailService.sendEmail(email, 'Saturn • Password reset',
      `Your Saturn password reset code is ${otp}. It expires in 10 minutes.`, emailService.resetEmail(otp));
  } catch {
    console.warn('Password reset email delivery failed.');
  }
});

router.post('/reset-password', authLimiter, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { email, otp, newPassword } = req.body;
  if (!validPassword(newPassword)) return res.status(400).json({ message: passwordError });
  if (typeof email !== 'string' || typeof otp !== 'string' || !/^\d{6}$/.test(otp)) {
    return res.status(400).json({ message: 'Enter the six-digit code.' });
  }
  const hash = await bcrypt.hash(newPassword, 10);
  const valid = { $in: ['$resetPasswordOtp', [digest('reset', email, otp), otp]] };
  // One atomic decision per proof, including simultaneous misses and resends.
  // Only a successful reset removes the counter and revokes every session.
  const result = await User.findOneAndUpdate({
    email, resetPasswordExpires: { $gt: Date.now() }, $or: remainingAttempts,
  }, [{ $set: {
    password: { $cond: [valid, { $literal: hash }, '$password'] },
    refreshTokens: { $cond: [valid, [], '$refreshTokens'] },
    legacyAccessRevoked: { $cond: [valid, true, '$legacyAccessRevoked'] },
    resetPasswordOtp: { $cond: [valid, '$$REMOVE', '$resetPasswordOtp'] },
    resetPasswordExpires: { $cond: [valid, '$$REMOVE', '$resetPasswordExpires'] },
    resetPasswordAttempts: { $cond: [valid, '$$REMOVE', { $add: [{ $ifNull: ['$resetPasswordAttempts', 0] }, 1] }] },
  } }], { updatePipeline: true, returnDocument: 'after', projection: { resetPasswordAttempts: 1 } }).lean();
  if (!result || result.resetPasswordAttempts !== undefined) {
    return res.status(400).json({ message: 'Invalid or expired code.' });
  }
  res.json({ message: 'Password reset. You can log in now.' });
});

module.exports = router;
