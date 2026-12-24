const { test } = require('node:test');
const assert = require('node:assert/strict');
const redis = require('redis');
const { EventEmitter } = require('node:events');

test('Redis stays reconnectable after an extended outage and never logs raw connection errors', t => {
  const client = new EventEmitter();
  client.connect = async () => {};
  let options;
  t.mock.method(redis, 'createClient', config => { options = config; return client; });
  const warn = t.mock.method(console, 'warn', () => {});
  process.env.REDIS_URL = 'rediss://fixture.invalid';
  assert.equal(require('../config/redis'), client);
  assert.equal(options.disableOfflineQueue, true);
  assert.deepEqual([0, 3, 50].map(options.socket.reconnectStrategy), [1000, 8000, 300000]);
  client.emit('error', new Error('sensitive detail'));
  client.emit('error', new Error('sensitive detail'));
  assert.equal(warn.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(warn.mock.calls[0].arguments), /sensitive detail/);
});
