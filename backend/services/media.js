const mongoose = require('mongoose');
const fs = require('node:fs');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const sharp = require('sharp');

const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });

async function inspectAudio(file) {
  if (!file?.size) return null;
  const { parseFile } = await import('music-metadata');
  const { format } = await parseFile(file.path, { duration: true, skipCovers: true });
  const { container, codec, duration, hasVideo } = format;
  if (hasVideo || !Number.isFinite(duration) || duration <= 0 || !format.sampleRate) return null;
  let mime;
  if (container === 'MPEG' && /Layer 3/i.test(codec)) mime = 'audio/mpeg';
  if (/^WAVE$/i.test(container) && /PCM/i.test(codec)) mime = 'audio/wav';
  if (/M4A|isom|mp4/i.test(container) && /AAC|mp4a/i.test(codec)) mime = 'audio/mp4';
  return mime ? { mime, duration: Math.max(1, Math.round(duration)) } : null;
}

async function prepareCover(file) {
  const image = sharp(file.path, { limitInputPixels: 25000000, failOn: 'warning' });
  const { format } = await image.metadata();
  if (!['jpeg', 'png', 'webp'].includes(format)) throw new Error('Unsupported cover');
  return image.rotate().resize(800, 800, { fit: 'cover', withoutEnlargement: true }).webp({ quality: 88 }).toBuffer();
}

async function storeMedia(id, data, mime) {
  const source = Buffer.isBuffer(data) ? Readable.from([data]) : fs.createReadStream(data);
  const upload = bucket().openUploadStreamWithId(id, String(id), { metadata: { mime } });
  await pipeline(source, upload);
}

async function removeMedia(ids) {
  for (const id of ids.filter(Boolean)) {
    try { await bucket().delete(id); }
    catch (err) { console.warn('Check GridFS cleanup for', String(id), err.message); }
  }
}

// HTTP ranges are inclusive, while GridFS stops before the end offset.
async function sendMedia(req, res, id) {
  const storage = bucket();
  const file = id && await storage.find({ _id: id }).next();
  if (!file) return res.sendStatus(404);
  const size = file.length;
  let start = 0, end = size - 1;
  res.set({
    'Content-Type': file.metadata.mime, 'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-cache',
  });
  if (req.headers.range) {
    const ranges = req.range(size);
    if (!Array.isArray(ranges) || ranges.type !== 'bytes' || ranges.length !== 1) {
      return res.set('Content-Range', 'bytes */' + size).status(416).end();
    }
    ({ start, end } = ranges[0]);
    res.set('Content-Range', `bytes ${start}-${end}/${size}`).status(206);
  }
  res.set('Content-Length', String(end - start + 1));
  if (req.method === 'HEAD') return res.end();
  try {
    await pipeline(storage.openDownloadStream(id, { start, end: end + 1 }), res);
  } catch (err) {
    if (err.code !== 'ERR_STREAM_PREMATURE_CLOSE') throw err;
  }
}

module.exports = { inspectAudio, prepareCover, storeMedia, removeMedia, sendMedia };
