import mongoose from 'mongoose';
import dbConnect from '@lib/mongodb';
import Lead from '@models/Lead';
import Customer from '@models/Customer';
import Email from '@models/Email';
import '@models/User';
import { requireDealerAccess } from '@lib/apiGuard';
import { hasPermission } from '@lib/staffPermission';
import { customerFamily, survivorOf } from '@lib/customerFamily';
import { MERGE_PERMISSION, leadDept, leadName, vehicleLabel } from '@lib/leadDuplicates';
import { MergeError, mergeLeads, unmergeLead } from '@lib/leadMerge';
import { CustomerMergeError, customerSummary, mergeCustomerInto, undoCustomerMerge } from '@lib/customerMergeCore';
import { leadStatusLabel } from '@lib/statusLabels';

export const runtime = 'nodejs';
const fail = (error, status = 400) => Response.json({ error }, { status });
const CLOSED = /^(sold|closed|lost|opted out|dnd|duplicate)/i;
const oid = (x) => new mongoose.Types.ObjectId(String(x));

async function access(req, dealerId) {
  if (!mongoose.isValidObjectId(dealerId)) return { response: fail('dealer_id is not valid') };
  const guard = await requireDealerAccess(req, dealerId);
  if (guard.response) return guard;
  if (!(await hasPermission(guard.user, MERGE_PERMISSION))) return { response: fail('You do not have access to merge leads', 403) };
  return { user: guard.user };
}

async function loadLeads(dealerId, body) {
  const ids = (Array.isArray(body.lead_ids) ? body.lead_ids : []).map(String).filter((x) => mongoose.isValidObjectId(x));
  if (ids.length) return Lead.find({ _id: { $in: [...new Set(ids)] }, dealer_id: dealerId, merged_into: { $in: [null] } })
    .populate({ path: 'assigned_to', select: 'name', strictPopulate: false }).lean();
  if (!mongoose.isValidObjectId(String(body.customer_id || ''))) return [];
  const family = await customerFamily(body.customer_id, dealerId);
  return Lead.find({ dealer_id: dealerId, customer_id: { $in: family }, merged_into: { $in: [null] } })
    .populate({ path: 'assigned_to', select: 'name', strictPopulate: false }).sort({ createdAt: -1 }).limit(50).lean();
}

async function lastMessages(ids) {
  if (!ids.length) return new Map();
  const rows = await Email.aggregate([
    { $match: { lead_id: { $in: ids.map(oid) }, is_note: { $ne: true } } },
    { $sort: { timestamp: -1 } },
    { $group: { _id: '$lead_id', at: { $first: '$timestamp' }, text: { $first: '$mail_content' }, status: { $first: '$status' } } },
  ]);
  const clean = (t) => String(t || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
  return new Map(rows.map((r) => [String(r._id), { at: r.at, text: clean(r.text), from_customer: ['incoming', 'received'].includes(r.status) }]));
}

function pickKeeper(rows) {
  const open = rows.filter((r) => r.open);
  const pool = open.length ? open : rows;
  return [...pool].sort((a, b) => Boolean(b.owner) - Boolean(a.owner)
    || new Date(a.created_at || 0) - new Date(b.created_at || 0))[0]?._id || null;
}

async function survivors(dealerId, leads) {
  const map = new Map();
  for (const c of new Set(leads.map((l) => String(l.customer_id || '')))) map.set(c, c ? await survivorOf(c, dealerId) : '');
  return map;
}

async function preview(dealerId, leads) {
  const surv = await survivors(dealerId, leads);
  const last = await lastMessages(leads.map((l) => l._id));
  const rows = leads.map((l) => ({
    _id: String(l._id), name: leadName(l), source: l.lead_source || l.source || null, sub_source: l.sub_source || null,
    created_at: l.createdAt || null, vehicle: vehicleLabel(l), department: leadDept(l),
    status: leadStatusLabel(l) || l.fe_lead_status || null, open: !CLOSED.test(l.fe_lead_status || ''),
    owner: l.assigned_to?.name || null, customer_id: surv.get(String(l.customer_id || '')) || null, last_message: last.get(String(l._id)) || null,
  }));
  const customerIds = [...new Set(rows.map((r) => r.customer_id).filter(Boolean))];
  const customers = customerIds.length > 1
    ? await Promise.all((await Customer.find({ _id: { $in: customerIds.map(oid) }, dealer_id: dealerId }).lean()).map((c) => customerSummary(c, dealerId)))
    : [];
  const weight = (c) => (c.deals || 0) * 10 + (c.service_visits || 0) * 5 + (c.leads || 0);
  const customerKeep = customers.length ? [...customers].sort((a, b) => weight(b) - weight(a))[0]._id : (customerIds[0] || null);
  return { leads: rows, keep_id: pickKeeper(rows), customers, customer_keep_id: customerKeep,
    departments: [...new Set(rows.map((r) => r.department))] };
}

async function merge(dealerId, leads, body, user) {
  const ids = leads.map((l) => String(l._id));
  const keepId = String(body.keep_id || '');
  if (leads.length < 2) return fail('Pick at least two leads');
  if (!ids.includes(keepId)) return fail('Pick the lead to keep');
  if (new Set(leads.map(leadDept)).size > 1) return fail('Sales and service leads can\'t be merged', 409);
  if (leads.some((l) => !l.customer_id)) return fail('A lead without a customer can\'t be merged', 409);
  const keep = leads.find((l) => String(l._id) === keepId);
  if (CLOSED.test(keep.fe_lead_status || '') && leads.some((l) => !CLOSED.test(l.fe_lead_status || ''))) {
    return fail('Keep an open lead: the open lead is the one that is worked', 409);
  }
  const surv = await survivors(dealerId, leads);
  const customerIds = [...new Set([...surv.values()])];
  const customerMerges = [];
  if (customerIds.length > 1) {
    const keepCustomer = String(body.customer_keep_id || '');
    if (!customerIds.includes(keepCustomer)) return fail('Pick the customer to keep');
    const docs = await Customer.find({ _id: { $in: customerIds.map(oid) }, dealer_id: dealerId }).lean();
    const kept = docs.find((c) => String(c._id) === keepCustomer);
    for (const other of docs.filter((c) => String(c._id) !== keepCustomer)) {
      await mergeCustomerInto({ dealerId, keep: kept, merge: other, user, reason: 'Merged with their leads' });
      customerMerges.push(String(other._id));
    }
  }
  let done;
  try {
    done = await mergeLeads({ dealerId, keepId, dropIds: ids.filter((x) => x !== keepId), user, manual: true });
  } catch (e) {
    for (const id of [...customerMerges].reverse()) await undoCustomerMerge({ dealerId, mergeId: id, user }).catch(() => null);
    throw e;
  }
  return Response.json({ ok: true, keep_id: done.keep_id, merges: done.merges, customer_merges: customerMerges, merged: ids.length });
}

async function undo(dealerId, body, user) {
  const errors = [];
  for (const id of [...(body.merges || [])].reverse()) {
    try { await unmergeLead({ dealerId, mergeId: String(id), user }); } catch (e) { errors.push(e.message); }
  }
  for (const id of [...(body.customer_merges || [])].reverse()) {
    try { await undoCustomerMerge({ dealerId, mergeId: String(id), user }); } catch (e) { errors.push(e.message); }
  }
  return Response.json({ ok: !errors.length, errors });
}

export async function POST(req) {
  await dbConnect();
  let body;
  try { body = await req.json(); } catch { return fail('The request body must be JSON'); }
  const dealerId = String(body?.dealer_id || '');
  const a = await access(req, dealerId);
  if (a.response) return a.response;
  try {
    if (body.action === 'undo') return await undo(dealerId, body, a.user);
    const leads = await loadLeads(dealerId, body);
    if (body.action === 'merge') return await merge(dealerId, leads, body, a.user);
    return Response.json(await preview(dealerId, leads));
  } catch (e) {
    if (e instanceof MergeError || e instanceof CustomerMergeError) return fail(e.message, e.status);
    console.error('[leads/merge]', e);
    return fail('Could not merge the leads', 500);
  }
}
