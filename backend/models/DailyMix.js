const mongoose = require('mongoose');

// Only references for local releases. Apple discovery metadata has no local Song.
const entry = new mongoose.Schema({
  _id: { type: String, required: true },
  preview: Boolean, title: String, artist: String, album: String, genre: String,
  coverUrl: String, audioUrl: String, trackUrl: String, duration: Number,
}, { _id: false });

module.exports = mongoose.model('DailyMix', new mongoose.Schema({
  _id: String, // account ID + IST window start (Unix milliseconds)
  expiresAt: { type: Date, required: true, expires: 0 },
  partial: Boolean,
  items: { type: [entry], validate: items => items.length <= 20 },
}, { versionKey: false }));
