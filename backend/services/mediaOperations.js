const mongoose = require('mongoose');
const fs = require('node:fs/promises');
const ArtistMedia = require('../models/ArtistMedia');
const Song = require('../models/Song');
const Playlist = require('../models/Playlist');
const media = require('./media');
const capacity = require('./mediaCapacity');
const { checksum } = require('./providerRequest');
const { publicFields } = require('./catalog');

class ExpiredReservation extends Error {}

const MAX_SONGS = 3;
const LEASE_MS = 5 * 60_000;
const transaction = work => mongoose.connection.transaction(work, {
  readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' },
});

// A journal entry is a durable intent, never a client-supplied provider URL.
async function record(owner, op, field, asset, state = 'reserved') {
  const match = { _id: op._id, state };
  if (state === 'reserved') match.expiresAt = { $gt: new Date() };
  const result = await ArtistMedia.updateOne({ _id: owner, operations: { $elemMatch: match } },
    { $set: { ['operations.$.' + field]: asset } }, { writeConcern: { w: 'majority' } });
  if (!result.matchedCount) throw new ExpiredReservation('Upload reservation expired');
  op[field] = asset;
}

async function removeCloud(owner, op, field, adapter) {
  const expected = op[field];
  if (!adapter || !expected.checksum) return false;
  const audio = field === 'audioStorage';
  const key = audio ? 'publicId' : 'path';
  const immutable = audio ? 'assetId' : 'fileId';
  if (adapter.identify(op._id, expected)[key] !== expected[key]) return false;
  const found = await adapter.lookup(expected);
  // A missing upload without an acknowledgement can still arrive later.
  if (!found) return !!expected[immutable] && expected.deletionAttempted === true;
  const referenced = await Song.exists({ $or: [
    { [field + '.' + key]: found[key] }, { [field + '.' + immutable]: found[immutable] },
  ] });
  if (referenced) return false;
  // Persist the immutable ID before deletion, even after an upload timeout.
  if (!expected.deletionAttempted) {
    await record(owner, op, field, { ...found, deletionAttempted: true }, 'cleanup');
  }
  await adapter.remove(found);
  return true;
}

async function cleanup(owner, operation, providers) {
  const match = { _id: operation._id, state: 'cleanup' };
  try {
    if (await Song.exists({ _id: operation._id })) return;
    let complete = true;
    for (const kind of ['audio', 'cover']) {
      const field = kind + 'Storage';
      if (!operation[field]) continue;
      try {
        if (!await removeCloud(owner, operation, field, providers[kind])) complete = false;
      } catch { complete = false; }
    }
    const retained = operation.preserveGridFS ||
      ((operation.audioFile || operation.coverFile) && !await media.removeUpload(operation));
    if (!complete) {
      await ArtistMedia.updateOne({ _id: owner, operations: { $elemMatch: match } },
        { $currentDate: { 'operations.$.lastAttempt': true } });
      return;
    }
    await ArtistMedia.updateOne({ _id: owner, operations: { $elemMatch: match } },
      retained ? { $set: { 'operations.$.state': 'retained' } } : { $pull: { operations: match } });
  } catch {
    console.warn('Media cleanup pending for upload', String(operation._id));
  }
}

// Mutually exclusive with publication, including when commit acknowledgement
// was lost. Never delete bytes based solely on a failed read or thrown error.
async function cancel(owner, operation, providers) {
  const match = { _id: operation._id, state: 'reserved' };
  const result = await ArtistMedia.updateOne({ _id: owner, operations: { $elemMatch: match } },
    { $set: { 'operations.$.state': 'cleanup' } }, { writeConcern: { w: 'majority' } });
  if (result.matchedCount) await cleanup(owner, operation, providers);
  return result.matchedCount > 0;
}

async function reserve(owner, withCover, providers = {}, fingerprint, sizes = {}) {
  const budget = await capacity.prepare(providers);
  // Initialize outside the transaction to avoid competing first-time upserts.
  const journal = await ArtistMedia.findOneAndUpdate({ _id: owner }, { $setOnInsert: { operations: [] } },
    { upsert: true, returnDocument: 'after' }).lean();
  // Retry at most one pending cleanup per admission. Never evict unresolved work.
  const retry = journal.operations.filter(item => item.state === 'cleanup')
    .sort((a, b) => (a.lastAttempt || 0) - (b.lastAttempt || 0))[0];
  if (retry) await cleanup(owner, retry, providers);
  for (const op of journal.operations) {
    if (op.state === 'reserved' && op.expiresAt <= new Date()) await cancel(owner, op, providers);
  }
  const audioBytes = sizes.audio ?? media.AUDIO_LIMIT - 1;
  const coverBytes = withCover ? sizes.cover ?? media.COVER_MAX : 0;
  const op = {
    _id: new mongoose.Types.ObjectId(), state: 'reserved', expiresAt: new Date(Date.now() + LEASE_MS),
    fingerprint,
    reservedAudio: providers.audio ? audioBytes : 0,
    reservedCover: providers.cover ? coverBytes : 0,
    reservedGrid: (providers.audio ? 0 : audioBytes) + (providers.cover ? 0 : coverBytes),
    audioFile: providers.audio ? undefined : new mongoose.Types.ObjectId(),
    coverFile: withCover && !providers.cover ? new mongoose.Types.ObjectId() : undefined,
  };
  const full = new Error('Artist quota reached');
  const replay = new Error('Duplicate upload');
  try {
    await transaction(async session => {
      // Every admission writes the same artist document before counting. A
      // concurrent admission or publish forces a retry with a fresh snapshot.
      const current = await ArtistMedia.findByIdAndUpdate(owner, { $push: { operations: op } },
        { session, returnDocument: 'after' }).lean();
      if (fingerprint) {
        replay.song = await Song.findOne({ owner, uploadFingerprint: fingerprint })
          .select(publicFields).session(session).lean();
        if (replay.song || current.operations.some(item => item.state === 'reserved' &&
            !item._id.equals(op._id) && item.fingerprint === fingerprint)) throw replay;
      }
      const pending = current.operations.filter(item => item.state === 'reserved').length;
      const retained = await Song.countDocuments({ owner }).session(session);
      if (retained + pending > MAX_SONGS) throw full;
      await capacity.admit(session, budget);
    });
  } catch (error) {
    if (error === full) return null;
    if (error === replay) return { replay: replay.song };
    await cancel(owner, op, providers);
    throw error;
  }
  return op;
}

async function publish(owner, op, track) {
  // All slow storage I/O has finished. Consuming the lease and creating the
  // public record must either both commit or both roll back.
  return transaction(async session => {
    const reservation = { _id: op._id, state: 'reserved', expiresAt: { $gt: new Date() } };
    const result = await ArtistMedia.updateOne({ _id: owner, operations: { $elemMatch: reservation } },
      { $pull: { operations: { _id: op._id } } }, { session });
    if (!result.matchedCount) throw new ExpiredReservation('Upload reservation expired');
    const { _id, audioFile, coverFile, audioStorage, coverStorage } = op;
    const base = '/api/releases/' + _id;
    await Song.create([{
      ...track, _id, owner, audioFile, coverFile, audioStorage, coverStorage,
      managedGridFS: !!(audioFile || coverFile), uploadFingerprint: op.fingerprint,
      audioUrl: base + '/audio', coverUrl: coverFile || coverStorage ? base + '/cover' : '/art/orbit.webp',
    }], { session });
    return Song.findById(_id).select(publicFields).session(session).lean();
  });
}

async function storeCloud(owner, op, field, adapter, prepared) {
  const intent = adapter.identify(op._id, prepared.meta);
  await record(owner, op, field, intent);
  const asset = await adapter.upload(prepared.data, intent);
  op[field] = asset; // Also fence a late writer if its lease expires during I/O.
  await record(owner, op, field, asset);
}

// Runtime selects both guarded cloud adapters or neither. Tests may inject isolated adapters.
async function upload(owner, track, audio, image, providers = {}) {
  const cloudAudio = providers.audio && await providers.audio.prepare(audio);
  const cloudCover = image && providers.cover && await providers.cover.prepare(image);
  let fingerprint;
  if (cloudAudio || cloudCover) {
    const audioHash = cloudAudio?.meta.checksum ?? checksum(await fs.readFile(audio.path));
    const coverHash = cloudCover?.meta.checksum ?? (image && checksum(image));
    fingerprint = checksum(JSON.stringify([track.title, track.album, track.genre, audioHash, coverHash]));
  }
  const sizes = { audio: cloudAudio?.meta.bytes ?? (await fs.stat(audio.path)).size, cover: image?.length ?? 0 };
  const op = await reserve(owner, !!image, providers, fingerprint, sizes);
  if (!op) return null;
  if (Object.hasOwn(op, 'replay')) {
    if (op.replay) return op.replay;
    throw new Error('An identical upload is already in progress');
  }
  let publishing = false;
  try {
    if (cloudAudio) await storeCloud(owner, op, 'audioStorage', providers.audio, cloudAudio);
    else await media.storeMedia(op.audioFile, audio.path, audio.mime, op._id);
    if (cloudCover) await storeCloud(owner, op, 'coverStorage', providers.cover, cloudCover);
    else if (image) await media.storeMedia(op.coverFile, image, 'image/webp', op._id);
    publishing = true;
    return await publish(owner, op, track);
  } catch (error) {
    if (!await cancel(owner, op, providers)) {
      const committed = await Song.findOne({ _id: op._id, owner }).select(publicFields).lean();
      if (committed) return committed;
      // A stalled stream can finish after another request reclaimed its lease.
      // Only retry cleanup if publication never started or was explicitly fenced.
      if (!publishing || error instanceof ExpiredReservation) {
        await ArtistMedia.updateOne({ _id: owner, 'operations._id': { $ne: op._id } },
          { $push: { operations: { ...op, state: 'cleanup' } } });
        await cleanup(owner, op, providers);
      }
    }
    throw error;
  }
}

async function unpublish(owner, id, providers = {}) {
  const operation = await transaction(async session => {
    const song = await Song.findOneAndDelete({ _id: id, owner }, { session })
      .select('+audioFile +coverFile +managedGridFS +audioStorage +coverStorage').lean();
    if (!song) return null;
    const { _id, audioFile, coverFile, audioStorage, coverStorage } = song;
    const preserveGridFS = !!((audioFile || coverFile) &&
      (!song.managedGridFS || (audioFile && audioStorage) || (coverFile && coverStorage)));
    const cloud = audioStorage || coverStorage;
    const op = { _id, audioFile, coverFile, audioStorage, coverStorage, preserveGridFS,
      state: preserveGridFS && !cloud ? 'retained' : 'cleanup' };
    if (audioFile || coverFile || cloud) {
      await ArtistMedia.updateOne({ _id: owner }, { $push: { operations: op } }, { session, upsert: true });
    }
    await Playlist.updateMany({ 'songs._id': id }, { $pull: { songs: { _id: id } } }, { session });
    return op;
  });
  if (operation?.state === 'cleanup') await cleanup(owner, operation, providers);
  return !!operation;
}

module.exports = { upload, unpublish, reserve, publish };
