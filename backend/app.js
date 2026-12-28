const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');

const origins = [process.env.FRONTEND_URL, ...(process.env.EXTRA_FRONTEND_ORIGINS || '').split(',')]
  .map(origin => origin?.trim().replace(/\/+$/, '')).filter(Boolean);

app.use(cors({
  origin: origins,
  credentials: true,
  exposedHeaders: [
    'X-Saturn-Audio-Format',
    'X-Saturn-Catalog',
    'X-Saturn-Protected',
    'Content-Range',
    'Accept-Ranges',
    'Retry-After',
  ],
}));

app.use(express.json());
app.use(cookieParser());

app.get('/api/health', (req, res) => {
  const ready = require('mongoose').connection.readyState === 1;
  res.status(ready ? 200 : 503).json({ status: ready ? 'ok' : 'starting' });
});

// CORS controls access to responses. Also reject cross-site form posts from
// unknown origins before they can change a cookie-backed session.
app.use('/api/auth', (req, res, next) => {
  const origin = req.get('Origin');
  if (req.method === 'POST' && origin && !origins.includes(origin) &&
      origin !== process.env.BACKEND_URL && !app.locals.demo) {
    return res.status(403).json({ message: 'Unrecognized application origin.' });
  }
  next();
}, require('./routes/auth'));

app.use('/api/playback', require('./routes/playback')({ origins }));
app.use('/api/songs', require('./routes/songs'));
app.use('/api/playlists', require('./routes/playlists'));
app.use('/api/releases', require('./routes/releases'));

app.use('/api', (req, res) => res.status(404).json({ message: 'Unknown endpoint.' }));

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.parse.failed') return res.status(400).json({ message: 'Invalid JSON.' });
  console.error('Request failed:', err.name);
  res.status(500).json({ message: 'Something went wrong. Please try again.' });
});

module.exports = app;