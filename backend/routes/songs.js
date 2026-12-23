const express = require('express');
const router = express.Router();
const User = require('../models/User');
const { verifyToken } = require('../middleware/authMiddleware');
const { releases, previews, charts, unique } = require('../services/catalog');

const { dailyMix } = require('../services/dailyMix');

function send(res, songs, partial = false) {
  if (partial) res.set('X-Saturn-Catalog', 'partial');
  if (!songs.length && partial) {
    return res.status(503).json({ message: 'iTunes is unavailable right now. Please try again.' });
  }
  return res.json(songs);
}

router.get('/trending', async (req, res) => {
  const data = await charts().catch(() => null);
  send(res, data || [], !data);
});

// Keep the old array response and the no-query behavior for existing clients.
router.get('/search', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const [local, external] = await Promise.all([releases(q), (q ? previews(q) : charts()).catch(() => null)]);
  send(res, unique([...local, ...(external || [])]), !external);
});

router.get('/daily-mix', verifyToken, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const user = await User.findById(req.user.id).select('recentArtists');
  if (!user) return res.status(404).json({ message: 'User not found.' });
  const { songs, partial } = await dailyMix(user);
  send(res, songs, partial);
});

router.post('/log-play', verifyToken, async (req, res) => {
  const { artist } = req.body || {};
  if (typeof artist !== 'string' || !artist.trim() || artist.length > 500) {
    return res.status(400).json({ message: 'Artist name is required.' });
  }
  // Atomic update keeps concurrent plays from separate devices and stores each artist only once.
  const name = { $literal: artist.trim() };
  const result = await User.updateOne({ _id: req.user.id }, [{
    $set: { recentArtists: { $slice: [{ $concatArrays: [
      { $filter: { input: { $ifNull: ['$recentArtists', []] }, as: 'artist', cond: { $ne: ['$$artist', name] } } },
      [name],
    ] }, -15] } },
  }], { updatePipeline: true });
  if (!result.matchedCount) return res.status(404).json({ message: 'User not found.' });
  res.json({ message: 'Taste profile updated.' });
});

module.exports = router;
