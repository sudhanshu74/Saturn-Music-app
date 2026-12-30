const crypto = require('node:crypto');

const lifetime = 15 * 60_000;
const cooldown = 60_000;
// Only the writer that observed this exact state may commit. Redis enforces
// expiry even if the process pauses between reading and consuming a code.
const CAS = `
local old = redis.call('GET', KEYS[1]) or ''
if old ~= ARGV[1] then return 0 end
local now = redis.call('TIME')
if tonumber(ARGV[3]) <= now[1]*1000 + math.floor(now[2]/1000) then return -1 end
redis.call('SET', KEYS[1], ARGV[2], 'PXAT', ARGV[4])
return 1`;

class ChallengeError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const invalid = () => new ChallengeError(400, 'Invalid or expired code. Check the code or sign up again.');
const unavailable = () => new ChallengeError(503, 'Verification is temporarily unavailable. Please try again later.');
function digest(...parts) {
  const key = crypto.hkdfSync('sha256', process.env.JWT_SECRET, '', 'saturn/otp/v1', 32);
  return crypto.createHmac('sha256', key).update(JSON.stringify(parts)).digest('hex');
}

function redisStore(client) {
  function connection() {
    if (!client?.isReady) throw unavailable();
    return client.withAbortSignal(AbortSignal.timeout(2000));
  }
  return {
    get: key => connection().get(key),
    swap: (key, old, next, expiry, retainUntil) => connection().eval(CAS, {
      keys: [key], arguments: [old ?? '', next, String(expiry), String(retainUntil)],
    }),
  };
}

// Explicit loopback demo and isolated tests only. Never a Redis outage fallback.
function demoStore(now = Date.now) {
  const entries = new Map();
  function get(key) {
    const item = entries.get(key);
    return item?.expiry > now() ? item.value : null;
  }
  return { get, swap(key, old, next, expiry, retainUntil) {
    if (get(key) !== old) return 0;
    if (expiry <= now()) return -1;
    for (const [id, item] of entries) if (item.expiry <= now()) entries.delete(id);
    if (!entries.has(key) && entries.size >= 100) throw unavailable();
    entries.set(key, { value: next, expiry: retainUntil });
    return 1;
  } };
}

function createChallenges(store, now = Date.now) {
  async function update(email, change) {
    if (typeof email !== 'string' || email.length > 254 || !email.trim()) throw invalid();
    const key = 'saturn:signup:v1:' + digest('email', email.trim().toLowerCase());
    try {
      for (let i = 0; i < 6; i++) {
        const raw = await store.get(key);
        const state = raw ? JSON.parse(raw) : {};
        const result = change(state, now());
        // A last-second resend must not reset the email limit at challenge expiry.
        // The script still rejects the proof at its original absolute deadline.
        const retainUntil = state.sends.at(-1) + lifetime;
        const saved = await store.swap(key, raw, JSON.stringify(state), state.expires, retainUntil);
        if (saved === -1) throw invalid();
        if (saved === 1) {
          if (result instanceof ChallengeError) throw result;
          return result;
        }
      }
    } catch (error) {
      if (error instanceof ChallengeError) throw error;
    }
    throw unavailable();
  }
  function active(s, id, time) {
    if (typeof id !== 'string' || id !== s.id || !s.sealed || s.expires <= time) throw invalid();
  }
  function issue(email, { sealed, challenge }) {
    return update(email, (s, time) => {
      if (!sealed) active(s, challenge, time);
      if (s.next > time) throw new ChallengeError(429, 'Wait 60 seconds between codes.');
      const sends = (s.sends || []).filter(t => t > time - lifetime);
      if (sends.length >= 6) throw new ChallengeError(429, 'Too many codes. Try again in 15 minutes.');
      if (sealed) {
        Object.assign(s, { id: crypto.randomUUID(), sealed, expires: time + lifetime,
          attempts: 0, resends: 0, used: [] });
      } else if (++s.resends > 3) {
        throw new ChallengeError(429, 'Resend limit reached. Sign up again.');
      }
      s.sends = [...sends, time];
      s.next = time + cooldown;
      let code, hash;
      do {
        code = String(crypto.randomInt(100000, 1000000));
        hash = digest('signup', email, s.id, code);
      } while (s.used.includes(hash));
      s.used.push(hash);
      return { challenge: s.id, code, sealed: s.sealed };
    });
  }
  function consume(email, id, code) {
    return update(email, (s, time) => {
      active(s, id, time);
      const expected = Buffer.from(s.used.at(-1), 'hex');
      const valid = typeof code === 'string' && /^\d{6}$/.test(code) &&
        crypto.timingSafeEqual(expected, Buffer.from(digest('signup', email, id, code), 'hex'));
      const payload = s.sealed;
      if (valid || ++s.attempts >= 5) {
        delete s.sealed;
        delete s.used;
        delete s.id;
      }
      return valid ? payload : invalid();
    });
  }
  return { issue, consume };
}

module.exports = { createChallenges, redisStore, demoStore, ChallengeError, digest };
