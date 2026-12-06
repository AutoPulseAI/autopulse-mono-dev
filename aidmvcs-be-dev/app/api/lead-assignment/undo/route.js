import mongoose from 'mongoose';
import { moveSlot } from '@lib/leadClaim';
import Lead from '@models/Lead';
import AssignmentEvent from '@models/AssignmentEvent';
import { assignCaller, bad } from '../_shared';
import { leadName } from '@lib/leadAssignment';
import { logActivity } from '@lib/activityLog';
import { notify } from '@lib/notify';
import Email from '@models/Email';
import ActivityLog from '@models/ActivityLog';

export const runtime = 'nodejs';

const WEEK = 7 * 86400000;

export async function POST(req) {
  const t = await assignCaller(req);
  if (t.response) return t.response;
  const body = await req.json().catch(() => ({}));
  const filter = { dealer_id: t.dealerId, kind: { $in: ['auto', 'escalation', 'move'] }, undone_at: { $exists: false }, at: { $gte: new Date(Date.now() - WEEK) } };
  if (body.batch_id) filter.batch_id = String(body.batch_id);
  else if (mongoose.isValidObjectId(body.event_id)) filter._id = body.event_id;
  else return bad('Nothing to undo');
  const events = await AssignmentEvent.find(filter).lean();
  if (!events.length) return bad('Nothing to undo: it is older than 7 days or already undone');
  let undone = 0;
  const kept = [];
  for (const e of events) {
    const lead = await Lead.findOne({ _id: e.lead_id, dealer_id: t.dealerId }).select('dealer_id assigned_to customer_id name first_name last_name').lean();
    if (!lead || String(lead.assigned_to || '') !== String(e.to_id || '')) { kept.push(`${e.lead_name} (owner changed since)`); continue; }
    if (e.to_id) {
      const worked = await Email.exists({ lead_id: e.lead_id, message_by: e.to_id, timestamp: { $gte: e.at } })
        || await ActivityLog.exists({ lead_id: e.lead_id, actor_type: 'staff', actor_id: e.to_id, at: { $gte: e.at } });
      if (worked) { kept.push(`${e.lead_name} (${e.to_name} already worked it)`); continue; }
    }
    const res = await Lead.updateOne({ _id: e.lead_id, assigned_to: e.to_id || null }, { $set: { assigned_to: e.from_id || null } });
    if (!res.modifiedCount) { kept.push(`${e.lead_name} (changed meanwhile)`); continue; }
    await moveSlot(e.lead_id, e.to_id || null, e.from_id || null);
    await AssignmentEvent.updateOne({ _id: e._id }, { $set: { undone_at: new Date(), undone_by_name: t.user.name || null } });
    await AssignmentEvent.create({ dealer_id: t.dealerId, lead_id: e.lead_id, lead_name: e.lead_name || leadName(lead), kind: 'undo', from_id: e.to_id, from_name: e.to_name,
      to_id: e.from_id, to_name: e.from_name || 'Bucket', why: `Undo by ${t.user.name || 'a manager'}`, batch_id: e.batch_id, by_name: t.user.name || null });
    await logActivity({ dealer_id: t.dealerId, lead_id: e.lead_id, customer_id: lead.customer_id || null, actor_type: 'staff', actor_id: t.user._id, actor_name: t.user.name || null,
      action: 'lead_reassigned', from: e.to_name || null, to: e.from_name || 'Bucket', detail: 'Assignment undone', from_id: e.to_id || undefined, to_id: e.from_id || undefined });
    undone += 1;
  }
  const people = [...new Set(events.flatMap((e) => [e.from_id, e.to_id]).filter(Boolean).map(String))];
  if (undone) await notify({ dealerId: t.dealerId, userIds: people, kind: 'assigned', byName: t.user.name || null, skip: [String(t.user._id)], text: `${undone} lead assignment${undone === 1 ? ' was' : 's were'} undone by ${t.user.name || 'a manager'}` });
  return Response.json({ undone, kept });
}
