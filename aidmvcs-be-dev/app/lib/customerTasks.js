// What is open for a customer right now, for the top of their profile (17 Nov 2026, BB's DealerSocket video: "Virtual
// Delivery Appointment tomorrow - manager call to confirm", "follow up", each with who it is assigned to). Read from
// where each is already kept, nothing stored twice:
//   call      an open or missed AI call task (ai_call_tasks, written by the AI service), with who should call
//   appt      an upcoming sales / service appointment (Booking) that is not cancelled
//   followup  the AI's next planned message to the customer (scheduled_followups, pending)
//   reminder  a reminder staff set on the opportunity (LeadReminder, not done yet; 19 Nov 2026, SOW B3)
import mongoose from 'mongoose';
import moment from 'moment-timezone';
import Booking from '../models/Booking.js';
import User from '../models/User.js';
import LeadReminder from '../models/LeadReminder.js';
import { dealerTimezone } from './bookingService.js';
import { time12 } from './bookingConflict.js';

const FOLLOWUP_KINDS = ['cadence_touch', 'next_action', 'visit_followup', 'owner_touch', 'channel_switch', 'sold_pending_touch',
  'post_delivery_checkin', 'sold_touch', 'ownership_anniversary', 'birthday', 'service_outreach', 'studio_touch',
  'appointment_details', 'appointment_confirm', 'appointment_countdown', 'appointment_no_show_check',
  'appointment_no_show_followup', 'appointment_no_show_close'];
const PLANNED_TASK_KINDS = ['daily_call_task', 'cadence_task'];
const AI_LABELS = { cadence_touch: 'Follow-up', next_action: 'Check-back the customer asked for', visit_followup: 'Visit follow-up',
  owner_touch: 'Owner message', channel_switch: 'Follow-up', sold_pending_touch: 'Sold Pending message',
  post_delivery_checkin: 'Day 1 thank-you message', sold_touch: 'Sold customer message', ownership_anniversary: 'Anniversary message',
  birthday: 'Birthday message', service_outreach: 'Service message', studio_touch: 'Follow-up', appointment_details: 'Appointment details',
  appointment_confirm: 'Appointment confirmation', appointment_countdown: 'Appointment reminder', appointment_no_show_check: 'No-show check',
  appointment_no_show_followup: 'No-show follow-up', appointment_no_show_close: 'No-show close' };
const aiChannels = (f) => {
  const ticked = f.touch?.channels;
  if (Array.isArray(ticked) && ticked.length) return ticked.map((c) => (c === 'sms' ? 'text' : c)).join(' + ');
  return f.to_channel === 'email' ? 'email' : 'text';
};
const aiText = (f) => `${AI_LABELS[f.kind] || 'AI message'}${f.touch?.day ? ` (day ${f.touch.day})` : f.day ? ` (day ${f.day})` : ''} by ${aiChannels(f)}`;

/** @returns {Promise<{kind, at, text, lead_id, who}[]>} soonest first, at most 8 */
// dealerId keeps the AI collections on their dealer_id indexes (24 Nov 2026: without it each call read the whole collection).
function firstPerLead(rows) {
  const seen = new Set();
  return rows.filter((r) => { const k = String(r.lead_id); if (seen.has(k)) return false; seen.add(k); return true; });
}

export async function openTasks({ leadIds = [], dealerId = null, now = new Date(), db = mongoose.connection.db } = {}) {
  const dealer = dealerId ? { dealer_id: String(dealerId) } : {};
  const ids = leadIds.map(String);
  if (!ids.length) return [];
  const [rawCalls, bookings, followups, reminders] = await Promise.all([
    // A call nobody made by the end of the day becomes "missed" in the AI service but is still not done (25 Nov 2026:
    // the profile showed open ones only, so most call tasks never appeared). Newest first; one per lead below.
    db.collection('ai_call_tasks').find({ ...dealer, lead_id: { $in: ids }, status: { $in: ['open', 'missed'] } })
      .project({ lead_id: 1, reason: 1, due_by: 1, opened_at: 1, assigned_to: 1, phone: 1, status: 1, task_kind: 1, word_track: 1 })
      .sort({ opened_at: -1 }).limit(30).toArray().catch(() => []),
    Booking.find({ lead_id: { $in: ids }, bookingDate: { $gte: new Date(now.getTime() - 12 * 3600000) },
      booking_status: { $ne: 'cancelled' }, showed: { $ne: false } })
      .select('lead_id bookingDate bookingTime appointment_type booking_status').sort({ bookingDate: 1 }).limit(5).lean(),
    db.collection('scheduled_followups').find({ ...dealer, lead_id: { $in: ids }, status: 'pending', kind: { $in: [...FOLLOWUP_KINDS, ...PLANNED_TASK_KINDS] } })
      .project({ lead_id: 1, due_at: 1, to_channel: 1, kind: 1, touch: 1, day: 1, reason: 1 }).sort({ due_at: 1 }).limit(60).toArray().catch(() => []),
    LeadReminder.find({ lead_id: { $in: ids.filter((i) => mongoose.isValidObjectId(i)) }, done_at: null })
      .select('lead_id due_at note assigned_name').sort({ due_at: 1 }).limit(10).lean().catch(() => []),
  ]);
  // One call per lead: its open task, else its latest missed one.
  const byLead = new Map();
  for (const c of rawCalls) {
    const k = String(c.lead_id); const had = byLead.get(k);
    if (!had || (had.status !== 'open' && c.status === 'open')) byLead.set(k, c);
  }
  const calls = [...byLead.values()];
  const staffIds = calls.map((c) => c.assigned_to).filter((x) => x && mongoose.isValidObjectId(String(x)));
  const names = new Map((staffIds.length ? await User.find({ _id: { $in: staffIds } }).select('name').lean() : [])
    .map((u) => [String(u._id), u.name]));
  const day = (d) => new Date(d).toISOString();
  const dealerDoc = bookings.length && dealerId && mongoose.isValidObjectId(String(dealerId))
    ? await User.findById(dealerId).select('dealer_account_information').lean().catch(() => null) : null;
  const tz = dealerTimezone(dealerDoc);
  const apptAt = (b) => {
    const [hh, mm] = String(b.bookingTime || '').split(':').map(Number);
    if (Number.isNaN(hh) || Number.isNaN(mm)) return null;
    return moment(b.bookingDate).tz(tz).add(12, 'hours').startOf('day').hour(hh).minute(mm);
  };
  const out = [
    ...calls.map((c) => ({ kind: 'call', id: String(c._id), missed: c.status === 'missed',
      at: c.due_by ? day(c.due_by) : c.opened_at ? day(c.opened_at) : null, lead_id: String(c.lead_id),
      phone: c.phone || null, word_track: c.word_track || null, text: c.task_kind === 'reminder' ? String(c.reason || 'Reminder')
        : `Call the customer${c.phone ? ` at ${c.phone}` : ''}${c.reason ? ` - ${String(c.reason).replace(/_/g, ' ')}` : ''}`,
      who: names.get(String(c.assigned_to)) || null })),
    ...bookings.map((b) => ({ kind: 'appt', at: apptAt(b)?.toISOString() || day(b.bookingDate), at_label: apptAt(b)?.format('MM/DD/YYYY, h:mm A') || null, lead_id: String(b.lead_id),
      text: `${b.appointment_type === 'service' ? 'Service' : 'Sales'} appointment${b.bookingTime ? ` at ${time12(b.bookingTime)}` : ''}`
        + `${b.booking_status === 'confirmed' ? ' (confirmed)' : ''}`, who: null })),
    ...reminders.map((r) => ({ kind: 'reminder', id: String(r._id), at: day(r.due_at), lead_id: String(r.lead_id), text: `Reminder: ${r.note}`,
      who: r.assigned_name || null })),
    ...firstPerLead(followups.filter((f) => FOLLOWUP_KINDS.includes(f.kind))).map((f) => ({ kind: 'followup', at: f.due_at ? day(f.due_at) : null,
      lead_id: String(f.lead_id), text: aiText(f), who: 'AI' })),
    ...firstPerLead(followups.filter((f) => PLANNED_TASK_KINDS.includes(f.kind))).map((f) => ({ kind: 'planned_task',
      at: f.due_at ? day(f.due_at) : null, lead_id: String(f.lead_id),
      text: `Planned task: ${f.reason || (f.day ? `Day ${f.day} call` : 'call the customer')}`, who: 'Team' })),
  ];
  return out.sort((a, b) => String(a.at || '9').localeCompare(String(b.at || '9'))).slice(0, 8);
}
