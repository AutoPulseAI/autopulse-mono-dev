import mongoose from 'mongoose';
import Customer from '../models/Customer.js';
import { logActivity } from './activityLog.js';
import { primaryAddress } from './customerAddresses.js';
import { customerFamily } from './customerFamily.js';
import Lead from '../models/Lead.js';
import Deal from '../models/Deal.js';
import RepairOrder from '../models/RepairOrder.js';
import TradeIn from '../models/TradeIn.js';
import User from '../models/User.js';

export class CustomerMergeError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export async function mergeCustomerInto({ dealerId, keep, merge, user, picks = {}, reason = null }) {
  const keepId = String(keep._id);
  const mergeId = String(merge._id);
  const res = await Customer.updateOne({ _id: mergeId, dealer_id: dealerId, merged_into: { $in: [null] } },
    { $set: { merged_into: keep._id } });
  if (!res.modifiedCount) throw new CustomerMergeError('That customer was merged by someone else meanwhile', 409);
  const set = {};
  const taken = [];
  if (picks.name === 'merge' && merge.name) {
    Object.assign(set, { name: merge.name, first_name: merge.first_name ?? null, last_name: merge.last_name ?? null });
    taken.push('name');
  }
  const primaryOf = (list) => (list || []).find((x) => x.is_primary) || (list || [])[0];
  const email = picks.email === 'merge' ? primaryOf(merge.emails) : null;
  if (email) {
    const others = (keep.emails || []).filter((e) => e.value !== email.value).map((e) => ({ ...e, is_primary: false }));
    set.emails = [{ ...email, is_primary: true }, ...others];
    taken.push('email');
  }
  const address = picks.address === 'merge' ? primaryAddress(merge) : null;
  if (address) {
    const copy = { ...address };
    delete copy._id;
    set.addresses = [{ ...copy, is_primary: true }, ...(keep.addresses || []).map((a) => ({ ...a, is_primary: false }))];
    taken.push('address');
  }
  const replaced = taken.length ? { name: keep.name ?? null, first_name: keep.first_name ?? null, last_name: keep.last_name ?? null,
    emails: keep.emails || [], addresses: keep.addresses || [], fields: taken } : null;
  if (taken.length) await Customer.updateOne({ _id: keep._id }, { $set: set });
  const why = String(reason || '').slice(0, 300) || null;
  await Customer.updateOne({ _id: keep._id }, { $push: { merge_history: {
    merged_customer_id: merge._id, merged_by: user._id, merged_at: new Date(), reason: why, ...(replaced ? { replaced } : {}) } } });
  await logActivity({ dealer_id: dealerId, customer_id: keep._id, actor_type: 'staff', actor_id: user._id,
    actor_name: user.name || null, action: 'customer_merged', from: merge.name || mergeId,
    detail: [why, taken.length ? `kept from the other customer: ${taken.join(', ')}` : null].filter(Boolean).join(' · ') || null });
  await logActivity({ dealer_id: dealerId, customer_id: merge._id, actor_type: 'staff', actor_id: user._id,
    actor_name: user.name || null, action: 'customer_merged_away', to: keep.name || keepId });
  return { keep_id: keepId, merge_id: mergeId };
}

export async function undoCustomerMerge({ dealerId, mergeId, user }) {
  const merged = await Customer.findOne({ _id: mergeId, dealer_id: dealerId }).select('merged_into name').lean();
  if (!merged) throw new CustomerMergeError('Customer not found', 404);
  if (!merged.merged_into) throw new CustomerMergeError('This customer is not merged', 409);
  const res = await Customer.updateOne({ _id: mergeId, merged_into: merged.merged_into }, { $unset: { merged_into: 1 } });
  if (!res.modifiedCount) throw new CustomerMergeError('Changed by someone else meanwhile', 409);
  const kept = await Customer.findById(merged.merged_into).select('merge_history').lean();
  const entry = [...(kept?.merge_history || [])].reverse().find((h) => String(h.merged_customer_id) === String(mergeId) && !h.reversed_at);
  if (entry?.replaced) {
    const r = entry.replaced;
    const back = {};
    if (r.fields.includes('name')) Object.assign(back, { name: r.name, first_name: r.first_name, last_name: r.last_name });
    if (r.fields.includes('email')) back.emails = r.emails;
    if (r.fields.includes('address')) back.addresses = r.addresses;
    await Customer.updateOne({ _id: merged.merged_into }, { $set: back });
  }
  await Customer.updateOne({ _id: merged.merged_into },
    { $set: { 'merge_history.$[h].reversed_at': new Date(), 'merge_history.$[h].reversed_by': user._id } },
    { arrayFilters: [{ 'h.merged_customer_id': new mongoose.Types.ObjectId(String(mergeId)), 'h.reversed_at': null }] });
  await logActivity({ dealer_id: dealerId, customer_id: merged.merged_into, actor_type: 'staff', actor_id: user._id,
    actor_name: user.name || null, action: 'customer_merge_undone', to: merged.name || String(mergeId) });
  return { ok: true, undone: true };
}

export async function customerSummary(c, dealerId) {
  const family = await customerFamily(c._id, dealerId);
  const where = { dealer_id: dealerId, customer_id: { $in: family } };
  const [list, leads, openLeads, deals, serviceVisits, tradeIns, owner] = await Promise.all([
    Lead.find(where).select('vehicle_year vehicle_make vehicle_model lead_source source fe_lead_status assigned_to createdAt')
      .populate({ path: 'assigned_to', select: 'name', strictPopulate: false }).sort({ createdAt: -1 }).limit(25).lean(),
    Lead.countDocuments(where),
    Lead.countDocuments({ ...where, fe_lead_status: { $not: /sold|closed|lost|opted out|dnd|duplicate/i } }),
    Deal.countDocuments(where), RepairOrder.countDocuments(where), TradeIn.countDocuments(where),
    c.assigned_to ? User.findById(c.assigned_to).select('name').lean() : null,
  ]);
  return { _id: String(c._id), name: c.name || null, emails: (c.emails || []).map((e) => e.value),
    phones: (c.phones || []).map((p) => p.value), owner: owner?.name || null, leads, open_leads: openLeads, deals,
    service_visits: serviceVisits, trade_ins: tradeIns,
    opportunities: list.map((l) => ({ id: String(l._id), vehicle: [l.vehicle_year, l.vehicle_make, l.vehicle_model].filter(Boolean).join(' ') || null,
      source: l.lead_source || l.source || null, status: l.fe_lead_status || null, owner: l.assigned_to?.name || null })) };
}
