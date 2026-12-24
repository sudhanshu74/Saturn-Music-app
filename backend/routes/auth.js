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

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 10, skipSuccessfulRequests: true,
  message: { message: 'Too many attempts. Please try again in 15 minutes.' },
  standardHeaders: true, legacyHeaders: false,
});
const sendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 10,
  message: { message: 'Too many requests. Please try again in 15 minutes.' },
});
const passwordError = 'Use at least 8 characters, including an uppercase letter, a number and a special character.';
const validPassword = value => typeof value === 'string' && /^(?=.*[A-Z])(?=.*\d)(?=.*[^\w\s]|.*_).{8,}$/.test(value);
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

router.post('/signup', sendLimiter, async (req, res) => {
  const { username, email, password, role = 'user' } = req.body;
  if (!roles.includes(role)) return res.status(400).json({ message: 'Choose Listener or Artist.' });
  if (typeof username !== 'string' || !username.trim() || username.trim().length > 64 ||
      typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({ message: 'Enter a name and a valid email address.' });
  }
  if (!validPassword(password)) return res.status(400).json({ message: passwordError });
  if (await User.exists({ email })) return res.status(400).json({ message: 'Email already in use.' });

  const token = jwt.sign({
    purpose: 'signup',
    sealed: sealSignup({ username: username.trim(), email, role, password: await bcrypt.hash(password, 10) }),
  }, process.env.JWT_SECRET, { expiresIn: '15m' });
  const path = '/api/auth/verify/' + token;
  if (req.app.locals.demo) {
    return res.status(201).json({ message: 'Local demo · Use the link below to verify your new account.', verifyPath: path });
  }
  try {
    await emailService.sendEmail(email, 'Welcome to Saturn • Verify your email',
      `Welcome to Saturn! Verify your ${role === 'artist' ? 'artist' : 'listener'} account within 15 minutes. Open this address or copy it into your browser:\n\n${process.env.BACKEND_URL}${path}`);
    res.status(201).json({ message: 'Check your email to verify your account before logging in.' });
  } catch {
    res.status(502).json({ message: 'Could not send verification email. Please try again later.' });
  }
});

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

router.post('/forgot-password', sendLimiter, async (req, res) => {
  const { email } = req.body;
  const message = 'If the account exists, check your email for a six-digit code.';
  const user = typeof email === 'string' && await User.findOne({ email });
  if (!user) return res.json({ message });
  const otp = String(crypto.randomInt(100000, 1000000));
  user.resetPasswordOtp = otp;
  user.resetPasswordExpires = Date.now() + 10 * 60 * 1000;
  await user.save();
  if (req.app.locals.demo) return res.json({ message: 'Local demo · Your reset code is ' + otp });
  try {
    await emailService.sendEmail(email, 'Saturn • Password reset',
      `Your Saturn password reset code is ${otp}. It expires in 10 minutes.`, emailService.resetEmail(otp));
    res.json({ message });
  } catch {
    res.status(502).json({ message: 'Could not send the code. Please try again.' });
  }
});

router.post('/reset-password', authLimiter, async (req, res) => {
  const { email, otp, newPassword } = req.body;
  if (!validPassword(newPassword)) return res.status(400).json({ message: passwordError });
  if (typeof email !== 'string' || typeof otp !== 'string' || !/^\d{6}$/.test(otp)) {
    return res.status(400).json({ message: 'Enter the six-digit code.' });
  }
  const result = await User.updateOne(
    { email, resetPasswordOtp: otp, resetPasswordExpires: { $gt: Date.now() } },
    { $set: { password: await bcrypt.hash(newPassword, 10), refreshTokens: [], legacyAccessRevoked: true },
      $unset: { resetPasswordOtp: '', resetPasswordExpires: '' } }
  );
  if (!result.matchedCount) return res.status(400).json({ message: 'Invalid or expired code.' });
  res.json({ message: 'Password reset. You can log in now.' });
});

module.exports = router;
