const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const os = require('node:os');
const fs = require('node:fs/promises');
const { promisify } = require('node:util');
const { requireArtist, verifyToken } = require('../middleware/authMiddleware');
const Song = require('../models/Song');
const Playlist = require('../models/Playlist');
const { releases, publicFields, latest } = require('../services/catalog');
const { inspectAudio, prepareCover, storeMedia, removeMedia, sendMedia } = require('../services/media');

const router = express.Router();
const artistOnly = [verifyToken, requireArtist];
const mb = 1024 * 1024;
const receive = promisify(multer({
  dest: os.tmpdir(),
  limits: { files: 2, fileSize: 30 * mb, fields: 3, fieldSize: 512, parts: 6 },
}).fields([{ name: 'audio', maxCount: 1 }, { name: 'cover', maxCount: 1 }]));
const uploadLimit = rateLimit({
  windowMs: 60 * 60 * 1000, max: 25, keyGenerator: req => req.user.id,
  message: { message: 'Upload limit reached. Try again in an hour.' },
});

router.get('/', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  res.json(await releases(q));
});
router.get('/mine', artistOnly, async (req, res) => {
  res.json(await Song.find({ owner: req.artist._id }).select(publicFields).sort(latest));
});

router.post('/', artistOnly, uploadLimit, async (req, res) => {
  try {
    try {
      await receive(req, res);
    } catch (err) {
      if (err instanceof multer.MulterError || /multipart|boundary|unexpected end/i.test(err.message)) {
        return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400)
          .json({ message: 'Send one audio file up to 30 MB and an optional cover up to 5 MB.' });
      }
      throw err;
    }
    const { title, genre = '', album = '' } = req.body || {};
    if (![title, genre, album].every(field => typeof field === 'string') || !title.trim() ||
        title.length > 100 || genre.length > 40 || album.length > 100) {
      return res.status(400).json({ message: 'Enter a track title and check the length of each field.' });
    }
    const audio = req.files?.audio?.[0];
    const cover = req.files?.cover?.[0];
    if (cover?.size > 5 * mb) return res.status(413).json({ message: 'Cover art must be under 5 MB.' });
    const metadata = await inspectAudio(audio).catch(() => null);
    if (!metadata) return res.status(400).json({ message: 'Choose a playable MP3, PCM WAV or AAC M4A file.' });
    const image = cover && await prepareCover(cover).catch(() => null);
    if (cover && !image) return res.status(400).json({ message: 'Use JPG, PNG or WebP cover art up to 25 megapixels.' });

    const _id = new mongoose.Types.ObjectId();
    const audioFile = new mongoose.Types.ObjectId();
    const coverFile = image ? new mongoose.Types.ObjectId() : undefined;
    const base = '/api/releases/' + _id;
    let song;
    try {
      await storeMedia(audioFile, audio.path, metadata.mime);
      if (image) await storeMedia(coverFile, image, 'image/webp');
      song = await Song.create({
        _id, title: title.trim(), album: album.trim() || 'Single', genre: genre.trim(),
        artist: req.artist.username, owner: req.artist._id, audioFile, coverFile,
        audioUrl: base + '/audio', coverUrl: image ? base + '/cover' : '/art/orbit.webp',
        duration: metadata.duration,
      });
    } catch (err) {
      await removeMedia([audioFile, coverFile]);
      throw err;
    }
    res.status(201).json(await Song.findById(song.id).select(publicFields));
  } finally {
    const files = Object.values(req.files || {}).flat();
    await Promise.allSettled(files.map(file => fs.unlink(file.path)));
  }
});

router.get('/:id/:kind', async (req, res) => {
  const { kind, id } = req.params;
  if (!['audio', 'cover'].includes(kind) || !mongoose.isObjectIdOrHexString(id)) return res.sendStatus(404);
  const field = kind + 'File';
  const song = await Song.findById(id).select(field);
  await sendMedia(req, res, song?.[field]);
});

router.delete('/:id', artistOnly, async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isObjectIdOrHexString(id)) return res.sendStatus(404);
  const song = await Song.findOneAndDelete({ _id: id, owner: req.artist._id }).select('+audioFile +coverFile');
  if (!song) return res.status(404).json({ message: 'Release not found.' });
  await removeMedia([song.audioFile, song.coverFile]);
  await Playlist.updateMany({ 'songs._id': id }, { $pull: { songs: { _id: id } } });
  res.sendStatus(204);
});

module.exports = router;
