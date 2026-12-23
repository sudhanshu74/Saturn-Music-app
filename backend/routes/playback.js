const express = require('express');
const { once } = require('node:events');
const rateLimit = require('express-rate-limit');
const createPlayback = require('../services/playbackAuthorization');
const cloudinary = require('../services/cloudinary');

function requireSafe(ok) {
  if (!ok) throw new Error('Protected delivery unavailable');
}

// Operator attestation of reserved headroom after non-audio use and safety margins.
// A dashboard reading never resets the durable counters.
function available(env, req) {
  const data = JSON.parse(env.SATURN_PLAYBACK_CAPACITY_JSON);
  const verified = Date.parse(data.verifiedAt);
  const now = Date.now();
  const downstream = Number(env.SATURN_PLAYBACK_BYTES);
  const origin = Number(env.SATURN_PLAYBACK_ORIGIN_BYTES);
  // A loopback-only development listener does not use Render egress. Never
  // accept a client-supplied Host or forwarded address as proof of locality.
  const local = env.NODE_ENV === 'development' && !env.RENDER &&
    env.BACKEND_URL === 'http://localhost:5000' && req.socket.localAddress === '127.0.0.1' &&
    req.socket.remoteAddress === '127.0.0.1' && req.socket.localPort === 5000;
  const availableBytes = local ? data.localBytes : data.renderBytes;
  requireSafe(env.SATURN_PLAYBACK_ENABLED === 'true' && (env.SATURN_PLAYBACK_STOP ?? 'false') === 'false' &&
    data.noOverages === true && data.backend === env.BACKEND_URL && !!data.backend &&
    data.cloud === env.CLOUDINARY_CLOUD_NAME && !!data.cloud &&
    verified <= now && now - verified < 86400000 && new Date(verified).toISOString() === data.verifiedAt &&
    Number.isSafeInteger(availableBytes) && availableBytes >= downstream && downstream > 0 &&
    Number.isSafeInteger(data.cloudBytes) && data.cloudBytes >= origin && origin > 0);
}

const types = { mp3: 'audio/mpeg', mp4: 'audio/mp4', m4a: 'audio/mp4', wav: 'audio/wav' };

async function transfer(req, res, lease, env, fetchOrigin) {
  const abort = new AbortController();
  const { signal } = abort;
  const stop = () => abort.abort();
  const deadline = setTimeout(stop, Math.max(0, lease.until - Date.now()));
  res.once('close', stop);
  let polling = false;
  const monitor = setInterval(async () => {
    if (polling || signal.aborted) return;
    polling = true;
    try { available(env, req); await lease.recheck(); }
    catch { stop(); }
    finally { polling = false; }
  }, 1000);
  try {
    const { asset, first, last, head } = lease;
    const range = req.headers.range !== undefined;
    const size = last - first + 1;
    const contentRange = 'bytes ' + first + '-' + last + '/' + asset.bytes;
    const url = cloudinary({ cloudName: env.CLOUDINARY_CLOUD_NAME,
      apiKey: env.CLOUDINARY_API_KEY, apiSecret: env.CLOUDINARY_API_SECRET }).signedOrigin(lease.songId, asset);
    const status = range ? 206 : 200;
    const headers = { 'Content-Type': types[asset.format], 'Content-Length': String(size),
      'Accept-Ranges': 'bytes', ...(range && { 'Content-Range': contentRange }) };
    requireSafe(!res.destroyed);
    available(env, req);
    if (head) {
      res.status(status).set(headers).end();
      return;
    }
    lease.beginOrigin();
    const upstream = await fetchOrigin(url, { signal, redirect: 'error', credentials: 'omit',
      headers: { 'Accept-Encoding': 'identity', ...(range && { Range: 'bytes=' + first + '-' + last }) } });
    const mime = upstream.headers.get('content-type')?.split(';')[0].toLowerCase();
    requireSafe(upstream.status === status && upstream.body &&
      (mime === headers['Content-Type'] || (headers['Content-Type'] === 'audio/mp4' && mime === 'video/mp4') ||
        (asset.format === 'wav' && mime === 'audio/x-wav')) &&
      upstream.headers.get('content-length') === String(size) &&
      (!range || upstream.headers.get('content-range') === contentRange) &&
      (upstream.headers.get('content-encoding') || 'identity') === 'identity');
    // The upstream request may have stalled while the user logged out.
    await lease.recheck();
    signal.throwIfAborted();
    let received = 0;
    for await (const bytes of upstream.body) {
      signal.throwIfAborted();
      available(env, req);
      if (!received) res.status(status).set(headers);
      received += bytes.byteLength;
      if (!lease.write(res, Buffer.from(bytes))) await once(res, 'drain', { signal });
    }
    requireSafe(received === size);
    res.end();
  } finally {
    stop();
    clearTimeout(deadline);
    clearInterval(monitor);
    res.off('close', stop);
    // Only local metered writes can settle. Every opened origin retains full charge.
    await lease.finish().catch(() => {});
  }
}

module.exports = function gateway({ origins, env = process.env, redis,
  fetchOrigin = (...args) => fetch(...args) }) {
  const router = express.Router();
  const playback = createPlayback({ redis, env, gateway: true });
  router.use((req, res, next) => {
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    if (env.SATURN_PLAYBACK_ENABLED !== 'true') return res.status(404).end();
    if (!origins.includes(req.headers.origin) || req.url.includes('?')) return res.status(403).end();
    next();
  });
  router.use(rateLimit({ windowMs: 60000, max: 240, handler: (_, res) => res.status(429).end() }));
  async function handle(req, res) {
    let streaming = false;
    try {
      available(env, req);
      const token = /^Bearer (\S+)$/.exec(req.headers.authorization)?.[1];
      const proof = { token, songId: req.params.id, tab: req.headers['x-saturn-tab'] };
      if (req.method === 'POST') return res.json(await playback.issue(proof));
      const permission = req.headers['x-playback'];
      requireSafe(typeof permission === 'string' && permission.length === 36);
      const lease = await playback.reserve({ ...proof, permission, head: req.method === 'HEAD',
        range: req.headers.range });
      streaming = true;
      await transfer(req, res, lease, env, fetchOrigin);
    } catch (error) {
      if (res.headersSent || res.destroyed) return res.destroy();
      if (error instanceof createPlayback.InvalidRange) {
        return res.status(416).set('Content-Range', 'bytes */' + error.size).end();
      }
      for (const name of ['Content-Length', 'Content-Range', 'Accept-Ranges', 'Content-Type']) res.removeHeader(name);
      res.status(streaming ? 502 : 403).end();
    }
  }
  router.post('/:id/grant', handle);
  router.get('/:id/audio', handle);
  return router;
};
