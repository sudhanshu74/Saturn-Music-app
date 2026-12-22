const mongoose = require('mongoose');
const ArtistMedia = require('../models/ArtistMedia');
const Song = require('../models/Song');
const Playlist = require('../models/Playlist');
const media = require('./media');
const { publicFields } = require('./catalog');

class ExpiredReservation extends Error {}

const MAX_SONGS = 3;
const LEASE_MS = 5 * 60_000;
const transaction = work => mongoose.connection.transaction(work, {
  readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' },
});

// A cleanup entry survives a crash or GridFS error without occupying a slot.
async function cleanup(owner, operation) {
  const match = { _id: operation._id, state: 'cleanup' };
  try {
    const removed = await media.removeUpload(operation);
    await ArtistMedia.updateOne({ _id: owner, operations: { $elemMatch: match } },
      removed ? { $pull: { operations: match } } : { $set: { 'operations.$.state': 'retained' } });
  } catch {
    console.warn('Media cleanup pending for upload', String(operation._id));
  }
}

// Mutually exclusive with publication, including when commit acknowledgement
// was lost. Never delete bytes based solely on a failed read or thrown error.
async function cancel(owner, operation) {
  const match = { _id: operation._id, state: 'reserved' };
  const result = await ArtistMedia.updateOne({ _id: owner, operations: { $elemMatch: match } },
    { $set: { 'operations.$.state': 'cleanup' } }, { writeConcern: { w: 'majority' } });
  if (result.matchedCount) await cleanup(owner, operation);
  return result.matchedCount > 0;
}

async function reserve(owner, withCover) {
  // Initialize outside the transaction to avoid competing first-time upserts.
  const journal = await ArtistMedia.findOneAndUpdate({ _id: owner }, { $setOnInsert: { operations: [] } },
    { upsert: true, returnDocument: 'after' }).lean();
  for (const op of journal.operations) {
    if (op.state === 'reserved' && op.expiresAt <= new Date()) await cancel(owner, op);
    if (op.state === 'cleanup') await cleanup(owner, op);
  }
  const op = {
    _id: new mongoose.Types.ObjectId(), state: 'reserved', expiresAt: new Date(Date.now() + LEASE_MS),
    audioFile: new mongoose.Types.ObjectId(),
    coverFile: withCover ? new mongoose.Types.ObjectId() : undefined,
  };
  const full = new Error('Artist quota reached');
  try {
    await transaction(async session => {
      // Every admission writes the same artist document before counting. A
      // concurrent admission or publish forces a retry with a fresh snapshot.
      const current = await ArtistMedia.findByIdAndUpdate(owner, { $push: { operations: op } },
        { session, returnDocument: 'after' }).lean();
      const pending = current.operations.filter(item => item.state === 'reserved').length;
      const retained = await Song.countDocuments({ owner }).session(session);
      if (retained + pending > MAX_SONGS) throw full;
    });
  } catch (error) {
    if (error === full) return null;
    await cancel(owner, op);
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
    const { _id, audioFile, coverFile } = op;
    const base = '/api/releases/' + _id;
    await Song.create([{
      ...track, _id, owner, audioFile, coverFile, managedGridFS: true,
      audioUrl: base + '/audio', coverUrl: coverFile ? base + '/cover' : '/art/orbit.webp',
    }], { session });
    return Song.findById(_id).select(publicFields).session(session).lean();
  });
}

async function upload(owner, track, audio, image) {
  const op = await reserve(owner, !!image);
  if (!op) return null;
  let publishing = false;
  try {
    await media.storeMedia(op.audioFile, audio.path, audio.mime, op._id);
    if (image) await media.storeMedia(op.coverFile, image, 'image/webp', op._id);
    publishing = true;
    return await publish(owner, op, track);
  } catch (error) {
    if (!await cancel(owner, op)) {
      const committed = await Song.findOne({ _id: op._id, owner }).select(publicFields).lean();
      if (committed) return committed;
      // A stalled stream can finish after another request reclaimed its lease.
      // Only retry cleanup if publication never started or was explicitly fenced.
      if (!publishing || error instanceof ExpiredReservation) {
        await ArtistMedia.updateOne({ _id: owner, 'operations._id': { $ne: op._id } },
          { $push: { operations: { ...op, state: 'cleanup' } } });
        await cleanup(owner, op);
      }
    }
    throw error;
  }
}

async function unpublish(owner, id) {
  const operation = await transaction(async session => {
    const song = await Song.findOneAndDelete({ _id: id, owner }, { session })
      .select('+audioFile +coverFile +managedGridFS +audioStorage +coverStorage').lean();
    if (!song) return null;
    const { _id, audioFile, coverFile } = song;
    const managed = song.managedGridFS && !song.audioStorage && !song.coverStorage;
    const op = { _id, audioFile, coverFile, state: managed ? 'cleanup' : 'retained' };
    if (audioFile || coverFile) {
      await ArtistMedia.updateOne({ _id: owner }, { $push: { operations: op } }, { session, upsert: true });
    }
    await Playlist.updateMany({ 'songs._id': id }, { $pull: { songs: { _id: id } } }, { session });
    return op;
  });
  if (operation?.state === 'cleanup') await cleanup(owner, operation);
  return !!operation;
}

module.exports = { upload, unpublish, reserve, publish };
