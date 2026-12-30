const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  username: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  role: { type: String, enum: ['user', 'artist', 'admin'], default: 'user' },
  
  // Email Verification Fields
  isVerified: { type: Boolean, default: false }, 
  verificationToken: { type: String }, 

  // New sessions use hashed refresh tokens. Old sessions migrate on their next renewal.
  refreshTokens: [{ type: String }],
  legacyAccessRevoked: Boolean,

  // Store recently searched/played artists for the Recommendation Engine
  recentArtists: [{
    type: String,
    trim: true
  }],

  // FORGOT PASSWORD FIELDS
  resetPasswordOtp: { type: String },
  resetPasswordExpires: { type: Date },
  resetPasswordNextSend: Date,
  resetPasswordAttempts: Number
  
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);
