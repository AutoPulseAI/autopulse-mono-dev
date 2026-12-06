#!/usr/bin/env node
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './dedupe-active-bookings.js';

const str = (v) => (v ? String(v) : null);
const oid = (v) => (v ? new mongoose.Types.ObjectId(String(v)) : null);

export function planSlots({ lead, auto, visit, bdcPeople = new Set() }) {
  const owner = str(lead.assigned_to);
  let bdc = str(lead.bdc_agent);
  let sales = str(lead.salesperson);
  const visitSp = str(visit?.salesperson_id);
  const ownerIsBdc = Boolean(owner) && (auto === owner || bdcPeople.has(owner));
  if (ownerIsBdc && bdc && bdc !== owner && !sales && !visitSp) return {};
  if (!sales && visitSp && !(ownerIsBdc && visitSp === owner)) sales = visitSp;
  if (ownerIsBdc) {
    if (!bdc) bdc = owner;
  } else if (owner && !sales && owner !== bdc) {
    sales = owner;
  }
  if (ownerIsBdc && visitSp === owner && !str(lead.salesperson)) sales = null;
  const want = (visit ? sales || bdc : bdc || sales) || owner;
  const set = {};
  if (bdc !== str(lead.bdc_agent)) set.bdc_agent = bdc;
  if (sales !== str(lead.salesperson)) set.salesperson = sales;
  if (want !== owner) set.assigned_to = want;
  return set;
}

export async function repairLeadSlots(db, { apply = false, dealerId = null, logger = console } = {}) {
  const match = { assigned_to: { $ne: null }, merged_into: { $in: [null] }, ...(dealerId ? { dealer_id: String(dealerId) } : {}) };
  const leads = await db.collection('leads').find(match, { projection: { dealer_id: 1, customer_id: 1, name: 1, assigned_to: 1,
    bdc_agent: 1, salesperson: 1, department: 1 } }).toArray();
  const ids = leads.map((l) => l._id);
  const autos = new Map();
  for (const e of await db.collection('assignmentevents').find({ lead_id: { $in: ids }, kind: 'auto' }, { projection: { lead_id: 1, to_id: 1, createdAt: 1 } }).sort({ _id: 1 }).toArray()) {
    if (e.to_id) autos.set(String(e.lead_id), String(e.to_id));
  }
  const visits = new Map();
  for (const v of await db.collection('desklogentries').find({ lead_id: { $in: ids }, is_deleted: { $ne: true } }, { projection: { lead_id: 1, salesperson_id: 1, checked_in_at: 1 } }).sort({ checked_in_at: 1 }).toArray()) {
    visits.set(String(v.lead_id), v);
  }
  const bdcPeople = new Set();
  for (const r of await db.collection('assignmentrules').find({ method: 'round_robin', department: { $ne: 'service' },
    ...(dealerId ? { dealer_id: String(dealerId) } : {}) }, { projection: { members: 1 } }).toArray()) {
    for (const m of r.members || []) bdcPeople.add(String(m));
  }
  const bdcRoles = await db.collection('roles').find({ job_role: 'bdc_agent' }, { projection: { _id: 1 } }).toArray();
  const personal = bdcRoles.length ? await db.collection('roles').find({ base_role: { $in: bdcRoles.map((r) => r._id) } }, { projection: { _id: 1 } }).toArray() : [];
  for (const u of await db.collection('users').find({ role: { $in: [...bdcRoles, ...personal].map((r) => r._id) } }, { projection: { _id: 1 } }).toArray()) bdcPeople.add(String(u._id));
  const names = new Map((await db.collection('users').find({ parent_id: { $ne: null } }, { projection: { name: 1 } }).toArray()).map((u) => [String(u._id), u.name]));
  const nameOf = (id) => (id ? names.get(String(id)) || 'a removed user' : 'nobody');
  let changed = 0;
  for (const lead of leads) {
    if (['service', 'parts'].includes(lead.department)) continue;
    const set = planSlots({ lead, auto: autos.get(String(lead._id)) || null, visit: visits.get(String(lead._id)) || null, bdcPeople });
    if (!Object.keys(set).length) continue;
    changed += 1;
    const lines = Object.entries(set).map(([k, v]) => `${{ bdc_agent: 'BDC Agent', salesperson: 'Sales', assigned_to: 'Owner' }[k]}: ${nameOf(lead[k])} -> ${nameOf(v)}`);
    logger.log(`dealer ${lead.dealer_id} lead ${lead._id} (${lead.name || 'no name'}): ${lines.join('; ')}`);
    if (!apply) continue;
    const $set = {}; const $unset = {};
    for (const [k, v] of Object.entries(set)) { if (v) $set[k] = oid(v); else $unset[k] = 1; }
    await db.collection('leads').updateOne({ _id: lead._id }, { ...(Object.keys($set).length ? { $set } : {}), ...(Object.keys($unset).length ? { $unset } : {}) });
    await db.collection('desklogentries').updateMany({ lead_id: lead._id }, { $set: {
      salesperson_id: oid('salesperson' in set ? set.salesperson : lead.salesperson), bdc_agent_id: oid('bdc_agent' in set ? set.bdc_agent : lead.bdc_agent) } });
    if (set.assigned_to) {
      await db.collection('activitylogs').insertOne({ at: new Date(), dealer_id: String(lead.dealer_id), lead_id: lead._id,
        customer_id: lead.customer_id || null, actor_type: 'system', actor_name: 'Lead slots repair', action: 'lead_reassigned',
        from: nameOf(lead.assigned_to), to: nameOf(set.assigned_to), from_id: oid(lead.assigned_to), to_id: oid(set.assigned_to) });
    }
  }
  logger.log(`${changed} lead(s) ${apply ? 'updated' : 'would change'} of ${leads.length} with an owner`);
  const closed = /closed|delivered|dnd|opted out|duplicate/i;
  const all = await db.collection('leads').find({ customer_id: { $ne: null }, merged_into: { $in: [null] }, is_deleted: { $ne: true },
    ...(dealerId ? { dealer_id: String(dealerId) } : {}) }, { projection: { customer_id: 1, assigned_to: 1, fe_lead_status: 1, createdAt: 1 } })
    .sort({ createdAt: -1 }).toArray();
  const main = new Map();
  for (const l of all) {
    const k = String(l.customer_id);
    const had = main.get(k);
    if (!had || (closed.test(String(had.fe_lead_status || '')) && !closed.test(String(l.fe_lead_status || '')))) main.set(k, l);
  }
  let customers = 0;
  for (const [cid, l] of main) {
    if (!mongoose.isValidObjectId(cid)) continue;
    const c = await db.collection('customers').findOne({ _id: new mongoose.Types.ObjectId(cid) }, { projection: { assigned_to: 1 } });
    if (!c || str(c.assigned_to) === str(l.assigned_to)) continue;
    customers += 1;
    if (apply) await db.collection('customers').updateOne({ _id: c._id }, { $set: { assigned_to: l.assigned_to || null, assigned_to_name: l.assigned_to ? nameOf(l.assigned_to) : null } });
  }
  logger.log(`${customers} customer(s) ${apply ? 'now show' : 'would show'} the same owner as their open lead`);
  return changed;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.errors.length) { console.error(opts.errors.join('\n')); process.exitCode = 1; return; }
  const connection = mongoose.createConnection(opts.uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  try {
    await connection.asPromise();
    console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'} on ${connection.name}${opts.dealerId ? `, dealer ${opts.dealerId}` : ''}`);
    await repairLeadSlots(connection.db, { apply: opts.apply, dealerId: opts.dealerId });
  } catch (error) {
    console.error('REPAIR_FAILED:', error?.message);
    process.exitCode = 1;
  } finally {
    await connection.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
