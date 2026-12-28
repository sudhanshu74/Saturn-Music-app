const Snapshot = require('../models/DailyMix');
const User = require('../models/User');
const Song = require('../models/Song');
const { buildMix, publicFields } = require('./catalog');
const redis = require('../config/redis');

const span = 6 * 3600_000;
const offset = 330 * 60_000;
function windowStart(ms) {
  return Math.floor((ms + offset) / span) * span - offset;
}

// Publication is represented by an owned Song. Recheck on every read, even
// after a cache hit. Never store media access grants or stale local URLs.
async function resolveMix({ items, partial }) {
  const ids = items.filter(item => !item.preview).map(item => item._id);
  if (!ids.length) return { songs: items, partial };
  const protectedEnabled = process.env.SATURN_PLAYBACK_ENABLED === 'true' &&
    (process.env.SATURN_PLAYBACK_STOP ?? 'false') === 'false';
  const local = await Song.find({
    _id: { $in: ids }, owner: { $ne: null },
    ...(!protectedEnabled && { 'audioStorage.deliveryType': { $ne: 'authenticated' } }),
  }).select(publicFields + ' owner').populate({
    path: 'owner', match: { role: 'artist', isVerified: true }, select: '_id',
  }).lean();
  const byId = new Map();
  for (const { owner, ...song } of local) if (owner) byId.set(String(song._id), song);
  return { songs: items.map(item => item.preview ? item : byId.get(item._id)).filter(Boolean), partial };
}

async function personalize(user, start) {
  const profile = user.recentArtists ? user : await User.findById(user.id).select('recentArtists').orFail();
  return buildMix(profile, start);
}

function createDailyMix({ cache = redis, generate = personalize, now = Date.now } = {}) {
  const pending = new Map();
  async function load(user, start, id) {
    const key = 'saturn:daily:v1:' + id;
    if (cache?.isReady) {
      try {
        const hit = JSON.parse(await cache.withAbortSignal(AbortSignal.timeout(1000)).get(key));
        if (hit?._id === id && Array.isArray(hit.items) && hit.items.length <= 20 &&
            hit.items.every(t => t.preview === true || /^[a-f0-9]{24}$/.test(t._id))) return hit;
      } catch { /* Redis is optional for discovery. */ }
    }
    let snapshot = await Snapshot.findById(id).lean();
    const end = start + span;
    if (!snapshot) {
      const { songs, partial } = await generate(user, start);
      if (!songs.length || now() >= end) return { items: [], partial };
      const items = songs.slice(0, 20).map(song => song.preview ? song : { _id: String(song._id) });
      // Multiple processes may compute candidates. Only the unique insert winner
      // can be served or cached. No transaction spans provider requests.
      try {
        snapshot = await Snapshot.findOneAndUpdate({ _id: id },
          { $setOnInsert: { expiresAt: new Date(end), items, partial } },
          { upsert: true, returnDocument: 'after', runValidators: true, writeConcern: { w: 'majority' } }).lean();
      } catch (error) {
        if (error.code !== 11000) throw error;
        snapshot = await Snapshot.findById(id).lean().orFail();
      }
    }
    const ttl = Math.floor((end - now()) / 1000);
    if (cache?.isReady && ttl > 0) {
      try {
        await cache.withAbortSignal(AbortSignal.timeout(1000)).setEx(key, ttl, JSON.stringify(snapshot));
      } catch { /* The canonical snapshot is already durable. */ }
    }
    return snapshot;
  }

  return async function dailyMix(user) {
    const start = windowStart(now());
    const id = user.id + ':' + start;
    if (!pending.has(id)) {
      pending.set(id, load(user, start, id).finally(() => pending.delete(id)));
    }
    const result = await resolveMix(await pending.get(id));
    return windowStart(now()) === start ? result : dailyMix(user);
  };
}

module.exports = { dailyMix: createDailyMix(), createDailyMix, windowStart };
