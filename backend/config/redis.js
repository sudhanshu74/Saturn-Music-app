const redis = require('redis');

let redisClient = null;

if (process.env.REDIS_URL) {
  try {
    redisClient = redis.createClient({
      url: process.env.REDIS_URL,
      // Never replay a reservation queued during an outage. Discovery can miss
      // cache while the same client recovers after an extended network failure.
      disableOfflineQueue: true,
      socket: {
        connectTimeout: 3000,
        reconnectStrategy: retries => Math.min(300_000, 1000 * 2 ** retries),
      },
    });

    let warned = false;
    const warn = () => {
      if (!warned) console.warn('Redis unavailable. Discovery cache bypassed and protected playback blocked.');
      warned = true;
    };
    redisClient.on('error', warn);
    redisClient.on('ready', () => {
      warned = false;
      console.log('Redis connected.');
    });
    redisClient.connect().catch(warn);
  } catch {
    // URL parsing errors can contain credentials.
    console.error('Redis initialization failed. Check REDIS_URL and TLS settings.');
    redisClient = null;
  }
}

module.exports = redisClient;
