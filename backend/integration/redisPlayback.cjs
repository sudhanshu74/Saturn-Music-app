// Opt-in only. Never accept a Redis URL or a host supplied by the environment.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { createClient } = require('redis');
const mongoose = require('mongoose');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');
Object.assign(process.env, { NODE_ENV: 'test', REDIS_URL: '', JWT_SECRET: randomUUID(), REFRESH_TOKEN_SECRET: randomUUID() });
const sessions = require('../services/sessions');
const playback = require('../services/playbackAuthorization');
const User = require('../models/User');
const Song = require('../models/Song');
const [cli, container] = process.argv.slice(2);
assert.match(container, /^[0-9a-f]{64}$/);
const docker = (...args) => execFileSync(cli, ['-H', 'npipe:////./pipe/dockerDesktopLinuxEngine', ...args],
  { encoding: 'utf8', timeout: 30000, windowsHide: true }).trim();
function isolatedPort() {
  const [info] = JSON.parse(docker('inspect', container));
  assert.equal(info.Id, container);
  assert.equal(info.Config.Labels['saturn.temp'], '236-110c9f7');
  assert.equal(info.Config.Image, 'redis:7.4-alpine');
  assert.ok(Object.hasOwn(info.HostConfig.Tmpfs || {}, '/data') || info.Mounts.some(m => m.Type === 'tmpfs' && m.Destination === '/data'));
  const ports = info.NetworkSettings.Ports['6379/tcp'];
  assert.equal(ports.length, 1);
  assert.equal(ports[0].HostIp, '127.0.0.1');
  return Number(ports[0].HostPort);
}
const clients = [];
async function connect() {
  const c = createClient({ socket: { host: '127.0.0.1', port: isolatedPort(), reconnectStrategy: false },
    disableOfflineQueue: true });
  c.on('error', () => {});
  clients.push(c);
  await c.connect();
  assert.equal((await c.configGet('save')).save, '');
  assert.equal((await c.configGet('appendonly')).appendonly, 'no');
  return c;
}
const deny = p => assert.rejects(p, /Playback denied/);
let db;
async function main() {
  const a = await connect(), b = await connect();
  assert.equal(await a.dbSize(), 0);
  console.log((await a.info('server')).split('\n').find(s => s.startsWith('redis_version:')));
  db = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(db.getUri('playback_redis'));
  const user = await User.create({ username: 'isolated', email: randomUUID() + '@example.test',
    password: randomUUID(), isVerified: true });
  let token;
  await sessions.login({ cookies: {} }, { set() { return this; }, cookie() {}, json(body) { token = body.accessToken; } }, user);
  const song = await Song.create({ title: 'test', owner: user._id, artist: 'fixture', audioFile: new mongoose.Types.ObjectId(),
    audioUrl: '/mock', coverUrl: '/cover' });
  await mongoose.connection.db.collection('media.files').insertOne({ _id: song.audioFile, length: 100 });
  const env = { SATURN_PLAYBACK_ENABLED: 'true', SATURN_PLAYBACK_BYTES: '1000', SATURN_PLAYBACK_REQUESTS: '50',
    SATURN_PLAYBACK_TABS: '2', SATURN_PLAYBACK_STREAMS: '2', SATURN_PLAYBACK_LEASE_SECONDS: '1' };
  const input = { token, songId: song.id, tab: 'a'.repeat(32) };
  const key = 'saturn:playback:v1:' + user.id;
  const api = redis => playback({ redis, env });
  const x = api(a), y = api(b);
  const grants = await Promise.all([x.issue(input), y.issue(input)]);
  const active = JSON.parse(await a.get(key));
  const id = Object.values(active.grants)[0].id;
  assert.ok(await a.pTTL(key) > 0);
  await deny(y.reserve({ ...input, permission: grants.find(g => g.permission !== id).permission }));
  const p = { ...input, permission: id };
  const q = { ...input, tab: 'b'.repeat(32) };
  Object.assign(q, await y.issue(q));
  await deny(x.reserve({ ...q, permission: id }));
  const race = await Promise.allSettled([x.reserve(p), y.reserve(q), x.reserve(q), y.reserve(p)]);
  assert.equal(race.filter(r => r.status === 'fulfilled').length, 2);
  await delay(1100);
  const lease = await y.reserve(q);
  await lease.release();
  env.SATURN_PLAYBACK_TTL_SECONDS = '1';
  const short = await y.renew(q);
  await delay(1100);
  await deny(x.reserve({ ...q, ...short }));
  console.log('PASS Lua, generation race, shared leases, tab separation and expiry');

  const original = a.withAbortSignal.bind(a);
  // Drop the acknowledgement after Redis actually commits the Lua write.
  a.withAbortSignal = signal => {
    const real = original(signal);
    return { get: k => real.get(k), eval: async (...args) => {
      assert.equal(await real.eval(...args), 1);
      throw Error('lost response');
    } };
  };
  await deny(x.reserve(p));
  a.withAbortSignal = original;
  assert.equal(JSON.parse(await b.get(key)).leases.length, 1);
  env.SATURN_PLAYBACK_REDIS_TIMEOUT_MS = '50';
  await b.sendCommand(['CLIENT','PAUSE','450','ALL']);
  const started = Date.now();
  await deny(x.reserve(p));
  assert.ok(Date.now() - started < 400, 'waited for the paused server instead of timing out');
  await delay(500);
  delete env.SATURN_PLAYBACK_REDIS_TIMEOUT_MS;
  console.log('PASS ambiguous write and timeout');
  // Force a real eviction. Only the tagged, persistence-free test instance is eligible.
  await b.configSet('maxmemory-policy', 'allkeys-lru');
  await b.configSet('maxmemory', '1');
  await delay(200);
  await b.configSet('maxmemory', '32mb');
  assert.match(await b.info('stats'), /evicted_keys:[1-9]/);
  assert.equal(await b.get(key), null);
  await deny(y.reserve(p));
  const fresh = { ...input, ...await x.issue(input) };
  const ledger = mongoose.connection.db.collection('media_delivery');
  const before = await ledger.findOne({});
  assert.equal(before.days[0].bytes, 300);
  b.destroy();
  await deny(y.reserve(fresh));
  // Exercise catalog fallback with a disconnected local client and stubbed discovery.
  const cacheModule = require.resolve('../config/redis');
  require(cacheModule);
  require.cache[cacheModule].exports = b;
  require('../services/musicService').searchSongs = async () => [{ title: 'mock' }];
  assert.equal((await require('../services/catalog').previews('local'))[0].title, 'mock');
  console.log('PASS eviction, disconnection, independent discovery fallback');
  a.destroy();
  docker('restart', container);
  await delay(500);
  const c = await connect();
  const z = api(c);
  await deny(z.reserve(fresh));
  assert.deepEqual((await ledger.findOne({})).days, before.days);
  env.SATURN_PLAYBACK_BYTES = '400';
  const last = { ...input, ...await z.issue(input) };
  await z.reserve(last);
  await deny(z.reserve(last));
  assert.equal((await ledger.findOne({})).days[0].bytes, 400);
  console.log('PASS restart, durable capacity and refusal above limit');
}
main().catch(e => { console.error(e.message, e.stack.split('\n')[1]); process.exitCode = 1; }).finally(async () => {
  for (const c of clients) if (c.isOpen) c.destroy();
  await mongoose.disconnect();
  await db?.stop();
});
