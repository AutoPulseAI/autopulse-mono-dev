import mongoose from 'mongoose';
import Vehicle from '../../models/Vehicle.js';
import User from '../../models/User.js';

const REPAIR_ID = 'repair_misfiled_feed_cars_2026_12_04';

const site = (url) => String(url || '').replace(/^https?:\/\/www\./, '').replace(/^www\./, '').replace(/\/$/, '');

function kindOf(value) {
  const c = String(value ?? '').trim().toLowerCase();
  return ['new', 'n', 'used', 'u', 'certified', 'cpo'].includes(c) || c.startsWith('pre-owned') || c.startsWith('preowned');
}

export async function repairMisfiledFeedCarsOnce() {
  const status = mongoose.connection.db.collection('crm_repairs');
  try {
    const claimed = await status.updateOne({ _id: REPAIR_ID }, { $setOnInsert: { started_at: new Date() } }, { upsert: true });
    if (!claimed.upsertedId) return null;
    const result = { moved: 0, duplicates_marked_gone: 0, not_a_dealer: 0 };
    const dealers = new Map();
    const cursor = Vehicle.find({ accountid: { $regex: /^[a-f0-9]{24}$/i }, $expr: { $ne: ['$dealerId', '$accountid'] } }).lean().cursor();
    for await (const v of cursor) {
      const target = String(v.accountid);
      if (!dealers.has(target)) {
        const d = await User.findById(target).select('type dealer_account_information.store_website website').lean();
        dealers.set(target, d && d.type === 'dealer' ? site(d.dealer_account_information?.store_website || d.website) : null);
      }
      const website = dealers.get(target);
      if (website === null) { result.not_a_dealer += 1; continue; }
      if (await Vehicle.exists({ dealerId: target, vin: v.vin })) {
        if (!v.removedAt) await Vehicle.updateOne({ _id: v._id }, { $set: { removedAt: new Date() } });
        result.duplicates_marked_gone += 1;
        continue;
      }
      await Vehicle.updateOne({ _id: v._id }, { $set: {
        dealerId: target,
        ...(website ? { source: website, dealerwebsiteurl: website } : {}),
        ...(!v.condition && kindOf(v.type) ? { condition: String(v.type).trim() } : {}),
      } });
      result.moved += 1;
    }
    await status.updateOne({ _id: REPAIR_ID }, { $set: { done_at: new Date(), result } });
    console.log('[repair] misfiled feed cars', result);
    return result;
  } catch (error) {
    console.error('[repair] misfiled feed cars failed', error?.message);
    return null;
  }
}
