const mongoose = require('mongoose');
const fs = require('node:fs');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const sharp = require('sharp');

const AUDIO_LIMIT = 2_000_000; // Exclusive. Multer signals LIMIT_FILE_SIZE at equality.
const COVER_MAX = 100_000;

const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: 'media' });

async function inspectAudio(file) {
  if (!file?.size || file.size >= AUDIO_LIMIT) return null;
  const { parseFile } = await import('music-metadata');
  const { format, quality } = await parseFile(file.path, { duration: true, skipCovers: true });
  const { container, codec, duration, hasVideo } = format;
  if (hasVideo || !Number.isFinite(duration) || duration <= 0 ||
      !(format.sampleRate > 0) || !(format.numberOfChannels > 0)) return null;
  if (quality.warnings.some(w => /truncated|exceeds file size|unexpected end/i.test(w.message))) return null;
  let mime;
  if (container === 'MPEG' && /Layer 3/i.test(codec)) mime = 'audio/mpeg';
  if (/^WAVE$/i.test(container) && codec === 'PCM') {
    // A truncated RIFF can still report a duration from its original header.
    const header = Buffer.alloc(12);
    const handle = await fs.promises.open(file.path, 'r');
    try { await handle.read(header, 0, header.length, 0); }
    finally { await handle.close(); }
    if (header.toString('ascii', 0, 4) === 'RIFF' && header.readUInt32LE(4) + 8 > file.size) return null;
    if (!format.bitsPerSample || !format.numberOfSamples ||
        format.numberOfSamples * format.numberOfChannels * format.bitsPerSample / 8 > file.size) return null;
    mime = 'audio/wav';
  }
  if (/M4A|isom|mp4/i.test(container) && /AAC|mp4a/i.test(codec)) mime = 'audio/mp4';
  return mime ? { mime, duration: Math.max(1, Math.round(duration)) } : null;
}

async function prepareCover(file) {
  if (!file?.size || file.size > COVER_MAX) throw new Error('Invalid cover size');
  const image = sharp(file.path, { limitInputPixels: 25000000, failOn: 'warning' });
  const { format, pages } = await image.metadata();
  if (pages > 1) throw new Error('Animated artwork is unsupported');
  if (!['jpeg', 'png', 'webp'].includes(format)) throw new Error('Unsupported cover');
  for (const [size, quality] of [[800, 88], [800, 75], [640, 70], [480, 65]]) {
    const webp = await image.clone().rotate().resize(size, size, { fit: 'cover', withoutEnlargement: true })
      .webp({ quality }).toBuffer();
    if (webp.length <= COVER_MAX) return webp;
  }
  return null;
}

async function storeMedia(id, data, mime, uploadId) {
  const source = Buffer.isBuffer(data) ? Readable.from([data]) : fs.createReadStream(data);
  const upload = bucket().openUploadStreamWithId(id, String(id), { metadata: { mime, uploadId } });
  await pipeline(source, upload);
}

// Only files tagged by this upload can be reclaimed. Legacy files have no
// uploadId. Preserve both references if even one file lacks proof of ownership.
async function removeUpload({ _id, audioFile, coverFile }) {
  const ids = [audioFile, coverFile].filter(Boolean);
  const storage = bucket();
  const files = await storage.find({ _id: { $in: ids } }).toArray();
  if (files.some(file => !_id.equals(file.metadata?.uploadId))) return false;
  for (const id of ids) {
    if (files.some(file => id.equals(file._id))) await storage.delete(id);
    else {
      // Interrupted GridFS streams may have persisted chunks before the file.
      await mongoose.connection.db.collection('media.chunks').deleteMany({ files_id: id });
    }
  }
  return true;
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

module.exports = { AUDIO_LIMIT, COVER_MAX, inspectAudio, prepareCover, storeMedia, removeUpload, sendMedia };
