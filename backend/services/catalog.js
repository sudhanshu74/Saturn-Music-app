const crypto = require('node:crypto');
const Song = require('../models/Song');
const music = require('./musicService');
const redis = require('../config/redis');

const publicFields = 'title artist album genre duration coverUrl audioUrl createdAt';
const latest = { createdAt: -1, _id: -1 };
function releases(query, limit = 50) {
  const filter = { owner: { $exists: true } };
  if (query) {
    const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = ['title', 'artist', 'genre', 'album'].map(key => ({ [key]: pattern }));
  }
  return Song.find(filter).select(publicFields).sort(latest).limit(limit).lean();
}

// Cache only Apple's results. Local tracks are always read from MongoDB so removals take effect.
const localCache = new Map();
const pending = new Map();
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
async function cached(name, seconds, get) {
  const key = 'saturn:v2:' + music.country + ':' + name;
  const saved = localCache.get(key);
  if (saved?.until > Date.now()) return saved.value;
  if (pending.has(key)) return pending.get(key);
  const work = (async () => {
    if (redis?.isReady) {
      try {
        const data = await redis.get(key);
        if (data) return JSON.parse(data);
      } catch { /* Fall through to the provider if Redis is unavailable. */ }
    }
    const value = await get();
    if (value.length) {
      if (localCache.size >= 200) localCache.delete(localCache.keys().next().value);
      localCache.set(key, { until: Date.now() + seconds * 1000, value });
      if (redis?.isReady) redis.setEx(key, seconds, JSON.stringify(value)).catch(() => {});
    }
    return value;
  })();
  pending.set(key, work);
  try { return await work; }
  finally { pending.delete(key); }
}
function previews(query) {
  return cached('search:' + hash(query.toLowerCase()), 3600, () => music.searchSongs(query));
}
function charts() {
  return cached('chart', 900, () => music.topSongs());
}

function unique(tracks) {
  const index = new Map();
  for (const song of tracks) if (!index.has(String(song._id))) index.set(String(song._id), song);
  return [...index.values()];
}

// Keep the daily order reproducible. Refresh the personalized portion on a change in listening history.
async function dailyMix(user) {
  const day = new Date().toISOString().slice(0, 10);
  const artists = user.recentArtists.slice(-2).reverse();
  const seed = day + ':' + user.id;
  const key = 'mix:' + hash(JSON.stringify([seed, artists]));
  const preferred = artists.length ? Song.find({ owner: { $exists: true }, artist: { $in: artists } })
    .select(publicFields).sort(latest).limit(12).lean() : [];
  const personalized = artists.length ? cached(key, 86400, async () => {
    const results = await Promise.all(artists.map(artist => previews(artist)));
    return unique(results.flat());
  }) : [];
  const [matches, fresh, personal, chart] = await Promise.all([
    preferred, releases('', 12), Promise.resolve(personalized).catch(() => null), charts().catch(() => null),
  ]);
  const rank = track => hash(seed + ':' + track._id);
  const shuffle = tracks => [...tracks].sort((a, b) => rank(a).localeCompare(rank(b)));
  const favorites = shuffle(unique([...matches, ...(personal || [])])).slice(0, 12);
  const discovery = shuffle(unique([...fresh, ...(chart || [])]));
  return { songs: unique([...favorites, ...discovery]).slice(0, 20), partial: !chart || !personal };
}
module.exports = { releases, previews, charts, dailyMix, unique, latest, publicFields };
