const mongoose = require('mongoose');

const DAY = 86_400_000;

// One shared, majority-acknowledged document with bounded UTC buckets.
// Reserve the entire permitted response. Never refund an uncertain transfer.
async function charge(now, transfer, limits) {
  const { bytes, id, until, origin } = transfer;
  const day = Math.floor(now / DAY);
  // Include the partially overlapping first UTC day for the HTTP gateway.
  const oldest = day - (limits.gateway ? 31 : 30);
  const ledger = mongoose.connection.db.collection('media_delivery');
  const result = await ledger.findOneAndUpdate({ _id: 'protected' }, [
    { $set: {
      holds: { $filter: { input: { $ifNull: ['$holds', []] }, as: 'h', cond: { $gt: ['$$h.until', now] } } },
      days: { $filter: {
      input: { $ifNull: ['$days', []] }, as: 'd', cond: { $gte: ['$$d.day', oldest] },
    } } } },
    { $set: { admitted: { $and: [
      { $lt: [{ $size: '$holds' }, limits.pending] },
      // Retain a second concurrency fence if Redis evicts an active account.
      ...(limits.gateway ? [{ $lt: [{ $size: { $filter: { input: '$holds', as: 'h',
        cond: { $eq: ['$$h.account', transfer.account] } } } }, limits.streams] }] : []),
      { $lte: [{ $sum: { $map: { input: '$days', as: 'd', in: { $ifNull: ['$$d.origin', '$$d.bytes'] } } } },
        limits.origin - origin] },
      { $lt: [{ $sum: '$days.requests' }, limits.requests] },
      { $lte: [{ $sum: '$days.bytes' }, limits.bytes - bytes] },
      { $lte: [{ $max: '$days.day' }, day] },
    ] } } },
    { $set: {
      holds: { $cond: ['$admitted', { $concatArrays: ['$holds', [{ id, until, day, bytes, origin, ...(limits.gateway && { account: transfer.account }) }]] }, '$holds'] },
      days: { $cond: ['$admitted', {
      $cond: [
        { $in: [day, '$days.day'] },
        { $map: { input: '$days', as: 'd', in: {
          $cond: [{ $eq: ['$$d.day', day] }, {
            day, origin: { $add: [{ $ifNull: ['$$d.origin', '$$d.bytes'] }, origin] },
            requests: { $add: ['$$d.requests', 1] }, bytes: { $add: ['$$d.bytes', bytes] },
          }, '$$d'],
        } } },
        { $concatArrays: ['$days', [{ day, requests: 1, bytes, origin }]] },
      ],
    }, '$days'] } } },
  ], { upsert: true, returnDocument: 'after', projection: { admitted: 1 }, writeConcern: { w: 'majority' } });
  return result?.admitted === true;
}

// A live hold is the single-use right to settle. Its removal and the
// adjustment share a document, including across retries and process races.
async function settle(now, transfer, downstream, upstream) {
  const { id, until, day, bytes, origin } = transfer;
  if (now >= until || !Number.isSafeInteger(downstream) || downstream < 0 || downstream > bytes ||
      !Number.isSafeInteger(upstream) || upstream < 0 || upstream > origin) return false;
  const result = await mongoose.connection.db.collection('media_delivery').updateOne({
    _id: 'protected', holds: { $elemMatch: { id, day, until, bytes, origin } },
    days: { $elemMatch: { day, bytes: { $gte: bytes }, origin: { $gte: origin } } },
  }, {
    $pull: { holds: { id } },
    $inc: { 'days.$[bucket].bytes': downstream - bytes, 'days.$[bucket].origin': upstream - origin },
  }, { arrayFilters: [{ 'bucket.day': day }], writeConcern: { w: 'majority' } });
  return result.modifiedCount === 1;
}

module.exports = { charge, settle, DAY };
