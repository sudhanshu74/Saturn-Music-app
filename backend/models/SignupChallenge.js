const mongoose = require('mongoose');

// A single document serializes all challenges for the same email digest.
// After consumption only the send history and its cleanup deadline remain.
const signupChallenge = new mongoose.Schema({
  _id: String,
  revision: { type: String, required: true },
  sends: { type: [Number], required: true },
  next: { type: Number, required: true },
  purgeAt: { type: Date, required: true, expires: 0 },
  id: String,
  sealed: String,
  expires: Date,
  attempts: Number,
  resends: Number,
  used: { type: [String], default: undefined },
}, { collection: 'signup_challenges', versionKey: false, id: false });

module.exports = mongoose.model('SignupChallenge', signupChallenge);
