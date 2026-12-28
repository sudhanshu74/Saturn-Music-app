const { test } = require('node:test');
const assert = require('node:assert/strict');
process.env.REDIS_URL = '';
const redis = require.resolve('../config/redis');
require(redis);
let calls = 0;
require.cache[redis].exports = {
  isReady: true, withAbortSignal() { return this; },
  async eval() { return [JSON.stringify([{ _id: String(++calls) }]), 100]; },
};
const catalog = require('../services/catalog');
test('simultaneous reads share Redis and hits promote only through remaining TTL', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 10000 });
  const first = await Promise.all([catalog.charts(), catalog.charts()]);
  assert.deepEqual(first[0], first[1]);
  t.mock.timers.tick(99);
  await catalog.charts();
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  await catalog.charts();
  assert.equal(calls, 2);
});
