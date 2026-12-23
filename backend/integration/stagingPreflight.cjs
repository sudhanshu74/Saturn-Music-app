// Read-only staging checks. Never import app.js, open Redis or load dotenv defaults.
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { parse } = require('dotenv');
const { mongo } = require('mongoose');
const { imageReport, cloudReport } = require('../services/mediaCapacity');
const cloudinary = require('../services/cloudinary');

function verify(ok, name) {
  if (!ok) throw new Error(name);
}

function configuration() {
  const read = file => parse(readFileSync(resolve(__dirname, file)));
  const env = read('../.env.staging');
  const frontend = read('../../frontend/.env.staging');
  const db = new URL(env.MONGO_URI);
  verify(db.protocol === 'mongodb+srv:' && db.hostname.endsWith('.mongodb.net') &&
    db.username === 'saturn_staging_user' && db.password && db.pathname === '/saturn_staging' &&
    !db.search && !db.hash, 'staging database');
  const redis = new URL(env.REDIS_URL);
  verify(redis.protocol === 'rediss:' && redis.hostname.endsWith('.upstash.io') &&
    redis.password, 'Redis configuration');
  verify(env.NODE_ENV === 'development' && env.PORT === '5000' &&
    env.BACKEND_URL === 'http://localhost:5000' && env.FRONTEND_URL === 'http://localhost:5173' &&
    frontend.VITE_API_URL === env.BACKEND_URL && !env.EXTRA_FRONTEND_ORIGINS, 'origins');
  verify(env.JWT_SECRET && env.REFRESH_TOKEN_SECRET && env.JWT_SECRET !== env.REFRESH_TOKEN_SECRET,
    'session configuration');
  verify(env.SATURN_MEDIA_UPLOAD_MODE === 'gridfs' && env.SATURN_CDN_REDIRECTS === 'false' &&
    env.SATURN_PROTECTED_UPLOADS !== 'true' && env.SATURN_PLAYBACK_ENABLED !== 'true' &&
    frontend.VITE_PROTECTED_PLAYBACK !== 'true', 'disabled defaults');
  verify(env.IMAGEKIT_PRIVATE_KEY && /^https:\/\/ik\.imagekit\.io\/[\w-]+$/.test(env.IMAGEKIT_URL_ENDPOINT) &&
    /^[\w-]+$/.test(env.CLOUDINARY_CLOUD_NAME || ''), 'media configuration');
  return env;
}

async function inspectDatabase(db) {
  verify(db.databaseName === 'saturn_staging', 'database name');
  const { authInfo } = await db.command({ connectionStatus: 1 });
  const roles = authInfo.authenticatedUserRoles;
  verify(authInfo.authenticatedUsers.length === 1 &&
    authInfo.authenticatedUsers[0].user === 'saturn_staging_user' &&
    roles.length === 1 && roles[0].db === db.databaseName && roles[0].role === 'readWrite',
  'restricted database role');
  const stats = await db.command({ dbStats: 1 });
  return { dataBytes: stats.dataSize, storageBytes: stats.storageSize, indexBytes: stats.indexSize,
    legacySongs: await db.collection('songs').countDocuments({
      audioFile: { $type: 'objectId' }, audioStorage: { $exists: false },
    }) };
}

async function inspectProviders(env) {
  const image = imageReport(env.IMAGEKIT_CAPACITY_JSON, env.IMAGEKIT_URL_ENDPOINT, Date.now());
  const provider = cloudinary({ cloudName: env.CLOUDINARY_CLOUD_NAME,
    apiKey: env.CLOUDINARY_API_KEY, apiSecret: env.CLOUDINARY_API_SECRET });
  const cloud = cloudReport(await provider.usage(), Date.now());
  return { cloudCreditHeadroom: cloud.limit - cloud.credits,
    imageAttestedAt: new Date(image.time).toISOString(),
    imageStorageHeadroom: image.storageLimitBytes - image.storageBytes,
    imageBandwidthHeadroom: image.bandwidthLimitBytes - image.bandwidthBytes };
}

async function main() {
  const env = configuration();
  const client = new mongo.MongoClient(env.MONGO_URI, { serverSelectionTimeoutMS: 9000 });
  try {
    console.log(await inspectDatabase(client.db()));
    console.log(await inspectProviders(env));
    console.log('Separate operator confirmation required for Redis isolation and workspace capacity.');
  } finally { await client.close(); }
}

if (require.main === module) main().catch(() => {
  console.error('Staging checks failed. Check configuration, roles and current provider reports.');
  process.exitCode = 1;
});

module.exports = { configuration, inspectDatabase, inspectProviders };
