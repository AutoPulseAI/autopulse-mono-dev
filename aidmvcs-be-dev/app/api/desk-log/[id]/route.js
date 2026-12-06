// One Desk Log visit.
//   GET   -> { entry, history, notes }
//   PATCH { stage?, outcome?, unsold_reason?, next_step_at?, salesperson_id?, sales_manager_id?, bdc_agent_id?,
//          stock_number?, department?, vehicle?, trade?, note?, checklist_item?: { index, done }, if_updated_at? }
//   if_updated_at: the visit as the screen last read it - a change made on an out-of-date copy is refused (409) so
//   two people never overwrite each other (SOW Global UX 4B).
// An outcome change also applies the dealer's Desk Log settings (lib/deskLog/rules.js): managers alerted if set, and
// the Sold Pending delivery checklist. Follow-ups themselves are the AI's (AI Studio).
// An outcome change first changes the lead's status through the existing status route (PUT
// /api/conversations/lead/status, with the caller's own sign-in), so the same follow-ups, booking updates and AI
// notice run as from the Leads page (Betsy: "no new workflow engine"). If that is refused, nothing is saved.
import TradeIn from '@models/TradeIn';
import mongoose from 'mongoose';
import DeskLogEntry from '@models/DeskLogEntry';
import { deskLogAccess, json } from '@lib/deskLog/access';
import { leadStatusForOutcome, planChanges } from '@lib/deskLog/deskLog';
import { deskLogDetail } from '@lib/deskLog/list';
import { outcomeKey, rulesFor } from '@lib/deskLog/rules';
import { notifyManagers } from '@lib/ai/managerAlerts';
import dbConnect from '@lib/mongodb';
import { logActivity } from '@lib/activityLog';
import { PUT as changeLeadStatus } from '../../conversations/lead/status/route.js';
import { PUT as updateLead } from '../../leads/[id]/route.js';
import { noteOnLead } from '@lib/deskLog/sync';
import Lead from '@models/Lead';
import { LEAD_FIELD, leadBodyFor, peopleFromLead } from '@lib/deskLog/people';
import { describeRemoval, planRemoval, removeCheckIn } from '@lib/deskLog/remove';
import { CHECKOUT_LABELS } from '@lib/deskLog/constants';

async function staffName(id) {
  if (!id || !mongoose.isValidObjectId(String(id))) return null;
  const u = await mongoose.connection.db.collection('users').findOne({ _id: new mongoose.Types.ObjectId(String(id)) },
    { projection: { name: 1, email: 1 } });
  return u?.name || u?.email || null;
}

async function load(req, params) {
  const { id } = await params;
  if (!mongoose.isValidObjectId(String(id))) return { response: json({ message: 'Not found' }, 404) };
  await dbConnect();
  const entry = await DeskLogEntry.findById(id).lean();
  if (!entry) return { response: json({ message: 'Not found' }, 404) };
  const access = await deskLogAccess(req, entry.dealer_id);
  if (access.response) return { response: access.response.status === 403 ? json({ message: 'Not found' }, 404)
    : access.response };
  return { entry, user: access.user };
}

export async function GET(req, { params }) {
  const found = await load(req, params);
  if (found.response) return found.response;
  return json({ entry: { ...found.entry, id: String(found.entry._id) }, ...(await deskLogDetail(found.entry)) });
}

export async function DELETE(req, { params }) {
  const found = await load(req, params);
  if (found.response) return found.response;
  try {
    if (new URL(req.url).searchParams.get('preview')) {
      return json({ confirm: describeRemoval(await planRemoval(found.entry)) });
    }
    const done = await removeCheckIn({ entry: found.entry, user: found.user });
    return json({ deleted: true, ...done });
  } catch (error) {
    console.error('desk-log DELETE failed:', error?.message);
    return json({ message: 'Could not delete the check-in' }, 500);
  }
}

/** The lead status change, through the existing route with this request's sign-in. */
async function setLeadStatus(req, leadId, change) {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const h of ['authorization', 'cookie']) if (req.headers.get(h)) headers.set(h, req.headers.get(h));
  const res = await changeLeadStatus(new Request(new URL('/api/conversations/lead/status', req.url), {
    method: 'PUT', headers, body: JSON.stringify({ id: String(leadId), ...change, from_desk_log: true }) }));
  if (res.ok) return null;
  const data = await res.json().catch(() => ({}));
  return { status: res.status, message: data.error || data.message || 'The lead status could not be changed' };
}

async function assignOnLead(req, leadId, body) {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const h of ['authorization', 'cookie']) if (req.headers.get(h)) headers.set(h, req.headers.get(h));
  const res = await updateLead(new Request(new URL(`/api/leads/${leadId}`, req.url), {
    method: 'PUT', headers, body: JSON.stringify(body) }), { params: { id: String(leadId) } });
  if (res.ok) return null;
  const data = await res.json().catch(() => ({}));
  return { status: res.status, message: data.error || data.message || 'The lead could not be reassigned' };
}

export async function PATCH(req, { params }) {
  const found = await load(req, params);
  if (found.response) return found.response;
  let body;
  try { body = await req.json(); } catch { return json({ message: 'Invalid JSON' }, 400); }
  const { entry, user } = found;
  const now = new Date();
  if (body?.if_updated_at && entry.updatedAt
    && new Date(body.if_updated_at).getTime() !== new Date(entry.updatedAt).getTime()) {
    return json({ message: 'Someone else changed this visit just now. It has been reloaded - make your change again.',
      conflict: true }, 409);
  }
  const by = user?._id || null;
  const byName = user?.name || user?.email || null;
  // A delivery checklist item ticked / unticked.
  if (body?.checklist_item && Number.isInteger(body.checklist_item.index)) {
    const i = body.checklist_item.index;
    if (!entry.checklist?.[i]) return json({ message: 'No such checklist item' }, 400);
    const done = Boolean(body.checklist_item.done);
    await DeskLogEntry.updateOne({ _id: entry._id }, { $set: { [`checklist.${i}.done`]: done,
      [`checklist.${i}.at`]: now, [`checklist.${i}.by_name`]: byName },
    $push: { history: { field: `checklist: ${entry.checklist[i].item}`, from: !done, to: done, at: now, by, by_name: byName } } });
    return json({ entry: { id: String(entry._id) }, changed: true });
  }
  if (body?.checkout) {
    const status = body.checkout.status;
    if (!CHECKOUT_LABELS[status]) return json({ message: 'Pick In showroom, Checked out or Left without buying' }, 400);
    const at = status === 'in_showroom' ? null : new Date(body.checkout.at || now);
    if (at && Number.isNaN(at.getTime())) return json({ message: 'The check-out time is not a time' }, 400);
    if (at && at < new Date(entry.checked_in_at)) return json({ message: 'The check-out time is before the check-in' }, 400);
    if (at && at.getTime() > now.getTime() + 60000) return json({ message: 'The check-out time is in the future' }, 400);
    const from = entry.checkout_status ? `${CHECKOUT_LABELS[entry.checkout_status]}${entry.checked_out_at ? ` ${new Date(entry.checked_out_at).toISOString()}` : ''}` : null;
    const to = `${CHECKOUT_LABELS[status]}${at ? ` ${at.toISOString()}` : ''}`;
    if (from === to) return json({ entry: { id: String(entry._id) }, changed: false });
    await DeskLogEntry.updateOne({ _id: entry._id }, { $set: { checkout_status: status, checked_out_at: at },
      $push: { history: { field: 'check_out', from, to, at: now, by, by_name: byName } } });
    if (status !== 'in_showroom' && (!entry.checkout_status || entry.checkout_status === 'in_showroom')) {
      await logActivity({ dealer_id: entry.dealer_id, customer_id: entry.customer_id || null, lead_id: entry.lead_id,
        actor_type: 'staff', actor_id: by, actor_name: byName, action: 'desk_log_check_out', to: at.toISOString(),
        detail: status === 'left_without_buying' ? 'left without buying' : null });
    }
    return json({ entry: { id: String(entry._id) }, changed: true });
  }
  const lead = await Lead.findById(entry.lead_id).select('assigned_to salesperson manager bdc_agent').lean();
  const plan = planChanges({ ...entry, ...peopleFromLead(lead) }, body || {}, { now });
  if (plan.errors) return json({ message: plan.errors.join('; '), errors: plan.errors }, 400);
  if (!Object.keys(plan.set).length && !plan.note) return json({ entry: { id: String(entry._id) }, changed: false });

  if (Object.keys(LEAD_FIELD).some((k) => k in plan.set)) {
    const refused = await assignOnLead(req, entry.lead_id, leadBodyFor(plan.set));
    if (refused) return json({ message: refused.message }, refused.status >= 500 ? 502 : 409);
  }

  let applied = null;
  if (plan.outcomeChanged) {
    const before = leadStatusForOutcome(entry.outcome, entry.unsold_reason);
    const change = leadStatusForOutcome(plan.set.outcome ?? entry.outcome, plan.set.unsold_reason ?? null);
    // The same outcome and reason again changes nothing. A new unsold reason (Price/Payment -> Credit) is a new
    // follow-up (G-017-023): the AI is told the reason, the Future Follow-Up date and what the visit was about.
    const same = JSON.stringify(before) === JSON.stringify(change);
    if (change?.unsold_reason) {
      const v = { ...(entry.vehicle || {}), ...(plan.set.vehicle || {}) };
      const t = { ...(entry.trade || {}), ...(plan.set.trade || {}) };
      const car = (x) => [x.year, x.make, x.model, x.trim].filter(Boolean).join(' ');
      const next = 'next_step_at' in plan.set ? plan.set.next_step_at : entry.next_step_at;
      change.follow_up_at = next ? new Date(next).toISOString() : null;
      change.visit_note = [car(v) && `Vehicle they looked at: ${car(v)}${entry.stock_number ? ` (stock #${entry.stock_number})` : ''}.`,
        car(t) && `Trade: ${car(t)}.`, plan.note && `Manager's note: ${plan.note}`].filter(Boolean).join(' ');
    }
    if (change && body?.vehicle_status) change.vehicle_status = body.vehicle_status;
    const refused = change && !same && await setLeadStatus(req, entry.lead_id, change);
    if (refused) return json({ message: refused.message }, refused.status >= 500 ? 502 : 409);
    const outcome = plan.set.outcome ?? entry.outcome;
    const reason = 'unsold_reason' in plan.set ? plan.set.unsold_reason : entry.unsold_reason;
    applied = await applyRules({ entry, plan, outcome, reason, byName });
  }

  const update = { $set: plan.set };
  const push = {};
  if (plan.history.length) push.history = { $each: plan.history.map((h) => ({ ...h, at: now, by, by_name: byName })) };
  if (plan.note) push.notes = { text: plan.note, at: now, by, by_name: byName };
  if (Object.keys(push).length) update.$push = push;
  if (!Object.keys(plan.set).length) delete update.$set;
  await DeskLogEntry.updateOne({ _id: entry._id }, update);
  const keys = Object.keys(plan.set);
  if (keys.some((k) => k.startsWith('vehicle.')) || keys.some((k) => k.startsWith('trade.'))) {
    const fresh = await DeskLogEntry.findById(entry._id).select('vehicle trade lead_id customer_id dealer_id').lean();
    if (keys.some((k) => k.startsWith('vehicle.')) && fresh?.lead_id) {
      const v = fresh.vehicle || {};
      await Lead.updateOne({ _id: fresh.lead_id }, { $set: { vehicle_year: v.year ?? null, vehicle_make: v.make ?? null,
        vehicle_model: v.model ?? null, ...(v.vin !== undefined ? { vin: v.vin ?? null } : {}) } });
    }
    if (keys.some((k) => k.startsWith('trade.')) && fresh?.customer_id) {
      const t = fresh.trade || {};
      const open = await TradeIn.findOne({ dealer_id: String(fresh.dealer_id), status: 'open',
        $or: [{ lead_id: fresh.lead_id }, { customer_id: fresh.customer_id }] }).sort({ updatedAt: -1 });
      const fields = { year: t.year ?? undefined, make: t.make ?? undefined, model: t.model ?? undefined, trim: t.trim ?? undefined, vin: t.vin ?? undefined };
      if (open) { open.set(fields); await open.save().catch(() => null); }
      else if (t.year || t.make || t.model || t.vin) {
        await TradeIn.create({ dealer_id: String(fresh.dealer_id), customer_id: fresh.customer_id, lead_id: fresh.lead_id, status: 'open', ...fields }).catch(() => null);
      }
    }
  }
  // The customer's timeline shows what was done on the Desk Log (stage, who works the deal, notes); an outcome is
  // already there as the lead's status change.
  const people = { salesperson_id: 'salesperson', sales_manager_id: 'sales manager', bdc_agent_id: 'BDC agent' };
  const base = { dealer_id: entry.dealer_id, customer_id: entry.customer_id || null, lead_id: entry.lead_id,
    actor_type: 'staff', actor_id: by, actor_name: byName };
  for (const h of plan.history) {
    // The BDC agent change is already on the timeline as the lead's reassignment.
    if (h.field === 'salesperson_id') continue;
    if (h.field === 'stage') {
      await logActivity({ ...base, action: 'desk_log_stage', from: h.from || null, to: h.to || 'No stage' });
    } else if (people[h.field]) {
      await logActivity({ ...base, action: 'desk_log_person', detail: people[h.field],
        to: (await staffName(h.to)) || 'nobody' });
    }
  }
  // The note is on the lead's conversation too (and so on the customer timeline as a note).
  if (plan.note) await noteOnLead({ entry, text: plan.note, at: now, by, byName });
  return json({ entry: { id: String(entry._id) }, changed: true, applied });
}

// The dealer's Desk Log settings for the new outcome: managers alerted if set, and the Sold Pending delivery checklist.
// Who follows up and how is the AI's (AI Studio) - nothing here changes the AI. Returns what was done, for the screen.
async function applyRules({ entry, plan, outcome, reason, byName }) {
  if (!outcome) return null;
  const { rules, checklist } = await rulesFor(entry.dealer_id);
  const rule = rules[outcomeKey(outcome, reason)];
  const done = {};
  if (outcome === 'SOLD PENDING' && checklist.length && !(entry.checklist || []).length) {
    plan.set.checklist = checklist.map((item) => ({ item, done: false }));
    done.checklist = checklist.length;
  }
  if (rule?.alert_managers) {
    const label = outcome === 'UNSOLD' ? `Unsold - ${reason}` : outcome;
    await notifyManagers({ dealerId: String(entry.dealer_id), leadId: String(entry.lead_id),
      title: `Desk Log: ${label}`, detail: `Set by ${byName || 'staff'}.` })
      .catch((e) => console.error('[desk-log] manager alert failed', e?.message));
    done.managers_alerted = true;
  }
  return done;
}
