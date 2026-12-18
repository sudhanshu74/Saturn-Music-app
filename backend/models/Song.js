const mongoose = require('mongoose');

const songSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true, maxlength: 100 },
  artist: { type: String, required: true },
  album: { type: String, default: 'Single', maxlength: 100 },
  genre: { type: String, maxlength: 40 },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
  audioUrl: { type: String, required: true },
  coverUrl: { type: String, required: true },
  duration: Number,
  audioFile: { type: mongoose.Schema.Types.ObjectId, select: false },
  coverFile: { type: mongoose.Schema.Types.ObjectId, select: false },
}, { timestamps: true });

songSchema.index({ createdAt: -1, _id: -1 });
module.exports = mongoose.model('Song', songSchema);
