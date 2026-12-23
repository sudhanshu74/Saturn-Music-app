const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const os = require('node:os');
const fs = require('node:fs/promises');
const { promisify } = require('node:util');
const { requireArtist, verifyToken } = require('../middleware/authMiddleware');
const Song = require('../models/Song');
const operations = require('../services/mediaOperations');
const runtime = require('../services/mediaRuntime');
const { CapacityError } = require('../services/mediaCapacity');
const { releases, publicFields, latest } = require('../services/catalog');
const { AUDIO_LIMIT, COVER_MAX, inspectAudio, prepareCover, sendMedia } = require('../services/media');

const router = express.Router();
const artistOnly = [verifyToken, requireArtist];
const receive = promisify(multer({
  dest: os.tmpdir(),
  limits: { files: 2, fileSize: AUDIO_LIMIT, fields: 3, fieldSize: 512, parts: 6 },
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
  if (runtime.cloudMp3Only()) res.set('X-Saturn-Audio-Format', 'mp3');
  res.json(await Song.find({ owner: req.artist._id }).select(publicFields).sort(latest));
});

router.post('/', artistOnly, uploadLimit, async (req, res) => {
  try {
    try {
      await receive(req, res);
    } catch (err) {
      if (err instanceof multer.MulterError || /multipart|boundary|unexpected end/i.test(err.message)) {
        return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400)
          .json({ message: 'Send one audio file under 2 MB and an optional cover up to 100 KB.' });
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
    if (audio?.size >= AUDIO_LIMIT) return res.status(413).json({ message: 'Audio must be smaller than 2 MB.' });
    if (cover?.size > COVER_MAX) return res.status(413).json({ message: 'Cover art must be at most 100 KB.' });
    const metadata = await inspectAudio(audio).catch(() => null);
    if (runtime.cloudMp3Only() && metadata?.mime !== 'audio/mpeg') {
      return res.status(400).json({ message: 'Cloud uploads require a playable MP3 file under 2 MB.' });
    }
    if (!metadata) return res.status(400).json({ message: 'Choose a playable MP3, PCM WAV or AAC M4A file.' });
    let image;
    if (cover) {
      try { image = await prepareCover(cover); }
      catch { return res.status(400).json({ message: 'Use a static JPG, PNG or WebP cover up to 25 megapixels.' }); }
      if (!image || image.length > COVER_MAX) {
        return res.status(413).json({ message: 'Choose simpler artwork that fits in 100 KB after processing.' });
      }
    }

    const providers = runtime.uploads();
    const song = await operations.upload(req.artist._id, {
      title: title.trim(), album: album.trim() || 'Single', genre: genre.trim(),
      artist: req.artist.username, duration: metadata.duration,
    }, { path: audio.path, mime: metadata.mime }, image, providers);
    if (!song) return res.status(409).json({ message: 'You can keep up to 3 songs, including uploads in progress.' });
    res.status(201).json(song);
  } catch (error) {
    if (error instanceof CapacityError) return res.status(503).json({ message: error.message });
    throw error;
  } finally {
    const files = Object.values(req.files || {}).flat();
    await Promise.allSettled(files.map(file => fs.unlink(file.path)));
  }
});

router.get('/:id/:kind', async (req, res) => {
  const { kind, id } = req.params;
  if (!['audio', 'cover'].includes(kind) || !mongoose.isObjectIdOrHexString(id)) return res.sendStatus(404);
  const field = kind + 'File';
  const song = await Song.findById(id).select(field + ' ' + kind + 'Storage').lean();
  // A protected song can also retain its original GridFS file for rollback.
  if (kind === 'audio' && song?.audioStorage?.deliveryType === 'authenticated') {
    if (process.env.SATURN_PLAYBACK_ENABLED === 'true') res.set('X-Saturn-Protected', '1');
    return res.set('Cache-Control', 'no-store').sendStatus(404);
  }
  if (runtime.redirect(res, song, kind)) return;
  await sendMedia(req, res, song?.[field]);
});

router.delete('/:id', artistOnly, async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isObjectIdOrHexString(id)) return res.sendStatus(404);
  // Removing public access must still work if cloud configuration is unavailable.
  let providers;
  try { providers = runtime.uploads({ cleanup: true }); } catch { providers = {}; }
  if (!await operations.unpublish(req.artist._id, id, providers)) {
    return res.status(404).json({ message: 'Release not found.' });
  }
  res.sendStatus(204);
});

module.exports = router;
