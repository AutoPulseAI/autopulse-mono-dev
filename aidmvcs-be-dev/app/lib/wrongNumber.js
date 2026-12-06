import mongoose from 'mongoose';
import Lead from '../models/Lead.js';
import LeadReminder from '../models/LeadReminder.js';

const NOTE = (name) => `Get a working phone number for ${name || 'this customer'}`;
const digits = (v) => String(v || '').replace(/\D/g, '').slice(-10);

export async function markWrongNumber({ leadId, phone, byName = null, at = new Date() }) {
  if (!mongoose.isValidObjectId(String(leadId))) return null;
  const lead = await Lead.findById(leadId).select('dealer_id customer_id name first_name last_name phone assigned_to').lean();
  if (!lead) return null;
  const number = phone || lead.phone || null;
  await Lead.updateOne({ _id: lead._id }, { $set: { wrong_number: { phone: number, at, by_name: byName } } });
  const name = lead.name || [lead.first_name, lead.last_name].filter(Boolean).join(' ');
  const open = await LeadReminder.findOne({ lead_id: lead._id, done_at: null, kind: 'wrong_number' }).select('_id').lean();
  if (open) return { reminder: String(open._id), created: false };
  const owner = lead.assigned_to ? await mongoose.connection.db.collection('users').findOne({ _id: lead.assigned_to }, { projection: { name: 1 } }) : null;
  const row = await LeadReminder.create({ dealer_id: String(lead.dealer_id), lead_id: lead._id, customer_id: lead.customer_id || null,
    due_at: at, note: NOTE(name), kind: 'wrong_number', assigned_to: lead.assigned_to || null, assigned_name: owner?.name || null, created_by_name: byName || 'Call outcome' });
  return { reminder: String(row._id), created: true };
}

export async function clearWrongNumberIfChanged(leadId, byName = null) {
  if (!mongoose.isValidObjectId(String(leadId))) return false;
  const lead = await Lead.findById(leadId).select('phone wrong_number').lean();
  if (!lead?.wrong_number || !lead.phone || digits(lead.phone) === digits(lead.wrong_number.phone)) return false;
  await Lead.updateOne({ _id: lead._id }, { $unset: { wrong_number: 1 } });
  await LeadReminder.updateMany({ lead_id: lead._id, done_at: null, kind: 'wrong_number' },
    { $set: { done_at: new Date(), done_by_name: byName ? `${byName} (new number saved)` : 'New number saved' } });
  return true;
}
