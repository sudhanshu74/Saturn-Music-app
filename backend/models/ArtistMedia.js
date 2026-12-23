const mongoose = require('mongoose');

// The intent is journaled before the remote write. An immutable provider ID
// appears only once the upload or a subsequent lookup has been verified.
const intent = new mongoose.Schema({
  provider: { type: String, enum: ['cloudinary', 'imagekit'], required: true },
  checksum: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  bytes: { type: Number, required: true, min: 1 },
  deliveryType: { type: String, enum: ['authenticated', 'upload'] },
  version: { type: Number, min: 1, validate: Number.isSafeInteger },
  deletionAttempted: Boolean,
  format: String, duration: Number, width: Number, height: Number,
  publicId: String, assetId: String, path: String, fileId: String,
}, { _id: false });

const operation = new mongoose.Schema({
  // The future (or deleted) Song ID. File IDs are allocated before writing bytes.
  _id: { type: mongoose.Schema.Types.ObjectId, required: true },
  fingerprint: String,
  reservedAudio: { type: Number, min: 0 },
  reservedCover: { type: Number, min: 0 },
  reservedGrid: { type: Number, min: 0 },
  audioStorage: intent,
  coverStorage: intent,
  preserveGridFS: Boolean,
  audioFile: mongoose.Schema.Types.ObjectId,
  coverFile: mongoose.Schema.Types.ObjectId,
  state: { type: String, enum: ['reserved', 'cleanup', 'retained'], required: true },
  expiresAt: Date,
  lastAttempt: Date,
});

// One document per artist. Its _id is the serialization point for admissions.
// Only unfinished work and preserved legacy references remain in this journal.
const artistMedia = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  operations: [operation],
}, { versionKey: false });

module.exports = mongoose.model('ArtistMedia', artistMedia);
