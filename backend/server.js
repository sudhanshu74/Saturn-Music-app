require('dotenv').config();
const mongoose = require('mongoose');
for (const key of ['MONGO_URI', 'JWT_SECRET', 'REFRESH_TOKEN_SECRET', 'FRONTEND_URL', 'BACKEND_URL']) {
  if (!process.env[key]) throw new Error(`Missing ${key}. See backend/.env.example`);
}
for (const key of ['FRONTEND_URL', 'BACKEND_URL']) {
  const url = new URL(process.env[key]);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' ||
      url.search || url.hash || (process.env.NODE_ENV === 'production' && url.protocol !== 'https:')) {
    throw new Error(key + ' must be an origin with no path, using HTTPS in production.');
  }
  process.env[key] = url.origin;
}
const app = require('./app');
const port = process.env.PORT || 5000;

mongoose.connect(process.env.MONGO_URI)
  .then(() => app.listen(port, () => console.log(`Saturn API listening on port ${port}`)))
  .catch(() => {
    console.error('Database connection failed. Check MongoDB credentials, network access and TLS.');
    process.exit(1);
  });
