const mongoose = require('mongoose');

const operation = new mongoose.Schema({
  // The future (or deleted) Song ID. File IDs are allocated before writing bytes.
  _id: { type: mongoose.Schema.Types.ObjectId, required: true },
  audioFile: mongoose.Schema.Types.ObjectId,
  coverFile: mongoose.Schema.Types.ObjectId,
  state: { type: String, enum: ['reserved', 'cleanup', 'retained'], required: true },
  expiresAt: Date,
});

// One document per artist. Its _id is the serialization point for admissions.
// Only unfinished work and preserved legacy references remain in this journal.
const artistMedia = new mongoose.Schema({
  _id: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  operations: [operation],
}, { versionKey: false });

module.exports = mongoose.model('ArtistMedia', artistMedia);
