// Opt-in compatibility probe. No dotenv, application keys, database scans or mail.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createClient } = require('redis');
const { redisStore, createChallenges } = require('../services/signupOtp');

async function probe(client) {
  const key = 'saturn:probe:' + randomUUID();
  const owner = randomUUID();
  const run = () => client.withAbortSignal(AbortSignal.timeout(3000));
  assert.equal(await run().ping(), 'PONG');
  const store = redisStore(client);
  const until = Date.now() + 60000;
  assert.equal(await run().set(key, JSON.stringify({ owner }), { NX: true, PX: 60000 }), 'OK');
  try {
    let now = Date.now();
    const otp = createChallenges({
      async get() {
        const raw = await store.get(key);
        assert.equal(JSON.parse(raw)?.owner, owner);
        return raw;
      },
      swap: (_, old, next, expiry) => store.swap(key, old, next, Math.min(expiry, until), until),
    }, () => now);
    const email = 'probe@example.invalid';
    const { challenge, code } = await otp.issue(email, { sealed: 'synthetic' });
    now += 60000;
    const resend = () => otp.issue(email, { challenge });
    const sends = await Promise.allSettled([resend(), resend()]);
    const winners = sends.filter(r => r.status === 'fulfilled');
    assert.equal(winners.length, 1);
    await assert.rejects(otp.consume(email, challenge, code), { status: 400 });
    const verify = () => otp.consume(email, challenge, winners[0].value.code);
    const results = await Promise.allSettled([verify(), verify()]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    await assert.rejects(verify(), { status: 400 });
    const ttl = await run().pTTL(key);
    assert.ok(ttl > 0 && ttl <= 60000);
    const raw = await store.get(key);
    assert.equal(await store.swap(key, raw, raw, Date.now() - 5000, until), -1);
  } finally {
    const raw = await store.get(key);
    if (raw !== null) {
      assert.equal(JSON.parse(raw).owner, owner);
      assert.equal(await run().eval(
        "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",
        { keys: [key], arguments: [raw] }), 1);
    }
    assert.equal(await store.get(key), null);
  }
}

module.exports = probe;

async function main() {
  const url = new URL(require('node:fs').readFileSync(0, 'utf8').trim());
  assert.ok(url.protocol === 'rediss:' && url.hostname.endsWith('.upstash.io') && url.password &&
    ['', '/', '/0'].includes(url.pathname) && !url.search && !url.hash);
  process.env.JWT_SECRET = randomUUID();
  const client = createClient({ url: url.href, disableOfflineQueue: true,
    socket: { tls: true, servername: url.hostname, rejectUnauthorized: true,
      reconnectStrategy: false, connectTimeout: 5000 } });
  client.on('error', () => {});
  try {
    await client.connect();
    await probe(client);
    console.log('PASS TLS, authentication, PING, Lua CAS, resend, replay, expiration, TTL and cleanup');
  } finally {
    if (client.isOpen) client.destroy();
  }
}

if (require.main === module) main().catch(() => {
  console.error('Probe unsuccessful. Check endpoint, authentication, permissions and clocks privately. Probe TTL 60 seconds.');
  process.exitCode = 1;
});
