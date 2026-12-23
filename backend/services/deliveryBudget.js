const mongoose = require('mongoose');

const DAY = 86_400_000;

// One shared, majority-acknowledged document. Count today plus the preceding
// 30 UTC days so that a partial first day cannot undercount rolling usage.
// Reserve the entire permitted response. Never refund an uncertain transfer.
async function charge(now, bytes, limits) {
  const day = Math.floor(now / DAY);
  const ledger = mongoose.connection.db.collection('media_delivery');
  const result = await ledger.findOneAndUpdate({ _id: 'protected' }, [
    { $set: { days: { $filter: {
      input: { $ifNull: ['$days', []] }, as: 'd', cond: { $gte: ['$$d.day', day - 30] },
    } } } },
    { $set: { admitted: { $and: [
      { $lt: [{ $sum: '$days.requests' }, limits.requests] },
      { $lte: [{ $sum: '$days.bytes' }, limits.bytes - bytes] },
      { $lte: [{ $max: '$days.day' }, day] },
    ] } } },
    { $set: { days: { $cond: ['$admitted', {
      $cond: [
        { $in: [day, '$days.day'] },
        { $map: { input: '$days', as: 'd', in: {
          $cond: [{ $eq: ['$$d.day', day] }, {
            day, requests: { $add: ['$$d.requests', 1] }, bytes: { $add: ['$$d.bytes', bytes] },
          }, '$$d'],
        } } },
        { $concatArrays: ['$days', [{ day, requests: 1, bytes }]] },
      ],
    }, '$days'] } } },
  ], { upsert: true, returnDocument: 'after', projection: { admitted: 1 }, writeConcern: { w: 'majority' } });
  return result?.admitted === true;
}

module.exports = charge;
