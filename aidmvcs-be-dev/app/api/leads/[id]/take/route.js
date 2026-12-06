import mongoose from 'mongoose';
import { moveSlot } from '@lib/leadClaim';
import Lead from '@models/Lead';
import User from '@models/User';
import { denied, requireDealerAccess } from '@lib/apiGuard';
import { hasPermission } from '@lib/staffPermission';
import { logActivity } from '@lib/activityLog';
import { managersFor, notify } from '@lib/notify';

export const runtime = 'nodejs';

export async function POST(req, { params }) {
  const { id } = await params;
  const lead = mongoose.isValidObjectId(id) ? await Lead.findById(id).select('dealer_id assigned_to bdc_agent customer_id name first_name last_name department').lean() : null;
  if (!lead) return denied(404, 'Lead not found');
  const access = await requireDealerAccess(req, lead.dealer_id);
  if (access.response) return access.response;
  const me = access.user;
  if (me.type !== 'dealer' || !me.parent_id) return denied(403, 'Only staff take leads');
  if (!(await hasPermission(me, 'View Assigned Leads')) && !(await hasPermission(me, 'Manage Leads'))) return denied(403, 'You do not have lead access');
  const before = lead.assigned_to ? String(lead.assigned_to) : null;
  if (before === String(me._id)) return Response.json({ ok: true, unchanged: true });
  const res = await Lead.updateOne({ _id: lead._id, assigned_to: lead.assigned_to ?? null }, { $set: { assigned_to: me._id } });
  if (!res.modifiedCount) return Response.json({ message: 'Someone else changed this lead just now. Reload and try again.' }, { status: 409 });
  await moveSlot(lead._id, before, me._id);
  const prev = before ? await User.findById(before).select('name').lean() : null;
  const detail = before ? `${me.name || 'Someone'} took over this lead from ${prev?.name || 'another person'}` : `${me.name || 'Someone'} took this lead from the Bucket`;
  await logActivity({ dealer_id: lead.dealer_id, lead_id: lead._id, customer_id: lead.customer_id || null, actor_type: 'staff',
    actor_id: me._id, actor_name: me.name || null, action: 'lead_reassigned', from: prev?.name || null, to: me.name || null,
    detail: before ? 'Taken over' : 'Taken from the Bucket', ...(before ? { from_id: before } : {}), to_id: me._id });
  const managers = await managersFor(lead.dealer_id, lead);
  await notify({ dealerId: lead.dealer_id, kind: before ? 'taken_over' : 'bucket_taken', lead, text: detail, byName: me.name || null,
    userIds: [before, lead.bdc_agent ? String(lead.bdc_agent) : null, ...managers], skip: [String(me._id)] });
  return Response.json({ ok: true, assigned_to: { _id: me._id, name: me.name } });
}
