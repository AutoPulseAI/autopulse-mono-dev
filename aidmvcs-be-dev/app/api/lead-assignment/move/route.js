import crypto from 'crypto';
import mongoose from 'mongoose';
import Lead from '@models/Lead';
import { assignCaller, bad } from '../_shared';
import { METHODS, available, isOpenLead, moveLead, pickFrom, ruleCandidates, staffFor } from '@lib/leadAssignment';
import { syncDealerTimeOff } from '@lib/timeOff';
import { notify } from '@lib/notify';

export const runtime = 'nodejs';

export async function POST(req) {
  const t = await assignCaller(req);
  if (t.response) return t.response;
  const body = await req.json().catch(() => ({}));
  const fromIds = [...new Set((body.from_ids || []).filter((id) => mongoose.isValidObjectId(id)).map(String))];
  if (!fromIds.length) return bad('Pick whose leads to move');
  if (!METHODS[body.method] || body.method === 'manual') return bad('Pick how to share the leads');
  await syncDealerTimeOff(t.dealerId);
  const staff = await staffFor(t.dealerId);
  const byId = new Map(staff.map((s) => [s._id, s]));
  const from = fromIds.map((id) => byId.get(id)).filter(Boolean);
  const rule = { dealer_id: t.dealerId, method: body.method, members: body.to?.members || [], groups: body.to?.groups || [], weights: body.to?.weights || {}, given: {}, rr_last: null };
  const pool = (await ruleCandidates(rule, staff)).filter((p) => available(p) && !fromIds.includes(p._id));
  if (!pool.length) return bad('Pick at least one available person to receive the leads');
  const all = await Lead.find({ dealer_id: t.dealerId, assigned_to: { $in: fromIds.map((id) => new mongoose.Types.ObjectId(id)) }, is_deleted: { $ne: true } })
    .select('dealer_id assigned_to department customer_id name first_name last_name status lead_status fe_lead_status').limit(5000).lean();
  const leads = all.filter((l) => isOpenLead(l) && t.canDept(l.department === 'service' ? 'service' : 'sales'));
  const notMine = all.filter((l) => isOpenLead(l)).length - leads.length;
  const plan = [];
  const given = {};
  for (const lead of leads) {
    const { pick } = await pickFrom(rule, pool, { lead, given });
    if (!pick) continue;
    given[pick._id] = (given[pick._id] || 0) + 1;
    rule.rr_last = pick._id;
    plan.push([lead, pick]);
  }
  const summary = pool.map((p) => ({ _id: p._id, name: p.name, gets: given[p._id] || 0, load: 0 })).filter((p) => p.gets);
  if (body.preview !== false) {
    return Response.json({ total: plan.length, from: from.map((f) => ({ _id: f._id, name: f.name, open: leads.filter((l) => String(l.assigned_to) === f._id).length })),
      summary, skipped_other_department: notMine, skipped_away: (await ruleCandidates(rule, staff)).filter((p) => !available(p)).map((p) => p.name) });
  }
  const batchId = crypto.randomUUID();
  const fromNames = from.map((f) => f.name).join(', ');
  let moved = 0;
  const gotPer = {};
  const lostPer = {};
  for (const [lead, pick] of plan) {
    const owner = byId.get(String(lead.assigned_to));
    const ok = await moveLead({ lead, to: pick, from: owner, kind: 'move', batchId, byName: t.user.name || 'Dealer account', notifyPeople: false,
      why: `Moved from ${owner?.name || 'someone'} by ${t.user.name || 'a manager'} (${METHODS[body.method]})` });
    if (ok) { moved += 1; gotPer[pick._id] = (gotPer[pick._id] || 0) + 1; if (owner) lostPer[owner._id] = (lostPer[owner._id] || 0) + 1; }
  }
  for (const [id, n] of Object.entries(gotPer)) {
    await notify({ dealerId: t.dealerId, userIds: [id], kind: 'assigned', byName: t.user.name || null, text: `${n} lead${n === 1 ? '' : 's'} moved to you from ${fromNames}` });
  }
  for (const [id, n] of Object.entries(lostPer)) {
    await notify({ dealerId: t.dealerId, userIds: [id], kind: 'taken', byName: t.user.name || null, text: `${n} of your leads ${n === 1 ? 'was' : 'were'} moved to other people` });
  }
  return Response.json({ moved, batch_id: batchId, summary: summary.map((s) => ({ ...s, gets: gotPer[s._id] || 0 })) });
}
