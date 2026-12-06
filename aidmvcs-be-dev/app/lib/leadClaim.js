import Lead from '../models/Lead.js';
import Role from '../models/Role.js';
import User from '../models/User.js';
import { logActivity } from './activityLog.js';
import { managersFor, notify } from './notify.js';

async function levelOf(user) {
  if (!user?.parent_id || user.type !== 'dealer') return null;
  const full = await User.findById(user._id).select('role').populate('role', 'level base_role').lean();
  if (!full?.role) return null;
  if (full.role.base_role) return (await Role.findById(full.role.base_role).select('level').lean())?.level || null;
  return full.role.level || null;
}

export async function othersLeadMessage(user, leadId) {
  if ((await levelOf(user)) !== 'staff') return null;
  const lead = await Lead.findById(leadId).select('assigned_to').populate('assigned_to', 'name').lean();
  const owner = lead?.assigned_to?._id ? String(lead.assigned_to._id) : null;
  if (!owner || owner === String(user._id)) return null;
  return `This is ${lead.assigned_to.name || 'another person'}'s lead. Take it over first to message the customer.`;
}

export async function claimIfUnassigned(leadId, user, how) {
  try {
    if (!user?.parent_id || user.type !== 'dealer') return false;
    const lead = await Lead.findOneAndUpdate({ _id: leadId, $or: [{ assigned_to: null }, { assigned_to: { $exists: false } }] },
      { $set: { assigned_to: user._id } }, { new: true }).select('dealer_id customer_id name first_name last_name department bdc_agent').lean();
    if (!lead) return false;
    await moveSlot(lead._id, null, user._id);
    await logActivity({ dealer_id: lead.dealer_id, lead_id: lead._id, customer_id: lead.customer_id || null, actor_type: 'staff',
      actor_id: user._id, actor_name: user.name || null, action: 'lead_reassigned', from: null, to: user.name || null,
      detail: `First contact (${how}) from the Bucket`, to_id: user._id });
    await notify({ dealerId: lead.dealer_id, kind: 'bucket_taken', lead, byName: user.name || null,
      text: `${user.name || 'Someone'} made first contact (${how}) and now owns this lead`,
      userIds: [lead.bdc_agent ? String(lead.bdc_agent) : null, ...(await managersFor(lead.dealer_id, lead))], skip: [String(user._id)] });
    return true;
  } catch (error) {
    console.error('[claim] failed', error?.message);
    return false;
  }
}

export async function moveSlot(leadId, from, to) {
  const lead = await Lead.findById(leadId).select('bdc_agent salesperson department').lean();
  if (!lead) return;
  const same = (a, b) => String(a || '') === String(b || '');
  const set = {};
  if (from && same(lead.bdc_agent, from)) set.bdc_agent = to;
  else if (from && same(lead.salesperson, from)) set.salesperson = to;
  else if (!lead.bdc_agent && !lead.salesperson) set[['service', 'parts'].includes(lead.department) ? 'salesperson' : 'bdc_agent'] = to;
  if (Object.keys(set).length) await Lead.updateOne({ _id: leadId }, { $set: set });
  const { syncCustomerOwner } = await import('./customerOwner.js');
  await syncCustomerOwner(leadId);
}
