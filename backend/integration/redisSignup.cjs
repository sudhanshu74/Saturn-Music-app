// Opt in only against a freshly created disposable Redis on IPv4 loopback.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createClient } = require('redis');
const { createChallenges, redisStore } = require('../services/signupOtp');
const port = Number(process.argv[2]);
assert.ok(Number.isInteger(port) && port > 1024 && port < 65536);
process.env.JWT_SECRET = crypto.randomUUID();
const clients = Array.from({ length: 2 }, () => createClient({
  socket: { host: '127.0.0.1', port, reconnectStrategy: false },
}));
async function run() {
  await Promise.all(clients.map(c => c.connect()));
  assert.equal(await clients[0].dbSize(), 0);
  let time = Date.now();
  const pair = clients.map(c => createChallenges(redisStore(c), () => time));
  const email = 'synthetic@example.invalid';
  const { challenge, code } = await pair[0].issue(email, { sealed: 'fixture' });
  const [key] = await clients[0].keys('saturn:signup:v1:*');
  const initial = await clients[0].pTTL(key);
  assert.ok(initial > 0 && initial <= 900000);
  const expires = JSON.parse(await clients[0].get(key)).expires;
  time += 60000;
  const results = await Promise.allSettled(pair.map(c => c.issue(email, { challenge })));
  const success = results.filter(r => r.status === 'fulfilled');
  assert.equal(success.length, 1);
  assert.equal(JSON.parse(await clients[0].get(key)).expires, expires);
  assert.ok(await clients[0].pTTL(key) <= 960000); // simulated clock advanced one minute
  await assert.rejects(pair[0].consume(email, challenge, code), { status: 400 });
  const consume = c => c.consume(email, challenge, success[0].value.code);
  const reads = await Promise.allSettled(pair.map(consume));
  assert.equal(reads.filter(r => r.status === 'fulfilled').length, 1);
  await assert.rejects(consume(pair[0]), { status: 400 });
  await require('./checkUpstash.cjs')(clients[0]);
  console.log('Redis signup CAS, expiry preservation, concurrent resend, consume and replay passed');
}
run().catch(e => { console.error('Redis integration failed', e.name, e.stack.split('\n').find(s => s.includes('redisSignup.cjs:'))?.trim()); process.exitCode = 1; })
  .finally(() => clients.forEach(c => { if (c.isOpen) c.destroy(); }));
