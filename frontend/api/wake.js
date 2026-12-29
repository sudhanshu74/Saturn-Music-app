import https from 'node:https';

const HEALTH = 'https://saturn-music-app.onrender.com/api/health';
const TIMEOUT_MS = 110_000; // Leave ten seconds inside the 120 s function budget.
const MAX_BYTES = 4096;
let busy = false;
let nextAllowed = 0;

function reply(status) {
  return Response.json({ ready: status === 200 }, {
    status,
    headers: {
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(status === 405 && { Allow: 'POST' }),
    },
  });
}

async function checkHealth(signal) {
  // A single fresh connection. https.get never follows redirects or retries.
  const upstream = await new Promise((resolve, reject) => {
    https.get(HEALTH, { agent: false, signal, headers: { Accept: 'application/json' } }, resolve)
      .once('error', reject);
  });
  try {
    const { statusCode, headers } = upstream;
    const challenge = headers['cf-mitigated'] === 'challenge';
    const limited = headers['x-render-routing'] === 'hibernate-rate-limited';
    console.info('wake response', { statusCode, challenge, limited });
    if (statusCode !== 200 || challenge || limited ||
        headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') return false;

    let size = 0;
    const chunks = [];
    for await (const chunk of upstream) {
      size += chunk.length;
      if (size > MAX_BYTES) return false;
      chunks.push(chunk);
    }
    const body = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
    return JSON.parse(body)?.status === 'ok';
  } finally {
    upstream.destroy();
  }
}

export default {
  async fetch(request) {
    // Use only the exact generated Preview URL under Vercel Authentication.
    const { VERCEL_ENV, VERCEL_URL } = process.env;
    const url = new URL(request.url);
    if (VERCEL_ENV !== 'preview' || !VERCEL_URL || url.origin !== 'https://' + VERCEL_URL) return reply(404);
    if (request.method !== 'POST') return reply(405);
    const headers = request.headers;
    if (headers.get('origin') !== url.origin || headers.get('sec-fetch-site') !== 'same-origin' ||
        headers.get('x-saturn-wake') !== '1' || headers.has('purpose') || headers.has('sec-purpose') ||
        url.search || Number(headers.get('content-length')) > 0) return reply(403);

    // Best effort per warm instance. Preview protection is the access boundary.
    if (busy || Date.now() < nextAllowed) return reply(429);
    busy = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const ready = await checkHealth(controller.signal);
      return reply(ready ? 200 : 503);
    } catch {
      return reply(controller.signal.aborted ? 504 : 503);
    } finally {
      clearTimeout(timeout);
      nextAllowed = Date.now() + 60_000;
      busy = false;
    }
  },
};
