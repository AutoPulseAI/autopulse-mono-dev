import mongoose from 'mongoose';
import Lead from '../models/Lead.js';
import Customer from '../models/Customer.js';
import Email from '../models/Email.js';
import User from '../models/User.js';
import Notification from '../models/Notification.js';
import '../models/Role.js';
import '../models/Permission.js';
import DuplicateReview from '../models/DuplicateReview.js';
import { duplicateGroups, pairKey, possibleMatchesFor, hasDealershipHistory } from './duplicateCustomers.js';
import { getDealerTimezone } from './reporting/time.js';

export const MERGE_PERMISSION = 'Merge Duplicates';
export const ALERT_PERMISSION = 'Duplicate Alerts';
export const OPEN = { $not: /^(sold|closed|lost|opted out|dnd|duplicate)/i };
const SILENT = new Set(['paused', 'handoff', 'opted_out']);
const TYPES = { internet: 'Internet', phone: 'Phone-up', walk_in: 'Walk-in' };
const LEAD_FIELDS = 'name first_name last_name phone email lead_source source sub_source contact_type department vehicle_year vehicle_make vehicle_model vin vehicles_of_interest fe_lead_status assigned_to customer_id createdAt';

const digits = (v) => String(v || '').replace(/\D/g, '').slice(-10);
const lower = (v) => String(v || '').trim().toLowerCase();
const oid = (v) => new mongoose.Types.ObjectId(String(v));

export function leadDept(lead) {
  const d = lower(lead?.department);
  return d === 'service' || d === 'parts' ? d : 'sales';
}

function vehicleOf(lead) {
  const voi = (lead?.vehicles_of_interest || [])[0] || {};
  const vin = String(lead?.vin || voi.vin || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return {
    vin: vin.length >= 11 ? vin : '',
    model: lower(lead?.vehicle_model || voi.model),
    make: lower(lead?.vehicle_make || voi.make),
    year: String(lead?.vehicle_year || voi.year || '').trim(),
    stock: lower(voi.stock || lead?.stock_number),
  };
}

const named = (v) => Boolean(v.vin || v.model || v.stock);

export function sameVehicle(a, b) {
  const x = vehicleOf(a);
  const y = vehicleOf(b);
  if (!named(x) || !named(y)) return true;
  if (x.vin && y.vin) return x.vin === y.vin;
  if (x.stock && y.stock) return x.stock === y.stock;
  if (!x.model || !y.model || x.model !== y.model) return false;
  return !x.year || !y.year || x.year === y.year;
}

export function vehicleLabel(lead) {
  const v = vehicleOf(lead);
  const voi = (lead?.vehicles_of_interest || [])[0] || {};
  const text = [lead?.vehicle_year || voi.year, lead?.vehicle_make || voi.make, lead?.vehicle_model || voi.model].filter(Boolean).join(' ');
  return text || (v.vin ? `VIN ${v.vin}` : null);
}

export function leadName(lead) {
  return lead?.name || [lead?.first_name, lead?.last_name].filter(Boolean).join(' ') || lead?.phone || lead?.email || 'Lead';
}

function clusters(leads) {
  const groups = [];
  const loose = [];
  for (const l of leads) {
    if (!named(vehicleOf(l))) { loose.push(l); continue; }
    const g = groups.find((x) => sameVehicle(x[0], l));
    if (g) g.push(l); else groups.push([l]);
  }
  if (loose.length) {
    if (groups.length) groups[0].push(...loose); else groups.push(loose);
  }
  return groups.filter((g) => g.length > 1);
}

async function dismissedPairs(dealerId) {
  const rows = await DuplicateReview.find({ dealer_id: String(dealerId), decision: 'not_duplicate', reversed_at: null }).select('pair').lean();
  return new Set(rows.map((r) => r.pair));
}

async function leadFacts(dealerId, leads) {
  const ids = leads.map((l) => String(l._id));
  if (!ids.length) return { lastCustomer: new Map(), states: new Map() };
  const [inbound, states] = await Promise.all([
    Email.aggregate([
      { $match: { lead_id: { $in: [...ids.map(oid), ...ids] }, status: { $in: ['incoming', 'received'] }, is_note: { $ne: true } } },
      { $group: { _id: '$lead_id', at: { $max: { $ifNull: ['$timestamp', '$createdAt'] } } } },
    ]).catch(() => []),
    mongoose.connection.db.collection('ai_lead_state').find({ lead_id: { $in: ids } })
      .project({ lead_id: 1, status: 1, duplicate_of: 1, stage: 1 }).toArray().catch(() => []),
  ]);
  return {
    lastCustomer: new Map(inbound.map((r) => [String(r._id), r.at])),
    states: new Map(states.map((s) => [String(s.lead_id), s])),
  };
}

function leadRow(l, facts) {
  const id = String(l._id);
  const state = facts.states.get(id);
  return {
    _id: id, name: leadName(l), phone: l.phone || null, email: l.email || null, created_at: l.createdAt || null,
    source: l.lead_source || l.source || null, sub_source: l.sub_source || null, type: TYPES[l.contact_type] || null,
    contact_type: l.contact_type || null, vehicle: vehicleLabel(l), department: leadDept(l), status: l.fe_lead_status || null,
    owner_id: l.assigned_to?._id ? String(l.assigned_to._id) : (l.assigned_to ? String(l.assigned_to) : null),
    owner: l.assigned_to?.name || null, customer_id: l.customer_id ? String(l.customer_id) : null,
    last_customer_at: facts.lastCustomer.get(id) || null,
    ai: Boolean(state) && !state.duplicate_of && !SILENT.has(state.status),
    ai_linked_to: state?.duplicate_of ? String(state.duplicate_of) : null,
  };
}

export function keeperOf(rows) {
  const ids = new Set(rows.map((r) => r._id));
  const primary = rows.find((r) => !(r.ai_linked_to && ids.has(r.ai_linked_to)) && rows.some((o) => o.ai_linked_to === r._id));
  if (primary) return primary._id;
  const aiOn = rows.filter((r) => r.ai);
  if (aiOn.length === 1) return aiOn[0]._id;
  return [...rows].sort((a, b) => {
    const la = a.last_customer_at ? new Date(a.last_customer_at).getTime() : 0;
    const lb = b.last_customer_at ? new Date(b.last_customer_at).getTime() : 0;
    if (la !== lb) return lb - la;
    return new Date(a.created_at || 0) - new Date(b.created_at || 0);
  })[0]._id;
}

function matchChips(rows) {
  const chips = ['Same customer'];
  const phones = rows.map((r) => digits(r.phone)).filter((d) => d.length === 10);
  const emails = rows.map((r) => lower(r.email)).filter(Boolean);
  if (phones.length > 1 && new Set(phones).size < phones.length) chips.push('Same phone');
  if (emails.length > 1 && new Set(emails).size < emails.length) chips.push('Same email');
  chips.push(rows.every((r) => r.vehicle) ? 'Same vehicle' : 'Car not named on every lead');
  return chips;
}

const openLeadsBase = (dealerId) => ({ dealer_id: String(dealerId), fe_lead_status: OPEN, merged_into: { $in: [null] }, is_deleted: { $ne: true } });

async function leadGroups(dealerId, dismissed) {
  const base = { ...openLeadsBase(dealerId), customer_id: { $ne: null } };
  const many = await Lead.aggregate([{ $match: base }, { $group: { _id: '$customer_id', n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }, { $limit: 5000 }]);
  if (!many.length) return [];
  const leads = await Lead.find({ ...base, customer_id: { $in: many.map((m) => m._id) } }).select(LEAD_FIELDS)
    .populate({ path: 'assigned_to', select: 'name', strictPopulate: false }).sort({ createdAt: 1 }).lean();
  const byKey = new Map();
  for (const l of leads) {
    const k = `${l.customer_id}:${leadDept(l)}`;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(l);
  }
  const found = [];
  for (const list of byKey.values()) {
    for (const cluster of clusters(list)) {
      const pairs = [];
      for (let i = 0; i < cluster.length; i += 1) for (let j = i + 1; j < cluster.length; j += 1) pairs.push(pairKey(cluster[i]._id, cluster[j]._id));
      if (pairs.every((p) => dismissed.has(p))) continue;
      found.push(cluster);
    }
  }
  const facts = await leadFacts(dealerId, found.flat());
  const customers = new Map((await Customer.find({ _id: { $in: [...new Set(found.map((c) => String(c[0].customer_id)))] } })
    .select('name').lean()).map((c) => [String(c._id), c.name || null]));
  return found.map((cluster) => {
    const rows = cluster.map((l) => leadRow(l, facts));
    const customerId = String(cluster[0].customer_id);
    return {
      key: `l:${rows.map((r) => r._id).sort().join(':')}`, kind: 'lead', customer_id: customerId,
      name: customers.get(customerId) || rows[0].name, department: rows[0].department, leads: rows,
      match: matchChips(rows), keep_id: keeperOf(rows),
      found_at: new Date(Math.max(...rows.map((r) => new Date(r.created_at || 0).getTime()))),
    };
  });
}

async function customerGroups(dealerId) {
  const { groups } = await duplicateGroups(dealerId, { limit: 500 });
  if (!groups.length) return [];
  const ids = groups.flatMap((g) => g.customers.map((c) => c._id));
  const leads = await Lead.find({ ...openLeadsBase(dealerId), customer_id: { $in: ids.map(oid) } }).select(LEAD_FIELDS)
    .populate({ path: 'assigned_to', select: 'name', strictPopulate: false }).sort({ createdAt: 1 }).lean();
  const facts = await leadFacts(dealerId, leads);
  const byCustomer = new Map();
  for (const l of leads) {
    const k = String(l.customer_id);
    if (!byCustomer.has(k)) byCustomer.set(k, []);
    byCustomer.get(k).push(leadRow(l, facts));
  }
  return groups.map((g) => {
    const shared = new Set(g.pairs.flatMap((p) => p.shared));
    const chips = [g.customers.length === 2 ? 'Two customer profiles' : `${g.customers.length} customer profiles`];
    if ([...shared].some((s) => s.includes('@'))) chips.push('Same email');
    if ([...shared].some((s) => !s.includes('@'))) chips.push('Same phone');
    const rows = g.customers.flatMap((c) => (byCustomer.get(c._id) || []).map((r) => ({ ...r, customer_name: c.name })));
    return {
      key: `c:${g.customers.map((c) => c._id).sort().join(':')}`, kind: 'customer', customer_id: g.customers[0]._id,
      name: g.customers[0].name || rows[0]?.name || 'Customer', department: rows[0]?.department || null,
      customers: g.customers, pairs: g.pairs, leads: rows, match: chips, keep_id: g.customers[0]._id,
      found_at: new Date(Math.max(...g.customers.map((c) => new Date(c.created_at || 0).getTime()))),
    };
  });
}

const cache = new Map();
const CACHE_MS = 60 * 1000;

export function forgetDuplicates(dealerId) {
  cache.delete(String(dealerId));
}

export async function allGroups(dealerId) {
  const key = String(dealerId);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.groups;
  const dismissed = await dismissedPairs(dealerId);
  const [leadsG, customersG] = await Promise.all([leadGroups(dealerId, dismissed), customerGroups(dealerId)]);
  const groups = [...leadsG, ...customersG];
  cache.set(key, { at: Date.now(), groups });
  return groups;
}

export function inScope(caller) {
  if (!caller || caller.isTop || !caller.departments?.length) return () => true;
  return (g) => g.leads.length === 0 || g.leads.some((r) => caller.departments.includes(r.department));
}

export function applyFilters(groups, f) {
  const q = lower(f.q);
  const qd = String(f.q || '').replace(/\D/g, '');
  const from = f.from ? new Date(f.from) : null;
  const to = f.to ? new Date(f.to) : null;
  const any = (g, pick) => g.leads.some(pick);
  return groups.filter((g) => {
    if (from && g.found_at < from) return false;
    if (to && g.found_at > to) return false;
    if (f.department && !any(g, (r) => r.department === f.department)) return false;
    if (f.owner && !any(g, (r) => r.owner_id === f.owner)) return false;
    if (f.source && !any(g, (r) => r.source === f.source)) return false;
    if (f.sub_source && !any(g, (r) => r.sub_source === f.sub_source)) return false;
    if (f.type && !any(g, (r) => r.contact_type === f.type)) return false;
    if (f.customer && String(g.customer_id) !== String(f.customer) && !any(g, (r) => r.customer_id === String(f.customer))
      && !(g.customers || []).some((c) => String(c._id) === String(f.customer))) return false;
    if (f.lead && !any(g, (r) => r._id === String(f.lead))) return false;
    if (q) {
      const hay = [g.name, ...g.leads.flatMap((r) => [r.name, r.email, r.vehicle]), ...(g.customers || []).flatMap((c) => [c.name, ...(c.emails || [])])]
        .map(lower).join(' ');
      const phones = [...g.leads.map((r) => digits(r.phone)), ...(g.customers || []).flatMap((c) => (c.phones || []).map(digits))];
      if (!hay.includes(q) && !(qd.length >= 3 && phones.some((p) => p.includes(qd)))) return false;
    }
    return true;
  });
}

export async function dayStart(dealerId, now = new Date()) {
  const tz = await getDealerTimezone(dealerId);
  const local = new Date(now.toLocaleString('en-US', { timeZone: tz }));
  const offset = now.getTime() - local.getTime();
  local.setHours(0, 0, 0, 0);
  return { start: new Date(local.getTime() + offset), tz };
}

export async function monthStart(dealerId, now = new Date()) {
  const tz = await getDealerTimezone(dealerId);
  const local = new Date(now.toLocaleString('en-US', { timeZone: tz }));
  const offset = now.getTime() - local.getTime();
  local.setDate(1);
  local.setHours(0, 0, 0, 0);
  return new Date(local.getTime() + offset);
}

export async function contactMatches(dealerId, { phone, email }) {
  const dealer = String(dealerId);
  const p = digits(phone);
  const e = lower(email);
  const or = [];
  if (e && e.includes('@')) or.push({ 'emails.value': e });
  if (p.length === 10) or.push({ 'phones.value': { $in: [p, `+1${p}`, `1${p}`] } });
  if (!or.length) return { matches: [] };
  const found = await Customer.find({ dealer_id: dealer, merged_into: { $in: [null] }, $or: or })
    .select('name emails phones createdAt dealervault_upload extra.dealervault.customer_numbers').sort({ createdAt: 1 }).limit(10).lean();
  if (!found.length) return { matches: [] };
  const leads = await Lead.find({ ...openLeadsBase(dealer), customer_id: { $in: found.map((c) => c._id) } }).select(LEAD_FIELDS)
    .populate({ path: 'assigned_to', select: 'name', strictPopulate: false }).sort({ createdAt: -1 }).lean();
  const facts = await leadFacts(dealer, leads);
  const matches = found.map((c) => {
    const phones = (c.phones || []).map((x) => digits(x?.value));
    const emails = (c.emails || []).map((x) => lower(x?.value));
    return {
      _id: String(c._id), name: c.name || null, since: c.createdAt || null, dealership_history: hasDealershipHistory(c),
      phone: (c.phones || [])[0]?.value || null, email: (c.emails || [])[0]?.value || null,
      on: [...(p.length === 10 && phones.includes(p) ? ['phone'] : []), ...(e && emails.includes(e) ? ['email'] : [])],
      open_leads: leads.filter((l) => String(l.customer_id) === String(c._id)).map((l) => leadRow(l, facts)),
    };
  });
  const byPhone = matches.find((m) => m.on.includes('phone'));
  const byEmail = matches.find((m) => m.on.includes('email'));
  return { matches, conflict: Boolean(byPhone && byEmail && byPhone._id !== byEmail._id) };
}

export async function isNewDuplicate(lead) {
  if (!lead?.customer_id) return false;
  const dealer = String(lead.dealer_id);
  const others = await Lead.find({ ...openLeadsBase(dealer), customer_id: lead.customer_id, _id: { $ne: lead._id } })
    .select(LEAD_FIELDS).lean();
  const dismissed = await dismissedPairs(dealer);
  if (others.some((o) => leadDept(o) === leadDept(lead) && sameVehicle(o, lead) && !dismissed.has(pairKey(o._id, lead._id)))) return true;
  return (await possibleMatchesFor(dealer, lead.customer_id)).length > 0;
}

export async function alertRecipients(dealerId, department) {
  const dealer = String(dealerId);
  const staff = await User.find({ parent_id: dealer, type: 'dealer', login_disabled: { $ne: true }, is_deleted: { $ne: true } })
    .select('departments role').populate({ path: 'role', populate: [{ path: 'permissions' }, { path: 'base_role', select: 'level department' }] }).lean();
  const ids = [dealer];
  for (const s of staff) {
    const names = (s.role?.permissions || []).map((p) => p?.permission_name);
    if (!names.includes(ALERT_PERMISSION)) continue;
    const shape = s.role?.base_role || s.role || {};
    const depts = s.departments?.length ? s.departments : (shape.department ? [shape.department] : []);
    if (shape.level === 'gm' || !depts.length || !department || depts.includes(department)) ids.push(String(s._id));
  }
  return [...new Set(ids)];
}

export async function noteNewDuplicate(lead) {
  try {
    if (!(await isNewDuplicate(lead))) return 0;
    const dealer = String(lead.dealer_id);
    forgetDuplicates(dealer);
    const { start } = await dayStart(dealer);
    const key = `duplicates:${start.toISOString().slice(0, 10)}`;
    const users = await alertRecipients(dealer, leadDept(lead));
    for (const userId of users) {
      const doc = await Notification.findOneAndUpdate(
        { dealer_id: dealer, user_id: userId, kind: 'duplicates', key, at: { $gte: start } },
        { $inc: { count: 1 }, $set: { at: new Date(), read_at: null, cleared_at: null, href: '/dealer/leads/duplicates', name: 'Duplicate leads' } },
        { upsert: true, new: true, setDefaultsOnInsert: true });
      const n = doc?.count || 1;
      await Notification.updateOne({ _id: doc._id }, { $set: { text: `${n} duplicate lead${n === 1 ? '' : 's'} found today, require action` } });
    }
    return users.length;
  } catch (error) {
    console.error('[duplicates] alert failed', error?.message);
    return 0;
  }
}
