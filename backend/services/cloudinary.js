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
  return { data, meta: { provider: 'cloudinary', checksum: checksum(data),
    format: formats[info.mime], bytes: size, duration: info.duration } };
}

function cloudinary({ cloudName, apiKey, apiSecret }, sdk = require('cloudinary').v2) {
  if (!cloudName || !apiKey || !apiSecret) throw new Error('Missing Cloudinary configuration');
  const options = { cloud_name: cloudName, api_key: apiKey, api_secret: apiSecret,
    resource_type: 'video', type: 'upload', timeout: TIMEOUT };

  function identify(id, meta) {
    return { ...meta, publicId: 'saturn/audio/' + id + '-' + meta.checksum };
  }

  function verify(result, expected) {
    validate(result?.public_id === expected.publicId && result.resource_type === 'video' &&
      result.type === 'upload' && !result.video?.codec && !result.width && !result.height && typeof result.asset_id === 'string' && result.asset_id &&
      (!expected.assetId || result.asset_id === expected.assetId) && result.bytes === expected.bytes &&
      (result.format === expected.format || (expected.format === 'm4a' && result.format === 'mp4')) &&
      Number.isFinite(result.duration) && result.duration > 0 &&
      Math.abs(result.duration - expected.duration) <= 1 && URL.canParse(result.secure_url));
    const url = new URL(result.secure_url);
    validate(url.origin === 'https://res.cloudinary.com' && !url.username && !url.password && !url.search && !url.hash &&
      url.pathname.startsWith('/' + cloudName + '/video/upload/') &&
      url.pathname.endsWith('/' + expected.publicId + '.' + result.format));
    return { ...expected, assetId: result.asset_id, secureUrl: result.secure_url, format: result.format };
  }

  async function lookup(expected) {
    const asset = await request(() => sdk.api.resource(expected.publicId, { ...options }), true);
    return asset === null ? null : verify(asset, expected);
  }

  async function upload(data, expected) {
    validate(Buffer.isBuffer(data) && data.length === expected.bytes && data.length < media.AUDIO_LIMIT &&
      checksum(data) === expected.checksum);
    return put(() => sdk.uploader.upload(data, { ...options, public_id: expected.publicId,
      filename: 'audio.' + expected.format, overwrite: false, unique_filename: false }),
      result => verify(result, expected), () => lookup(expected));
  }

  async function remove(asset) {
    validate(!!asset.assetId);
    const result = await request(() => sdk.api.delete_resources_by_asset_ids([asset.assetId],
      { ...options, invalidate: true }));
    const status = result?.deleted?.[asset.assetId] ?? result?.deleted?.[asset.publicId];
    validate(status === 'deleted' || status === 'not_found');
  }

  return { prepare, identify, upload, lookup, remove };
}

module.exports = cloudinary;
