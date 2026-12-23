const { verifier, CapacityError } = require('./mediaCapacity');
const cloudinary = require('./cloudinary');
const imagekit = require('./imagekit');

// Construct clients lazily. Reading a release never loads credentials or asks
// the providers for usage. Runtime configuration changes require a restart.
function createRuntime(env, factories = { cloudinary, imagekit }) {
  let providers;
  return function uploads({ cleanup = false } = {}) {
    const mode = env.SATURN_MEDIA_UPLOAD_MODE ?? 'gridfs';
    if (mode === 'gridfs') return {};
    if (mode !== 'cloud' || (!cleanup && env.SATURN_PROTECTED_UPLOADS !== 'true')) throw new CapacityError();
    if (!providers) {
      try {
        const cloudName = env.CLOUDINARY_CLOUD_NAME;
        const endpoint = env.IMAGEKIT_URL_ENDPOINT;
        if (!validCloud(cloudName) || !validEndpoint(endpoint)) throw new CapacityError();
        const audio = factories.cloudinary({ cloudName, apiKey: env.CLOUDINARY_API_KEY,
          apiSecret: env.CLOUDINARY_API_SECRET });
        const cover = factories.imagekit({ privateKey: env.IMAGEKIT_PRIVATE_KEY, urlEndpoint: endpoint });
        if (!audio || !cover || !audio.usage) throw new CapacityError();
        providers = { audio, cover, verify: verifier({ usage: audio.usage, cloudName, endpoint,
          checkpoint: env.IMAGEKIT_CAPACITY_JSON }) };
      } catch { throw new CapacityError(); }
    }
    return providers;
  };
}

// Applies only to new admissions, never to lookup, recovery or delivery.
function cloudMp3Only(env = process.env) {
  return env.SATURN_MEDIA_UPLOAD_MODE === 'cloud';
}

function validCloud(name) {
  return typeof name === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(name);
}

function validEndpoint(endpoint) {
  return typeof endpoint === 'string' && /^https:\/\/ik\.imagekit\.io\/[A-Za-z0-9_-]{1,128}$/.test(endpoint);
}

// Construct only the two canonical, untransformed routes. Never redirect to
// a caller-supplied URL or proxy a remote request through Express.
function destination(song, kind, env) {
  const asset = song[kind + 'Storage'];
  if (!asset || typeof asset.checksum !== 'string' || !/^[a-f0-9]{64}$/.test(asset.checksum) || !/^[a-f0-9]{24}$/.test(song._id)) return null;
  const name = song._id + '-' + asset.checksum;
  if (kind === 'audio') {
    if ((asset.deliveryType !== undefined && asset.deliveryType !== 'upload') ||
        !validCloud(env.CLOUDINARY_CLOUD_NAME) || asset.provider !== 'cloudinary' ||
        typeof asset.secureUrl !== 'string' || typeof asset.assetId !== 'string' || !asset.assetId.trim() ||
        asset.publicId !== 'saturn/audio/' + name ||
        !['mp3', 'wav', 'm4a', 'mp4'].includes(asset.format)) return null;
    return cloudinary.deliveryUrl(env.CLOUDINARY_CLOUD_NAME, asset.publicId, asset.format, asset.secureUrl);
  }
  const path = '/saturn/covers/' + name + '.webp';
  if (!validEndpoint(env.IMAGEKIT_URL_ENDPOINT) || asset.provider !== 'imagekit' ||
      asset.format !== 'webp' || typeof asset.fileId !== 'string' || !asset.fileId.trim() || asset.path !== path) return null;
  return env.IMAGEKIT_URL_ENDPOINT + path;
}

function redirect(res, song, kind, env = process.env) {
  if (!song?.[kind + 'Storage'] || env.SATURN_CDN_REDIRECTS !== 'true' ||
      (env.SATURN_CDN_EMERGENCY_STOP ?? 'false') !== 'false') return false;
  const target = destination(song, kind, env);
  if (!target) return false;
  res.status(307).set({ Location: target, 'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer', 'Content-Length': '0' }).end();
  return true;
}

module.exports = { cloudMp3Only, createRuntime, uploads: createRuntime(process.env), destination, redirect };
