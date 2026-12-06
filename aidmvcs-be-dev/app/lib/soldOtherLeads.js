import Lead from '../models/Lead.js';
import { logActivity } from './activityLog.js';
import { notifyAiOfStaffStatus } from './ai/aiStaff.js';

const CLOSED = ['Closed - Lost', 'Closed - No Longer Owns', 'Sold Pending', 'Sold Delivered', 'Sold', 'DND', 'Opted Out', 'Duplicate'];
export const REASON = 'Sold - other lead';

export async function closeOtherSalesLeads({ lead, actorName = null, actorId = null, before = null }) {
  if (!lead?.customer_id || ['service', 'parts'].includes(lead.department)) return 0;
  const others = await Lead.find({ _id: { $ne: lead._id }, dealer_id: String(lead.dealer_id), customer_id: lead.customer_id,
    merged_into: { $in: [null] }, is_deleted: { $ne: true }, department: { $nin: ['service', 'parts'] }, fe_lead_status: { $nin: CLOSED },
    ...(before ? { createdAt: { $lte: before } } : {}) })
    .select('_id dealer_id customer_id fe_lead_status').lean();
  const at = new Date();
  for (const other of others) {
    await Lead.updateOne({ _id: other._id }, { $set: { status: 'Closed - Lost', lead_status: 'Closed - Lost', fe_lead_status: 'Closed - Lost',
      closed_reason: REASON, statusChangedAt: at, status_source: 'staff' } });
    await logActivity({ dealer_id: String(other.dealer_id), lead_id: other._id, customer_id: other.customer_id || null,
      actor_type: actorId ? 'staff' : 'system', actor_id: actorId || undefined, actor_name: actorName, action: 'status_changed',
      from: other.fe_lead_status || null, to: 'Closed - Lost', detail: REASON }).catch(() => null);
    await notifyAiOfStaffStatus({ leadId: String(other._id), dealerId: String(other.dealer_id), status: 'Closed - Lost' }).catch(() => null);
  }
  return others.length;
}
