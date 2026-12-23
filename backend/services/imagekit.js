const sharp = require('sharp');
const { COVER_MAX } = require('./media');
const { TIMEOUT, checksum, request, validate, put } = require('./providerRequest');
const folder = '/saturn/covers';

async function prepare(data) {
  if (!Buffer.isBuffer(data) || !data.length || data.length > COVER_MAX) throw new Error('Invalid cover size');
  const image = sharp(data, { limitInputPixels: 800 * 800, failOn: 'warning' });
  const { format, width, height, pages } = await image.metadata();
  validate(format === 'webp' && width <= 800 && height <= 800 && !(pages > 1));
  await image.stats(); // Decode without re-encoding the already compressed cover.
  return { data, meta: { provider: 'imagekit', checksum: checksum(data), bytes: data.length,
    width, height, format } };
}

function imagekit({ privateKey, urlEndpoint }, client) {
  const url = URL.canParse(urlEndpoint) && new URL(urlEndpoint);
  if (!privateKey || !url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Missing ImageKit configuration');
  }
  const endpoint = urlEndpoint.replace(/\/+$/, '');
  client ??= new (require('@imagekit/nodejs'))({ privateKey, timeout: TIMEOUT, maxRetries: 0, logLevel: 'off' });

  function identify(id, meta) {
    return { ...meta, path: folder + '/' + id + '-' + meta.checksum + '.webp' };
  }

  function verify(result, expected, lookup = false) {
    const canonical = endpoint + expected.path;
    const modified = Date.parse(result?.updatedAt);
    // File details may append this exact provider timestamp. Never persist
    // the returned URL or accept arbitrary queries or transformations.
    const timestamped = lookup && Number.isFinite(modified) &&
      result.url === canonical + '?updatedAt=' + modified;
    validate(typeof result?.fileId === 'string' && result.fileId &&
      (!expected.fileId || expected.fileId === result.fileId) && result.filePath === expected.path &&
      (result.url === canonical || timestamped) && result.fileType === 'image' &&
      (!result.mime || result.mime === 'image/webp') && result.size === expected.bytes &&
      result.width === expected.width && result.height === expected.height);
    return { ...expected, fileId: result.fileId };
  }

  async function lookup(expected) {
    if (expected.fileId) {
      const file = await request(() => client.files.get(expected.fileId), true);
      return file === null ? null : verify(file, expected, true);
    }
    const name = expected.path.slice(folder.length + 1);
    validate(/^[a-f0-9]{24}-[a-f0-9]{64}\.webp$/.test(name));
    const files = await request(() => client.assets.list({
      path: folder + '/', searchQuery: 'name: "' + name + '"', limit: 2,
    }));
    validate(Array.isArray(files) && files.length <= 1);
    return files.length ? verify(files[0], expected, true) : null;
  }

  async function upload(data, expected) {
    validate(Buffer.isBuffer(data) && data.length === expected.bytes && data.length <= COVER_MAX &&
      checksum(data) === expected.checksum);
    const fileName = expected.path.slice(folder.length + 1);
    return put(() => client.files.upload({
      file: new File([data], fileName, { type: 'image/webp' }), fileName, folder,
      useUniqueFileName: false, overwriteFile: false,
    }), result => verify(result, expected), () => lookup(expected));
  }

  async function remove(asset) {
    validate(!!asset.fileId);
    await request(() => client.files.delete(asset.fileId), true);
  }

  return { prepare, identify, upload, lookup, remove };
}

module.exports = imagekit;
