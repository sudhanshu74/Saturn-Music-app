const router = require('express').Router();
const { isObjectIdOrHexString } = require('mongoose');
const Playlist = require('../models/Playlist');
const Song = require('../models/Song');
const { verifyToken } = require('../middleware/authMiddleware');
const { publicFields } = require('../services/catalog');

router.use(verifyToken);
router.get('/', async (req, res) => {
  res.json(await Playlist.find({ user: req.user.id }));
});

router.post('/', async (req, res) => {
  const { name } = req.body;
  if (typeof name !== 'string' || !name.trim() || name.length > 80) {
    return res.status(400).json({ message: 'Choose a playlist name up to 80 characters.' });
  }
  const info = { user: req.user.id, name: name.trim() };
  if (await Playlist.exists({ ...info, isLikes: { $ne: true } })) return res.status(400).json({ message: 'Playlist already exists.' });
  res.status(201).json(await Playlist.create(info));
});

router.post('/likes', async (req, res) => {
  const list = await Playlist.findOneAndUpdate(
    { user: req.user.id, isLikes: true }, { $setOnInsert: { name: 'Liked Songs' } },
    { upsert: true, returnDocument: 'after' }
  );
  res.json(list);
});

router.param('id', (req, res, next, id) => {
  if (!isObjectIdOrHexString(id)) return res.status(404).json({ message: 'Playlist not found.' });
  req.owned = { _id: id, user: req.user.id };
  next();
});

router.post('/:id/add-song', async (req, res) => {
  let { song } = req.body;
  if (typeof song?._id !== 'string' || !song._id) return res.status(400).json({ message: 'Choose a song.' });
  if (isObjectIdOrHexString(song._id)) {
    const track = await Song.findById(song._id).select(publicFields).lean();
    if (!track) return res.status(404).json({ message: 'This release is no longer available.' });
    song = { ...track, _id: String(track._id) };
  } else if (!['title', 'artist', 'audioUrl', 'coverUrl'].every(key => typeof song[key] === 'string')) {
    return res.status(400).json({ message: 'Invalid song.' });
  }
  const playlist = await Playlist.findOneAndUpdate(
    { ...req.owned, 'songs._id': { $ne: song._id } },
    { $push: { songs: song } }, { returnDocument: 'after' }
  );
  if (!playlist) return res.status(400).json({ message: 'Song already added or playlist not found.' });
  res.json(playlist);
});

router.delete('/:id', async (req, res) => {
  const playlist = await Playlist.findOneAndDelete(req.owned);
  if (!playlist) return res.status(404).json({ message: 'Playlist not found.' });
  res.json({ message: 'Playlist deleted.' });
});

router.delete('/:id/remove-song/:songId', async (req, res) => {
  const playlist = await Playlist.findOneAndUpdate(req.owned,
    { $pull: { songs: { _id: req.params.songId } } }, { returnDocument: 'after' });
  if (!playlist) return res.status(404).json({ message: 'Playlist not found.' });
  res.json(playlist);
});

module.exports = router;
