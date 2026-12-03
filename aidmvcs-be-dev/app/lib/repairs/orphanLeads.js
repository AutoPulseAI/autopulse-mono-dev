import mongoose from 'mongoose';
import Lead from '../../models/Lead.js';
import { linkCustomerToLead } from '../customerResolver.js';

const REPAIR_ID = 'repair_orphan_leads_2026_12_03';

export async function repairOrphanLeadsOnce() {
  const status = mongoose.connection.db.collection('crm_repairs');
  try {
    const claimed = await status.updateOne({ _id: REPAIR_ID }, { $setOnInsert: { started_at: new Date() } }, { upsert: true });
    if (!claimed.upsertedId) return null;
    const result = { checked: 0, linked: 0, failed: 0 };
    const cursor = Lead.find({ customer_id: null, merged_into: { $in: [null] }, $or: [{ phone: { $nin: [null, ''] } }, { email: { $nin: [null, ''] } }] })
      .select('_id').lean().cursor();
    for await (const row of cursor) {
      result.checked += 1;
      const lead = await Lead.findById(row._id);
      if (!lead || lead.customer_id) continue;
      const done = await linkCustomerToLead(lead, { choice: 'new', quiet: true }).catch(() => null);
      if (done?.customerId) result.linked += 1; else result.failed += 1;
    }
    await status.updateOne({ _id: REPAIR_ID }, { $set: { done_at: new Date(), result } });
    console.log('[repair] orphan leads linked', result);
    return result;
  } catch (error) {
    console.error('[repair] orphan leads failed', error?.message);
    return null;
  }
}
