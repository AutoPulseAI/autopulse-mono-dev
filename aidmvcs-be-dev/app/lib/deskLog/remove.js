import mongoose from 'mongoose';
import ActivityLog from '../../models/ActivityLog.js';
import Booking from '../../models/Booking.js';
import DeskLogEntry from '../../models/DeskLogEntry.js';
import Lead from '../../models/Lead.js';
import { historyEntry, historyPush, writeWithHistory } from '../bookingService.js';
import { notifyAiOfVisitRemoved } from '../ai/aiStaff.js';
import { logActivity } from '../activityLog.js';
import { statusLabel } from '../statusLabels.js';

const VISIT_STATUSES = ['Visited', 'Sold', 'Sold Pending', 'Sold Delivered', 'Unsold'];

async function laterVisit(entry) {
  return DeskLogEntry.exists({ lead_id: entry.lead_id, _id: { $ne: entry._id }, is_deleted: { $ne: true },
    checked_in_at: { $gte: entry.checked_in_at } });
}

async function statusBefore(entry, lead) {
  if (entry.before?.lead_status !== undefined && entry.before?.lead_status !== null) return entry.before.lead_status;
  const since = new Date(Math.min(new Date(entry.createdAt || entry.checked_in_at).getTime(),
    new Date(entry.checked_in_at).getTime()) - 10 * 60000);
  const change = await ActivityLog.findOne({ lead_id: entry.lead_id, action: 'status_changed', at: { $gte: since },
    to: { $in: VISIT_STATUSES } }).sort({ at: 1 }).lean();
  if (change) return change.from || null;
  return VISIT_STATUSES.includes(lead?.fe_lead_status) ? null : lead?.fe_lead_status || null;
}

async function bookingStatusBefore(entry, booking) {
  if (entry.before?.booking_status) return entry.before.booking_status;
  const showed = [...(booking.history || [])].reverse().find((h) => h.action === 'showed' && h.from?.booking_status);
  return showed?.from?.booking_status || 'confirmed';
}

export async function planRemoval(entry) {
  const lead = await Lead.collection.findOne({ _id: new mongoose.Types.ObjectId(String(entry.lead_id)) },
    { projection: { name: 1, fe_lead_status: 1, appointment_showed_booking: 1, appointment_showed_at: 1 } });
  const plan = { customer: lead?.name || null, lead, outcome: entry.outcome || null, status: null, booking: null,
    ai: entry.department !== 'service' && entry.before?.ai_told !== false, later: Boolean(await laterVisit(entry)) };
  if (plan.later) return plan;
  if (VISIT_STATUSES.includes(lead?.fe_lead_status)) {
    const to = await statusBefore(entry, lead);
    if (to && to !== lead.fe_lead_status) plan.status = { from: lead.fe_lead_status, to };
  }
  const bookingId = entry.before?.booking_id || lead?.appointment_showed_booking || null;
  const booking = bookingId ? await Booking.findById(bookingId).select('booking_status showed history').lean() : null;
  if (booking?.showed === true && booking.booking_status === 'completed') {
    plan.booking = { id: booking._id, from: booking.booking_status, to: await bookingStatusBefore(entry, booking) };
  }
  return plan;
}

export function describeRemoval(plan) {
  const who = plan.customer || 'this customer';
  const lines = [`It will be removed from the Desk Log and the reports.`];
  if (plan.outcome) lines.push(`The visit's outcome (${plan.outcome}) is cleared.`);
  if (plan.status) lines.push(`The lead goes back to ${statusLabel(plan.status.to)}.`);
  if (plan.booking) lines.push(`The appointment goes back to ${plan.booking.to}.`);
  if (plan.ai) lines.push('The AI stops the visit follow-ups and goes back to the follow-ups it was running before the check-in.');
  return { title: `Delete ${who}'s check-in?`, lines };
}

export async function removeCheckIn({ entry, user, now = new Date() }) {
  const plan = await planRemoval(entry);
  const by = user?._id || null;
  const byName = user?.name || user?.email || null;
  const actor = { type: 'staff', id: by ? String(by) : null, name: byName };
  const leadId = new mongoose.Types.ObjectId(String(entry.lead_id));
  const base = { dealer_id: entry.dealer_id, customer_id: entry.customer_id || null, lead_id: entry.lead_id,
    actor_type: 'staff', actor_id: by, actor_name: byName };
  await DeskLogEntry.updateOne({ _id: entry._id }, { $set: { is_deleted: true, deleted_at: now, deleted_by: by,
    deleted_by_name: byName }, $push: { history: { field: 'deleted', from: null, to: true, at: now, by, by_name: byName } } });
  if (plan.booking) {
    await writeWithHistory((u) => Booking.updateOne({ _id: plan.booking.id }, u),
      { $set: { showed: null, showed_at: null, booking_status: plan.booking.to, statusChangedAt: now } },
      { $push: historyPush(historyEntry({ action: 'reverted', at: now, actor, via: 'desk_log',
        from: { booking_status: plan.booking.from, showed: true }, to: { booking_status: plan.booking.to } })) },
      { label: 'check-in deleted' });
  }
  if (!plan.later) {
    const set = {};
    const unset = { appointment_showed_at: '', appointment_showed_booking: '' };
    if (plan.status) {
      Object.assign(set, { status: plan.status.to, lead_status: plan.status.to, fe_lead_status: plan.status.to,
        statusChangedAt: now, status_source: 'staff' });
      Object.assign(unset, { manager_outcome: '', manager_outcome_at: '', unsold_reason: '' });
    }
    await Lead.collection.updateOne({ _id: leadId }, { ...(Object.keys(set).length ? { $set: set } : {}), $unset: unset });
    if (plan.status) {
      await logActivity({ ...base, action: 'status_changed', from: plan.status.from, to: plan.status.to,
        detail: 'Check-in deleted on the Desk Log', at: now });
    }
  }
  await logActivity({ ...base, action: 'desk_log_check_in_deleted', at: now,
    detail: plan.outcome ? `outcome ${plan.outcome} cleared` : null });
  let ai = null;
  if (plan.ai && !plan.later) {
    ai = await notifyAiOfVisitRemoved({ leadId: String(entry.lead_id), dealerId: String(entry.dealer_id),
      entryId: String(entry._id), toldAt: entry.createdAt || entry.checked_in_at });
  }
  return { status: plan.status, booking: plan.booking ? { to: plan.booking.to } : null, ai: ai?.status || null };
}
