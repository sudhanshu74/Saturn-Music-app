const sessions = require('../services/sessions');

async function verifyToken(req, res, next) {
  const data = sessions.read(req.get('Authorization')?.replace(/^Bearer /, ''));
  // Check the current device and role before accepting any protected operation.
  const account = await sessions.activeUser(data);
  if (!account) return res.status(401).json({ message: 'Please log in again.' });
  req.user = { ...data, role: account.role };
  req.account = account;
  next();
}

function requireArtist(req, res, next) {
  if (req.account.role !== 'artist') return res.status(403).json({ message: 'A verified artist account is required.' });
  req.artist = req.account;
  next();
}

module.exports = { verifyToken, requireArtist };
