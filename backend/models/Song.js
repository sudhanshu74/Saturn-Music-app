const mongoose = require('mongoose');

// Optional references only. Existing GridFS tracks do not need a backfill.
const identifier = { type: String, required: true, trim: true, maxlength: 512 };
const bytes = { type: Number, required: true, min: 1, validate: Number.isSafeInteger };
const audioStorage = new mongoose.Schema({
  provider: { type: String, enum: ['cloudinary'], required: true },
  deliveryType: { type: String, enum: ['authenticated', 'upload'] },
  version: { type: Number, min: 1, validate: Number.isSafeInteger },
  publicId: identifier,
  duration: { type: Number, min: 1 },
  assetId: { type: String, maxlength: 512 },
  secureUrl: {
    type: String, required: true, maxlength: 2048,
    validate(value) {
      if (!URL.canParse(value)) return false;
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password;
    },
  },
  format: { type: String, required: true, enum: ['mp3', 'wav', 'm4a', 'mp4'] },
  bytes,
  checksum: { type: String, match: /^[a-f0-9]{64}$/ },
}, { _id: false });

const coverStorage = new mongoose.Schema({
  provider: { type: String, enum: ['imagekit'], required: true },
  fileId: identifier,
  checksum: { type: String, match: /^[a-f0-9]{64}$/ },
  width: { type: Number, min: 1 },
  height: { type: Number, min: 1 },
  path: { type: String, required: true, maxlength: 1024, match: /^\/(?!\/)/ },
  format: { type: String, required: true, enum: ['webp'] },
  bytes,
}, { _id: false });

const songSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 100 },
  artist: { type: String, required: true },
  album: { type: String, default: 'Single', maxlength: 100 },
  genre: { type: String, maxlength: 40 },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  audioUrl: { type: String, required: true },
  coverUrl: { type: String, required: true },
  duration: Number,
  audioStorage: { type: audioStorage, select: false },
  coverStorage: { type: coverStorage, select: false },
  uploadFingerprint: { type: String, select: false },
  managedGridFS: { type: Boolean, select: false },
  audioFile: { type: mongoose.Schema.Types.ObjectId, select: false },
  coverFile: { type: mongoose.Schema.Types.ObjectId, select: false },
}, { timestamps: true });

songSchema.index({ createdAt: -1, _id: -1 });
module.exports = mongoose.model('Song', songSchema);
