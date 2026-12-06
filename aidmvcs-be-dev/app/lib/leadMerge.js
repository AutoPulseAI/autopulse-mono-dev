import mongoose from 'mongoose';
import Lead from '../models/Lead.js';
import LeadMerge from '../models/LeadMerge.js';
import { logActivity } from './activityLog.js';
import { notify } from './notify.js';
import { OPEN, forgetDuplicates, leadDept, leadName, sameVehicle } from './leadDuplicates.js';
import { survivorOf } from './customerFamily.js';

const MOVES = [
  ['emails', 'Email', 'oid', {}],
  ['bookings', 'Booking', 'str', {}],
  ['appointment_reminders', 'AppointmentReminder', 'oid', {}],
  ['lead_reminders', 'LeadReminder', 'oid', { done_at: null }],
  ['trade_ins', 'TradeIn', 'oid', {}],
  ['desk_log', 'DeskLogEntry', 'oid', {}],
];

const models = async () => ({
  Email: (await import('../models/Email.js')).default,
  Booking: (await import('../models/Booking.js')).default,
  AppointmentReminder: (await import('../models/AppointmentReminder.js')).default,
  LeadReminder: (await import('../models/LeadReminder.js')).default,
  TradeIn: (await import('../models/TradeIn.js')).default,
  DeskLogEntry: (await import('../models/DeskLogEntry.js')).default,
});

const states = () => mongoose.connection.db.collection('ai_lead_state');
const asValue = (kind, id) => (kind === 'str' ? String(id) : new mongoose.Types.ObjectId(String(id)));
const leadMatch = (kind, id) => (kind === 'str' ? String(id) : { $in: [new mongoose.Types.ObjectId(String(id)), String(id)] });

export class MergeError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

async function moveRecords(dropId, keepId) {
  const M = await models();
  const moved = {};
  for (const [key, name, kind, extra] of MOVES) {
    const Model = M[name];
    const ids = await Model.find({ lead_id: leadMatch(kind, dropId), ...extra }).distinct('_id');
    if (!ids.length) continue;
    await Model.updateMany({ _id: { $in: ids } }, { $set: { lead_id: asValue(kind, keepId) } });
    moved[key] = ids.map(String);
  }
  return moved;
}

async function restoreRecords(moved, dropId) {
  const M = await models();
  for (const [key, name, kind] of MOVES) {
    const ids = moved?.[key];
    if (!ids?.length) continue;
    await M[name].updateMany({ _id: { $in: ids.map((x) => new mongoose.Types.ObjectId(x)) } }, { $set: { lead_id: asValue(kind, dropId) } });
  }
}

async function linkAi(dropId, keepId) {
  const drop = String(dropId);
  const keep = String(keepId);
  const col = states();
  const dropState = await col.findOne({ lead_id: drop });
  const keepState = await col.findOne({ lead_id: keep });
  const before = { drop: dropState ? { exists: true, duplicate_of: dropState.duplicate_of ?? null, status: dropState.status ?? null,
    status_reason: dropState.status_reason ?? null, status_at: dropState.status_at ?? null } : { exists: false },
  keep_linked_added: false, repointed: [] };
  if (!dropState) return before;
  const now = new Date();
  await col.updateOne({ lead_id: drop }, { $set: { duplicate_of: keep, duplicate_linked_at: now, status: 'paused',
    status_reason: `Merged into lead ${keep}: the AI works that lead`, status_at: now, merged_into: keep } });
  const followers = await col.find({ duplicate_of: drop }).project({ lead_id: 1 }).toArray();
  if (followers.length) {
    await col.updateMany({ duplicate_of: drop }, { $set: { duplicate_of: keep } });
    before.repointed = followers.map((f) => String(f.lead_id));
  }
  if (keepState && !(keepState.linked_leads || []).some((x) => String(x?.lead_id) === drop)) {
    await col.updateOne({ lead_id: keep }, { $push: { linked_leads: { lead_id: drop, at: now, merged: true } } });
    before.keep_linked_added = true;
  }
  return before;
}

async function unlinkAi(before, dropId, keepId) {
  const drop = String(dropId);
  const keep = String(keepId);
  const col = states();
  if (before?.keep_linked_added) await col.updateOne({ lead_id: keep }, { $pull: { linked_leads: { lead_id: drop } } });
  if (before?.repointed?.length) await col.updateMany({ lead_id: { $in: before.repointed }, duplicate_of: keep }, { $set: { duplicate_of: drop } });
  if (!before?.drop?.exists) return;
  const set = { status: before.drop.status, status_reason: before.drop.status_reason, status_at: before.drop.status_at };
  const unset = { merged_into: '' };
  if (before.drop.duplicate_of) set.duplicate_of = before.drop.duplicate_of; else unset.duplicate_of = '';
  await col.updateOne({ lead_id: drop }, { $set: set, $unset: unset });
}

export async function mergeLeads({ dealerId, keepId, dropIds, user, manual = false }) {
  const dealer = String(dealerId);
  const ids = [String(keepId), ...dropIds.map(String)];
  if (new Set(ids).size !== ids.length || ids.some((x) => !mongoose.isValidObjectId(x))) throw new MergeError('Lead ids are not valid');
  const leads = await Lead.find({ _id: { $in: ids }, dealer_id: dealer }).lean();
  if (leads.length !== ids.length) throw new MergeError('Lead not found', 404);
  const keep = leads.find((l) => String(l._id) === String(keepId));
  const drops = leads.filter((l) => String(l._id) !== String(keepId));
  const openRx = OPEN.$not;
  const isClosed = (l) => openRx.test(l.fe_lead_status || '');
  const survivor = manual ? new Map(await Promise.all([...new Set(leads.map((l) => String(l.customer_id || '')))]
    .map(async (c) => [c, c ? await survivorOf(c, dealer) : '']))) : null;
  const customerOf = (l) => (manual ? survivor.get(String(l.customer_id || '')) : String(l.customer_id || ''));
  const sold = (l) => /^sold/i.test(String(l.fe_lead_status || ''));
  if (drops.some(sold) && !sold(keep)) throw new MergeError(`${leadName(drops.find(sold))} is sold: keep the sold lead, so the sale stays visible`, 409);
  if (manual && isClosed(keep) && !sold(keep) && leads.some((l) => !isClosed(l))) throw new MergeError('Keep an open lead: the open lead is the one that is worked', 409);
  for (const l of leads) {
    if (l.merged_into) throw new MergeError(`${leadName(l)} was already merged`, 409);
    if (!manual && isClosed(l)) throw new MergeError(`${leadName(l)} is closed`, 409);
    if (customerOf(l) !== customerOf(keep)) throw new MergeError('The leads belong to different customers', 409);
    if (leadDept(l) !== leadDept(keep)) throw new MergeError('Sales and service leads can\'t be merged', 409);
    if (!manual && !sameVehicle(l, keep)) throw new MergeError('The leads are for a different vehicle', 409);
  }
  const done = [];
  for (const drop of drops) {
    const moved = await moveRecords(drop._id, keep._id);
    const ai_before = await linkAi(drop._id, keep._id);
    const now = new Date();
    await Lead.updateOne({ _id: drop._id }, { $set: { merged_into: keep._id, merged_at: now, merged_by: user?._id || null, merged_by_name: user?.name || null } });
    const rec = await LeadMerge.create({ dealer_id: dealer, keep_id: keep._id, drop_id: drop._id, keep_name: leadName(keep), drop_name: leadName(drop),
      customer_id: keep.customer_id || null, department: leadDept(keep), by: user?._id || null, by_name: user?.name || null, at: now, moved, ai_before });
    const what = [drop.lead_source || drop.source, new Date(drop.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })].filter(Boolean).join(', ');
    await logActivity({ dealer_id: dealer, customer_id: keep.customer_id, lead_id: keep._id, actor_type: 'staff', actor_id: user?._id || null,
      actor_name: user?.name || null, action: 'lead_merged', from: what || leadName(drop), from_id: drop._id, to_id: keep._id });
    await logActivity({ dealer_id: dealer, customer_id: keep.customer_id, lead_id: drop._id, actor_type: 'staff', actor_id: user?._id || null,
      actor_name: user?.name || null, action: 'lead_merged_away', to: leadName(keep), from_id: drop._id, to_id: keep._id });
    const dropOwner = drop.assigned_to ? String(drop.assigned_to) : null;
    if (dropOwner && dropOwner !== String(keep.assigned_to || '') && dropOwner !== String(user?._id || '')) {
      await notify({ dealerId: dealer, userIds: [dropOwner], kind: 'lead_merged', lead: keep, byName: user?.name || null,
        text: `Your lead was merged into ${keep.assigned_to ? 'the lead of its other owner' : 'the older lead'}${user?.name ? ` by ${user.name}` : ''}` });
    }
    done.push(String(rec._id));
  }
  const furthest = [keep, ...drops].filter((l) => !isClosed(l)).sort((a, b) => statusRank(b) - statusRank(a))[0];
  if (!isClosed(keep) && furthest && statusRank(furthest) > statusRank(keep)) {
    const status = furthest.fe_lead_status;
    await Lead.updateOne({ _id: keep._id }, { $set: { status, lead_status: status, fe_lead_status: status, statusChangedAt: new Date(), status_source: 'staff' } });
    await logActivity({ dealer_id: dealer, customer_id: keep.customer_id, lead_id: keep._id, actor_type: 'system', actor_name: 'Lead merge',
      action: 'status_changed', from: keep.fe_lead_status || null, to: status, detail: 'Kept the status that was further along from the merged lead' });
    const { notifyAiOfStaffStatus } = await import('./ai/aiStaff.js');
    await notifyAiOfStaffStatus({ leadId: String(keep._id), dealerId: dealer, status }).catch(() => null);
  }
  forgetDuplicates(dealer);
  return { keep_id: String(keep._id), merges: done };
}

const RANK = [[/^lead$|^new$/i, 0], [/^lead not contacted/i, 1], [/^contacted/i, 2], [/^managerial review/i, 2],
  [/^appointment booked|^no show/i, 3], [/^visited|^unsold/i, 4]];
function statusRank(lead) {
  const status = String(lead?.fe_lead_status || '');
  return RANK.find(([rx]) => rx.test(status))?.[1] ?? 0;
}

export async function unmergeLead({ dealerId, mergeId, user }) {
  const dealer = String(dealerId);
  if (!mongoose.isValidObjectId(mergeId)) throw new MergeError('Merge id is not valid');
  const rec = await LeadMerge.findOne({ _id: mergeId, dealer_id: dealer });
  if (!rec) throw new MergeError('Merge not found', 404);
  if (rec.undone_at) throw new MergeError('This merge was already undone', 409);
  await restoreRecords(rec.moved, rec.drop_id);
  await unlinkAi(rec.ai_before, rec.drop_id, rec.keep_id);
  await Lead.updateOne({ _id: rec.drop_id }, { $unset: { merged_into: '', merged_at: '', merged_by: '', merged_by_name: '' } });
  rec.undone_at = new Date();
  rec.undone_by = user?._id || null;
  rec.undone_by_name = user?.name || null;
  await rec.save();
  for (const [lead, action, other] of [[rec.keep_id, 'lead_unmerged', rec.drop_name], [rec.drop_id, 'lead_unmerged', rec.keep_name]]) {
    await logActivity({ dealer_id: dealer, customer_id: rec.customer_id, lead_id: lead, actor_type: 'staff', actor_id: user?._id || null,
      actor_name: user?.name || null, action, to: other, from_id: rec.drop_id, to_id: rec.keep_id });
  }
  forgetDuplicates(dealer);
  return { ok: true };
}

export async function mergePreview(group) {
  const M = await models();
  const drops = group.leads.filter((r) => r._id !== group.keep_id);
  const ids = drops.map((d) => d._id);
  const both = { $in: [...ids.map((x) => new mongoose.Types.ObjectId(x)), ...ids] };
  const [messages, notes, appointments, tradeIns, reminders] = await Promise.all([
    M.Email.countDocuments({ lead_id: both, is_note: { $ne: true } }),
    M.Email.countDocuments({ lead_id: both, is_note: true }),
    M.Booking.countDocuments({ lead_id: { $in: ids } }),
    M.TradeIn.countDocuments({ lead_id: both }),
    M.LeadReminder.countDocuments({ lead_id: both, done_at: null }),
  ]);
  return { keep: group.leads.find((r) => r._id === group.keep_id), drops, counts: { messages, notes, appointments, trade_ins: tradeIns, reminders } };
}
