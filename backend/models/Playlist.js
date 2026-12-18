const mongoose = require('mongoose');

const playlistSchema = new mongoose.Schema({
  name: { type: String, required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  songs: { type: Array, default: [] },
  isLikes: { type: Boolean, default: false },
}, { timestamps: true });

// Legacy playlists may already be named "Liked Songs". Keep those collections separate.
playlistSchema.index({ user: 1, isLikes: 1 }, { unique: true, partialFilterExpression: { isLikes: true } });
module.exports = mongoose.model('Playlist', playlistSchema);
