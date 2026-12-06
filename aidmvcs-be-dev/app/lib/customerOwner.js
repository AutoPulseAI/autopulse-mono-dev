import mongoose from 'mongoose';
import Customer from '../models/Customer.js';
import Lead from '../models/Lead.js';

const CLOSED = /closed|delivered|dnd|opted out|duplicate/i;

export async function syncCustomerOwner(leadId) {
  try {
    if (!mongoose.isValidObjectId(String(leadId))) return null;
    const lead = await Lead.findById(leadId).select('customer_id').lean();
    if (!lead?.customer_id) return null;
    const leads = await Lead.find({ customer_id: lead.customer_id, merged_into: { $in: [null] }, is_deleted: { $ne: true } })
      .select('assigned_to fe_lead_status createdAt').sort({ createdAt: -1 }).lean();
    const main = leads.find((l) => !CLOSED.test(String(l.fe_lead_status || ''))) || leads[0];
    if (!main) return null;
    const owner = main.assigned_to ? await mongoose.connection.db.collection('users').findOne({ _id: main.assigned_to }, { projection: { name: 1 } }) : null;
    await Customer.updateOne({ _id: lead.customer_id }, { $set: { assigned_to: main.assigned_to || null, assigned_to_name: owner?.name || null } });
    return main.assigned_to ? String(main.assigned_to) : null;
  } catch {
    return null;
  }
}
