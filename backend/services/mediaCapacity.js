const mongoose = require('mongoose');
const Song = require('../models/Song');
const ArtistMedia = require('../models/ArtistMedia');

const DAY = 86_400_000;
const GB = 1_000_000_000;
const MAX_BYTES = 256 * 1024 * 1024;
const CACHE_MS = 300_000;
const ledger = () => mongoose.connection.db.collection('media_capacity');
const lock = { _id: 'admission' };

class CapacityError extends Error {
  constructor(message = 'Upload capacity cannot be verified. Please try again later.') { super(message); }
}

function check(condition) {
  if (!condition) throw new CapacityError();
}
const amount = value => Number.isFinite(value) && value >= 0;
const bytes = value => Number.isSafeInteger(value) && value >= 0;

function ceiling(value) {
  if (value === undefined) return MAX_BYTES;
  check(/^[1-9]\d*$/.test(value) && Number(value) <= MAX_BYTES);
  return Number(value);
}

// GET /usage without a historical date. Current storage and rolling 30-day
// transfer/transformations consume one shared pool. Never add independent limits.
function cloudReport(report, now) {
  check(report?.plan === 'Free');
  const { usage, limit, used_percent: percent } = report.credits || {};
  check(amount(usage) && amount(limit) && limit > 0 && limit <= 25 && amount(percent) &&
    Math.abs(100 * usage / limit - percent) <= 0.1);
  const today = Math.floor(now / DAY) * DAY;
  const updated = Date.parse(report.last_updated);
  check(report.date_requested === new Date(today).toISOString().replace('.000Z', 'Z') &&
    (updated === today || updated === today - DAY) &&
    report.last_updated === new Date(updated).toISOString().slice(0, 10));
  const components = [report.storage, report.bandwidth, report.transformations];
  check(components.every(part => bytes(part?.usage) && amount(part.credits_usage)));
  const total = components.reduce((sum, part) => sum + part.credits_usage, 0);
  check(total <= usage + 0.021);
  // Recompute a conservative lower bound from the raw counters to cover rounding.
  const raw = (report.storage.usage + report.bandwidth.usage) / GB + report.transformations.usage / 1000;
  return { updated, credits: Math.max(usage, total, raw, percent * limit / 100), limit,
    expires: Math.min(now + CACHE_MS, today + DAY) };
}

function imageReport(json, endpoint, now) {
  let data;
  try { data = JSON.parse(json); } catch { throw new CapacityError(); }
  check(data?.plan === 'Forever Free' && data.endpoint === endpoint && !!endpoint);
  const time = Date.parse(data.verifiedAt);
  check(Number.isFinite(time) && new Date(time).toISOString() === data.verifiedAt &&
    time <= now && now < time + 7 * DAY);
  const { storageBytes, storageLimitBytes, bandwidthBytes, bandwidthLimitBytes } = data;
  check([storageBytes, storageLimitBytes, bandwidthBytes, bandwidthLimitBytes].every(bytes) &&
    storageLimitBytes > 0 && storageLimitBytes <= 3 * GB && bandwidthLimitBytes > 0 && bandwidthLimitBytes <= 20 * GB);
  return { time, storageBytes, storageLimitBytes, bandwidthBytes, bandwidthLimitBytes, expires: time + 7 * DAY };
}

function policy({ audio, cover, grid }, limit, report) {
  check([audio, cover, grid].every(bytes) && bytes(limit) && limit > 0 && limit <= MAX_BYTES);
  const ratios = [(audio + cover + grid) / limit];
  if (report) {
    const { cloud, image } = report;
    ratios.push((cloud.credits + audio / GB) / cloud.limit,
      (image.storageBytes + cover) / image.storageLimitBytes, image.bandwidthBytes / image.bandwidthLimitBytes);
  }
  const peak = Math.max(...ratios);
  check(amount(peak));
  // Never let a floating-point sum just below its mathematical boundary pass.
  const projected = peak + Number.EPSILON;
  return { warning: projected >= 0.6, uploads: projected < 0.7, discretionary: projected < 0.8 };
}

// Persist the highest reading for each reporting timestamp even if admission
// is subsequently refused. Older processes must not roll back a newer report.
async function remember(report) {
  const { cloud, image, account } = report;
  const result = await ledger().updateOne({ ...lock, $or: [
    { report: { $exists: false } },
    { 'report.account': account, 'report.cloud.updated': { $lte: cloud.updated },
      'report.image.time': { $lte: image.time }, $and: [
        { $or: [{ 'report.cloud.updated': { $lt: cloud.updated } },
          { 'report.cloud.credits': { $lte: cloud.credits }, 'report.cloud.limit': { $gte: cloud.limit } }] },
        { $or: [{ 'report.image.time': { $lt: image.time } },
          { 'report.image.storageBytes': { $lte: image.storageBytes },
            'report.image.bandwidthBytes': { $lte: image.bandwidthBytes },
            'report.image.storageLimitBytes': { $gte: image.storageLimitBytes },
            'report.image.bandwidthLimitBytes': { $gte: image.bandwidthLimitBytes } }] },
      ] },
  ] }, { $set: { report } }, { writeConcern: { w: 'majority' } });
  check(result.matchedCount === 1);
}

function verifier({ usage, cloudName, endpoint, checkpoint, now = Date.now }) {
  let cached, pending, retryAt = 0;
  const account = cloudName + '|' + endpoint;
  return async () => {
    if (pending) return pending;
    if (cached && now() < cached.expires) return account;
    check(now() >= retryAt);
    pending = (async () => {
      const image = imageReport(checkpoint, endpoint, now());
      const cloud = cloudReport(await usage(), now());
      const report = { account, cloud, image, expires: Math.min(image.expires, cloud.expires) };
      check(now() < report.expires);
      await remember(report);
      cached = report;
      return account;
    })().catch(() => {
      retryAt = now() + 60_000;
      throw new CapacityError();
    }).finally(() => { pending = undefined; });
    return pending;
  };
}

async function prepare(providers) {
  await ledger().updateOne(lock, { $setOnInsert: { revision: 0 } }, { upsert: true });
  const cloud = !!(providers.audio || providers.cover);
  if (cloud) check(typeof providers.verify === 'function');
  const account = cloud ? await providers.verify() : null;
  if (cloud) check(typeof account === 'string' && account.length > 0);
  return { account, limit: ceiling(process.env.SATURN_MEDIA_MAX_BYTES) };
}

async function totals(session) {
  const sums = { _id: null, audio: { $sum: '$audioStorage.bytes' }, cover: { $sum: '$coverStorage.bytes' } };
  const [stored] = await Song.aggregate([{ $group: sums }]).session(session);
  const [held] = await ArtistMedia.aggregate([
    { $unwind: '$operations' }, { $replaceRoot: { newRoot: '$operations' } },
    { $match: { state: { $in: ['reserved', 'cleanup'] } } },
    { $group: { _id: null,
      audio: { $sum: { $ifNull: ['$reservedAudio', '$audioStorage.bytes'] } },
      cover: { $sum: { $ifNull: ['$reservedCover', '$coverStorage.bytes'] } },
      grid: { $sum: '$reservedGrid' }, count: { $sum: 1 } } },
  ]).session(session);
  const grid = await mongoose.connection.db.collection('media.files')
    .aggregate([{ $group: { _id: null, size: { $sum: '$length' } } }], { session }).next();
  return { audio: (stored?.audio ?? 0) + (held?.audio ?? 0), cover: (stored?.cover ?? 0) + (held?.cover ?? 0),
    grid: (grid?.size ?? 0) + (held?.grid ?? 0), count: held?.count ?? 0 };
}

// The caller has pushed this reservation inside the same transaction. All
// artists contend on one revision, so parallel counts cannot both admit the
// last bytes. Publication and unpublish transfer charges atomically.
async function admit(session, { account, limit }) {
  const current = await ledger().findOneAndUpdate(lock, { $inc: { revision: 1 } },
    { session, returnDocument: 'after' });
  check(current);
  const report = account ? current.report : null;
  if (account) check(report?.account === account && report.expires > Date.now());
  const usage = await totals(session);
  const decision = policy(usage, limit, report);
  if (decision.warning) console.warn('Media capacity warning: projected usage at or above 60%.');
  if (!decision.uploads || usage.count > 256) {
    throw new CapacityError('Media capacity limit reached. Please try again later.');
  }
}

module.exports = { CapacityError, verifier, prepare, admit, policy, ceiling, cloudReport, imageReport, MAX_BYTES };
