const fs = require('node:fs/promises');
const path = require('node:path');
const media = require('./media');
const { TIMEOUT, checksum, request, validate, put } = require('./providerRequest');

const formats = { 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/mp4': 'm4a' };

async function prepare(audio) {
  // Accept only a local Multer file. Never pass a user-supplied URL to the SDK.
  validate(typeof audio.path === 'string' && path.isAbsolute(audio.path) && !/^[\\/]{2}/.test(audio.path));
  const { size } = await fs.stat(audio.path);
  const info = await media.inspectAudio({ path: audio.path, size });
  if (!info || info.mime !== audio.mime) throw new Error('Invalid uploaded audio');
  const data = await fs.readFile(audio.path);
  validate(data.length === size && size < media.AUDIO_LIMIT);
  return { data, meta: { provider: 'cloudinary', deliveryType: 'authenticated', checksum: checksum(data),
    format: formats[info.mime], bytes: size, duration: info.duration } };
}

// Only the untransformed original, optionally with Cloudinary's numeric version.
function deliveryUrl(cloudName, publicId, format, url) {
  const base = 'https://res.cloudinary.com/' + cloudName + '/video/upload/';
  if (typeof url !== 'string' || !url.startsWith(base)) return null;
  const version = url.slice(base.length).match(/^v[1-9]\d{0,15}\//);
  const canonical = base + (version ? version[0] : '') + publicId + '.' + format;
  return url === canonical ? canonical : null;
}

function protectedPath(cloudName, asset) {
  validate(/^[a-zA-Z0-9_-]{1,128}$/.test(cloudName) &&
    asset.provider === 'cloudinary' && asset.deliveryType === 'authenticated' &&
    /^saturn\/audio\/[a-f0-9]{24}-[a-f0-9]{64}$/.test(asset.publicId) &&
    /^[a-f0-9]{64}$/.test(asset.checksum) && asset.publicId.endsWith('-' + asset.checksum) &&
    Number.isSafeInteger(asset.version) && asset.version > 0 && typeof asset.assetId === 'string' &&
    asset.assetId.trim() && ['mp3', 'm4a', 'mp4', 'wav'].includes(asset.format));
  const base = 'https://res.cloudinary.com/' + cloudName + '/video/authenticated/';
  const file = 'v' + asset.version + '/' + asset.publicId + '.' + asset.format;
  validate(asset.secureUrl === base + file);
  return { base, file };
}

function cloudinary({ cloudName, apiKey, apiSecret }, sdk = require('cloudinary').v2) {
  if (!cloudName || !apiKey || !apiSecret) throw new Error('Missing Cloudinary configuration');
  const options = { cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret,
    resource_type: 'video', type: 'authenticated', timeout: TIMEOUT };

  function identify(id, meta) {
    return { ...meta, publicId: 'saturn/audio/' + id + '-' + meta.checksum };
  }

  function verify(result, expected) {
    const type = expected.deliveryType ?? 'upload'; // Records predating protected storage.
    validate(['upload', 'authenticated'].includes(type) &&
      result?.public_id === expected.publicId && result.resource_type === 'video' &&
      result.type === type && !result.video && !result.width && !result.height && typeof result.asset_id === 'string' && result.asset_id &&
      (!expected.assetId || result.asset_id === expected.assetId) && result.bytes === expected.bytes &&
      (result.format === expected.format || (expected.format === 'm4a' && result.format === 'mp4')) &&
      Number.isFinite(result.duration) && result.duration > 0 &&
      Math.abs(result.duration - expected.duration) <= 1);
    const asset = { ...expected, assetId: result.asset_id, secureUrl: result.secure_url, format: result.format };
    if (type === 'authenticated') {
      // Require positive audio evidence, including for AAC in an MP4 container.
      const codec = result.audio?.codec;
      validate(typeof codec === 'string' && (asset.format === 'mp3'
        ? /^mp3$/i : asset.format === 'wav' ? /^pcm/i : /^aac/i).test(codec));
      validate(!expected.version || expected.version === result.version);
      asset.version = result.version;
      protectedPath(cloudName, asset);
    } else {
      validate(deliveryUrl(cloudName, expected.publicId, result.format, result.secure_url));
    }
    return asset;
  }

  // Origin credentials must stay inside the backend. Never use as a Location header.
  function signedOrigin(songId, asset) {
    const { base, file } = protectedPath(cloudName, asset);
    validate(asset.publicId === 'saturn/audio/' + songId + '-' + asset.checksum);
    const url = sdk.url(asset.publicId, { ...options, secure: true, sign_url: true, analytics: false,
      format: asset.format, version: asset.version });
    validate(typeof url === 'string' && url.startsWith(base) && url.endsWith('/' + file) &&
      /^s--[A-Za-z0-9_-]{8,32}--$/.test(url.slice(base.length, -file.length - 1)));
    return url;
  }

  async function lookup(expected) {
    const asset = await request(() => sdk.api.resource(expected.publicId, { ...options,
      type: expected.deliveryType ?? 'upload', media_metadata: true }), true);
    return asset === null ? null : verify(asset, expected);
  }

  async function upload(data, expected) {
    validate(expected.deliveryType === 'authenticated' && Buffer.isBuffer(data) && data.length === expected.bytes && data.length < media.AUDIO_LIMIT &&
      checksum(data) === expected.checksum);
    return put(() => sdk.uploader.upload(data, { ...options, public_id: expected.publicId,
      filename: 'audio.' + expected.format, overwrite: false, unique_filename: false }),
      result => verify(result, expected), () => lookup(expected));
  }

  async function remove(asset) {
    validate(!!asset.assetId);
    const result = await request(() => sdk.api.delete_resources_by_asset_ids([asset.assetId],
      { ...options, type: asset.deliveryType ?? 'upload', invalidate: true }));
    const status = result?.deleted?.[asset.assetId] ?? result?.deleted?.[asset.publicId];
    validate(status === 'deleted' || status === 'not_found');
  }

  function usage() {
    return request(() => sdk.api.usage({ ...options }));
  }

  return { prepare, identify, upload, lookup, remove, usage, signedOrigin };
}

module.exports = cloudinary;
module.exports.deliveryUrl = deliveryUrl;
