import mongoose from 'mongoose';
import dbConnect from '@lib/mongodb';
import Customer from '@models/Customer';
import Lead from '@models/Lead';
import User from '@models/User';
import LeadMerge from '@models/LeadMerge';
import DuplicateReview from '@models/DuplicateReview';
import { requireDealerAccess } from '@lib/apiGuard';
import { hasPermission } from '@lib/staffPermission';
import { loadCaller } from '@lib/teamAccess';
import { logActivity } from '@lib/activityLog';
import { pairKey } from '@lib/duplicateCustomers';
import { MERGE_PERMISSION, allGroups, applyFilters, dayStart, forgetDuplicates, inScope, monthStart } from '@lib/leadDuplicates';
import { MergeError, mergeLeads, mergePreview, unmergeLead } from '@lib/leadMerge';

export const runtime = 'nodejs';
const fail = (error, status) => Response.json({ error }, { status });
const PAGE = 20;
const DAY = 86400000;

async function access(req, dealerId) {
  if (!mongoose.isValidObjectId(dealerId)) return { response: fail('dealer_id is not valid', 400) };
  const guard = await requireDealerAccess(req, dealerId);
  if (guard.response) return guard;
  if (!(await hasPermission(guard.user, MERGE_PERMISSION))) return { response: fail('You do not have access to duplicates', 403) };
  return { user: guard.user, caller: await loadCaller(guard.user) };
}

function inRange(at, from, to) {
  const t = new Date(at || 0);
  return (!from || t >= from) && (!to || t <= to);
}

async function mergedRows(dealerId, f) {
  const from = f.from ? new Date(f.from) : null;
  const to = f.to ? new Date(f.to) : null;
  const leadMerges = await LeadMerge.find({ dealer_id: dealerId, ...(from || to ? { at: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {}) })
    .sort({ at: -1 }).limit(500).lean();
  const kept = await Customer.find({ dealer_id: dealerId, 'merge_history.0': { $exists: true } }).select('name merge_history').lean();
  const mergedIds = kept.flatMap((k) => k.merge_history.map((h) => h.merged_customer_id)).filter(Boolean);
  const names = new Map((mergedIds.length ? await Customer.find({ _id: { $in: mergedIds } }).select('name merged_into').lean() : [])
    .map((c) => [String(c._id), c]));
  const byIds = [...new Set(kept.flatMap((k) => k.merge_history.map((h) => h.merged_by)).filter((x) => mongoose.isValidObjectId(x)).map(String))];
  const byNames = new Map((byIds.length ? await User.find({ _id: { $in: byIds } }).select('name').lean() : []).map((u) => [String(u._id), u.name]));
  const customerRows = kept.flatMap((k) => k.merge_history.filter((h) => inRange(h.merged_at, from, to)).map((h) => {
    const other = names.get(String(h.merged_customer_id));
    const live = !h.reversed_at && String(other?.merged_into || '') === String(k._id);
    return { _id: `c:${h.merged_customer_id}`, kind: 'customer', at: h.merged_at || null, by_name: byNames.get(String(h.merged_by)) || null,
      keep_id: String(k._id), keep_name: k.name || null, drop_id: String(h.merged_customer_id), drop_name: other?.name || null,
      undone_at: live ? null : (h.reversed_at || h.merged_at || null), can_unmerge: live };
  }));
  const rows = [...leadMerges.map((m) => ({ _id: String(m._id), kind: 'lead', at: m.at, by_name: m.by_name, keep_id: String(m.keep_id), keep_name: m.keep_name,
    drop_id: String(m.drop_id), drop_name: m.drop_name, department: m.department, undone_at: m.undone_at, undone_by_name: m.undone_by_name,
    can_unmerge: !m.undone_at })), ...customerRows].sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0));
  const q = String(f.q || '').trim().toLowerCase();
  return q ? rows.filter((r) => `${r.keep_name || ''} ${r.drop_name || ''} ${r.by_name || ''}`.toLowerCase().includes(q)) : rows;
}

async function reviewRows(dealerId, f) {
  const from = f.from ? new Date(f.from) : null;
  const to = f.to ? new Date(f.to) : null;
  const list = await DuplicateReview.find({ dealer_id: dealerId, decision: 'not_duplicate', reversed_at: null }).sort({ at: -1 }).limit(500).lean();
  const leadIds = list.flatMap((r) => r.lead_ids || []);
  const customerIds = list.flatMap((r) => r.customer_ids || []);
  const [leads, customers] = await Promise.all([
    leadIds.length ? Lead.find({ _id: { $in: leadIds } }).select('name first_name last_name phone lead_source source createdAt').lean() : [],
    customerIds.length ? Customer.find({ _id: { $in: customerIds } }).select('name').lean() : [],
  ]);
  const ln = new Map(leads.map((l) => [String(l._id), l.name || [l.first_name, l.last_name].filter(Boolean).join(' ') || l.phone || 'Lead']));
  const cn = new Map(customers.map((c) => [String(c._id), c.name || 'Customer']));
  const batches = new Map();
  for (const r of list.filter((x) => inRange(x.at, from, to))) {
    const b = r.batch || String(r._id);
    const ids = ((r.kind === 'lead' ? r.lead_ids : r.customer_ids) || []).map(String);
    const row = batches.get(b) || { _id: String(r._id), kind: r.kind || 'customer', at: r.at, by_name: r.by_name, ids: [] };
    for (const id of ids) if (!row.ids.includes(id)) row.ids.push(id);
    batches.set(b, row);
  }
  const rows = [...batches.values()].map(({ ids, ...r }) => ({ ...r,
    items: ids.map((id) => ({ _id: id, name: (r.kind === 'lead' ? ln : cn).get(id) || null })) }));
  const q = String(f.q || '').trim().toLowerCase();
  return q ? rows.filter((r) => `${r.items.map((i) => i.name).join(' ')} ${r.by_name || ''}`.toLowerCase().includes(q)) : rows;
}

function options(groups) {
  const owners = new Map();
  const sources = new Set();
  const subs = new Set();
  const types = new Map();
  const depts = new Set();
  for (const g of groups) for (const r of g.leads) {
    if (r.owner_id) owners.set(r.owner_id, r.owner || 'Staff');
    if (r.source) sources.add(r.source);
    if (r.sub_source) subs.add(r.sub_source);
    if (r.contact_type) types.set(r.contact_type, r.type || r.contact_type);
    if (r.department) depts.add(r.department);
  }
  const sort = (a) => [...a].sort((x, y) => String(x).localeCompare(String(y)));
  return { owners: [...owners].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    sources: sort(sources), sub_sources: sort(subs), types: [...types].map(([id, name]) => ({ id, name })), departments: sort(depts) };
}

export async function GET(req) {
  await dbConnect();
  const p = new URL(req.url).searchParams;
  const dealerId = String(p.get('dealer_id') || '');
  const a = await access(req, dealerId);
  if (a.response) return a.response;
  const groups = (await allGroups(dealerId)).filter(inScope(a.caller));
  if (p.get('count') === '1') return Response.json({ to_review: groups.length });
  const f = Object.fromEntries(['q', 'from', 'to', 'department', 'owner', 'source', 'sub_source', 'type', 'sort', 'customer', 'lead'].map((k) => [k, p.get(k) || '']));
  const { start } = await dayStart(dealerId);
  const month = await monthStart(dealerId);
  const mergedThisMonth = (await mergedRows(dealerId, { from: month.toISOString() })).filter((r) => !r.undone_at).length;
  const oldest = groups.length ? Math.min(...groups.map((g) => new Date(g.found_at).getTime())) : null;
  const stats = { to_review: groups.length, found_today: groups.filter((g) => new Date(g.found_at) >= start).length,
    merged_this_month: mergedThisMonth, oldest_waiting_days: oldest ? Math.max(0, Math.floor((Date.now() - oldest) / DAY)) : 0,
    today_from: start.toISOString(), month_from: month.toISOString() };
  const tab = p.get('tab') || 'review';
  const page = Math.max(1, Number(p.get('page')) || 1);
  let rows;
  if (tab === 'merged') rows = await mergedRows(dealerId, f);
  else if (tab === 'not') rows = await reviewRows(dealerId, f);
  else {
    rows = applyFilters(groups, f).sort((x, y) => (f.sort === 'oldest' ? x.found_at - y.found_at : y.found_at - x.found_at));
  }
  return Response.json({ tab, stats, total: rows.length, page, size: PAGE, pages: Math.max(1, Math.ceil(rows.length / PAGE)),
    rows: rows.slice((page - 1) * PAGE, page * PAGE), options: options(groups) });
}

async function findGroup(dealerId, key, caller) {
  forgetDuplicates(dealerId);
  return (await allGroups(dealerId)).filter(inScope(caller)).find((g) => g.key === key) || null;
}

export async function POST(req) {
  await dbConnect();
  let body;
  try { body = await req.json(); } catch { return fail('The request body must be JSON', 400); }
  const dealerId = String(body?.dealer_id || '');
  const a = await access(req, dealerId);
  if (a.response) return a.response;
  const user = a.user;
  try {
    if (body.action === 'unmerge') return Response.json(await unmergeLead({ dealerId, mergeId: String(body.merge_id || ''), user }));
    if (body.action === 'flag_again') {
      const r = await DuplicateReview.findOne({ _id: mongoose.isValidObjectId(body.review_id) ? body.review_id : null, dealer_id: dealerId, reversed_at: null });
      if (!r) return fail('Not found', 404);
      await DuplicateReview.updateMany({ dealer_id: dealerId, reversed_at: null, ...(r.batch ? { batch: r.batch } : { _id: r._id }) },
        { $set: { reversed_at: new Date(), reversed_by_name: user.name || null } });
      forgetDuplicates(dealerId);
      return Response.json({ ok: true });
    }
    const group = await findGroup(dealerId, String(body.key || ''), a.caller);
    if (!group) return fail('This duplicate changed or is gone. Refresh the list.', 409);
    if (body.action === 'preview') {
      if (group.kind !== 'lead') return fail('Use the customer merge', 400);
      return Response.json(await mergePreview(group));
    }
    if (body.action === 'merge') {
      if (group.kind !== 'lead') return fail('Use the customer merge', 400);
      const drops = group.leads.filter((r) => r._id !== group.keep_id).map((r) => r._id);
      return Response.json(await mergeLeads({ dealerId, keepId: group.keep_id, dropIds: drops, user }));
    }
    if (body.action === 'not_duplicate') {
      const ids = group.kind === 'lead' ? group.leads.map((r) => r._id) : group.customers.map((c) => c._id);
      const batch = new mongoose.Types.ObjectId().toString();
      for (let i = 0; i < ids.length; i += 1) for (let j = i + 1; j < ids.length; j += 1) {
        await DuplicateReview.updateOne({ dealer_id: dealerId, pair: pairKey(ids[i], ids[j]) },
          { $set: { kind: group.kind, ...(group.kind === 'lead' ? { lead_ids: [ids[i], ids[j]] } : { customer_ids: [ids[i], ids[j]] }),
            batch, decision: 'not_duplicate', by: user._id, by_name: user.name || null, at: new Date(), reversed_at: null, reversed_by_name: null } },
          { upsert: true });
      }
      for (const r of group.leads) {
        await logActivity({ dealer_id: dealerId, customer_id: r.customer_id, lead_id: r._id, actor_type: 'staff', actor_id: user._id,
          actor_name: user.name || null, action: 'not_duplicate', detail: group.kind === 'lead' ? 'lead' : 'customer' });
      }
      forgetDuplicates(dealerId);
      return Response.json({ ok: true });
    }
    return fail('Unknown action', 400);
  } catch (error) {
    if (error instanceof MergeError) return fail(error.message, error.status);
    console.error('[duplicates]', error);
    return fail('Something went wrong', 500);
  }
}
