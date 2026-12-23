const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const sessions = require('./sessions');
const Song = require('../models/Song');
const charge = require('./deliveryBudget');

// Compare the exact account snapshot before replacing it. No WATCH state on
// the discovery client's shared socket. Expiry and write are one operation.
const CAS = `
local current = redis.call('GET', KEYS[1])
if (current or '') ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
return 1`;

function check(ok) {
  if (!ok) throw new Error('Playback denied');
}

function settings(env) {
  check(env.SATURN_PLAYBACK_ENABLED === 'true' && (env.SATURN_PLAYBACK_STOP ?? 'false') === 'false');
  function number(name, fallback, max = Number.MAX_SAFE_INTEGER) {
    const raw = env['SATURN_PLAYBACK_' + name] ?? String(fallback);
    check(/^[1-9]\d*$/.test(raw) && Number(raw) <= max);
    return Number(raw);
  }
  return {
    bytes: number('BYTES', 0), requests: number('REQUESTS', 0),
    ttl: number('TTL_SECONDS', 60, 3600) * 1000,
    lease: number('LEASE_SECONDS', 90, 3600) * 1000,
    streams: number('STREAMS', 2, 32),
    perMinute: number('REQUESTS_PER_MINUTE', 60),
    bytesPerMinute: number('BYTES_PER_MINUTE', 6000000),
    timeout: number('REDIS_TIMEOUT_MS', 1500, 10000),
  };
}

async function recording(songId) {
  const song = await Song.findById(songId).select('owner audioFile audioStorage').lean();
  check(song?.owner);
  const asset = song.audioStorage;
  if (asset) {
    check(asset.provider === 'cloudinary' && asset.deliveryType === 'authenticated' &&
      typeof asset.assetId === 'string' && asset.assetId.length > 0 && Number.isSafeInteger(asset.version) &&
      asset.version > 0 && /^[a-f0-9]{64}$/.test(asset.checksum) &&
      asset.publicId === 'saturn/audio/' + songId + '-' + asset.checksum);
    return { identity: [asset.assetId, asset.version, asset.checksum].join(':'), size: asset.bytes };
  }
  check(song.audioFile);
  const file = await mongoose.connection.db.collection('media.files')
    .findOne({ _id: song.audioFile }, { projection: { length: 1 } });
  check(file);
  return { identity: String(song.audioFile), size: file.length };
}

// Internal only. The bearer must be supplied independently of the permission.
// Never trust a caller-supplied account, role, asset URL or byte count.
function createPlayback({ redis, env = process.env, clock = Date.now } = {}) {
  async function update(key, limits, change) {
    const client = redis ?? require('../config/redis');
    check(client?.isReady);
    const ttl = Math.max(60000, limits.ttl, limits.lease);
    const signal = AbortSignal.timeout(limits.timeout);
    const connection = client.withAbortSignal(signal);
    for (let retry = 0; retry < 5; retry++) {
      const raw = await connection.get(key);
      const now = clock();
      const state = raw === null ? { grants: {}, leases: [], start: now, requests: 0, bytes: 0 } : JSON.parse(raw);
      check(state.start <= now);
      if (now - state.start >= 60000) Object.assign(state, { start: now, requests: 0, bytes: 0 });
      state.leases = state.leases.filter(item => item.until > now);
      for (const [sid, grant] of Object.entries(state.grants)) {
        if (grant.until <= now) delete state.grants[sid];
      }
      const result = change(state, now);
      const saved = await connection.eval(CAS, { keys: [key], arguments: [raw ?? '', JSON.stringify(state), String(ttl)] });
      if (saved === 1) return result;
      check(saved === 0);
    }
    check(false);
  }

  async function run(action, { token, songId, permission, start, end, head = false }) {
    const limits = settings(env);
    const jwt = sessions.read(token);
    check(jwt?.sid && typeof songId === 'string' && /^[a-f0-9]{24}$/.test(songId));
    const user = await sessions.activeUser(jwt);
    check(user && ['user', 'artist', 'admin'].includes(user.role));
    const track = await recording(songId);
    check(Number.isSafeInteger(track.size) && track.size > 0);
    const key = 'saturn:playback:v1:' + jwt.id;
    const expires = jwt.exp * 1000;
    const result = await update(key, limits, (state, now) => {
      check(now < expires && ++state.requests <= limits.perMinute);
      const grant = state.grants[jwt.sid];
      if (action !== 'issue') {
        check(grant && grant.id === permission && grant.track === songId && grant.identity === track.identity);
      }
      if (action !== 'reserve') {
        // Replacing this random generation invalidates the previous permission.
        // Existing transfers retain their leases until release or expiry.
        check(grant || Object.keys(state.grants).length < 5); // existing five-device session cap
        const id = randomUUID();
        const until = Math.min(now + limits.ttl, expires);
        state.grants[jwt.sid] = { id, track: songId, identity: track.identity, until };
        return { permission: id, expiresAt: until };
      }

      const first = start ?? 0, last = end ?? track.size - 1;
      check(typeof head === 'boolean' && Number.isSafeInteger(first) && Number.isSafeInteger(last) &&
        first >= 0 && last >= first && last < track.size);
      const bytes = head ? 0 : last - first + 1;
      check(state.leases.length < limits.streams && state.bytes <= limits.bytesPerMinute - bytes);
      state.bytes += bytes;
      const lease = { id: randomUUID(), until: Math.min(now + limits.lease, expires) };
      state.leases.push(lease);
      return { ...lease, bytes, first, last, head, songId, identity: track.identity };
    });

    if (action === 'reserve') {
      // Deny on either store's failure. Redis holds expire automatically if
      // MongoDB refuses, or the gateway disappears before releasing the lease.
      check(await charge(clock(), result.bytes, limits));
      // Admission may have waited behind another writer. Never return a lease
      // that was replaced or lost while the durable debit was being committed.
      const client = redis ?? require('../config/redis');
      check(client?.isReady);
      const current = JSON.parse(await client.withAbortSignal(AbortSignal.timeout(limits.timeout)).get(key));
      const active = current?.grants?.[jwt.sid];
      check(active?.id === permission && active.until > clock() && clock() < result.until &&
        current.leases.some(lease => lease.id === result.id));
      settings(env);
      result.release = async () => {
        try {
          await update(key, limits, state => {
            state.leases = state.leases.filter(item => item.id !== result.id);
          });
        } catch { throw new Error('Playback release unconfirmed'); }
      };
    }
    return result;
  }

  const guarded = action => async input => {
    try { return await run(action, input); }
    catch { throw new Error('Playback denied'); }
  };
  return { issue: guarded('issue'), renew: guarded('renew'), reserve: guarded('reserve') };
}

module.exports = createPlayback;
