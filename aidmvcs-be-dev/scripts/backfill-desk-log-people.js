#!/usr/bin/env node
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './dedupe-active-bookings.js';

const MAP = [['salesperson_id', 'assigned_to', 'Sales'], ['sales_manager_id', 'manager', 'Manager'], ['bdc_agent_id', 'bdc_agent', 'BDC Agent']];

const lastSet = (visits, field, storedToo) => {
  let best = null;
  for (const v of visits) {
    for (const h of v.history || []) {
      if (h.field === field && h.to && (!best || new Date(h.at) > new Date(best.at))) best = { id: String(h.to), at: h.at };
    }
  }
  if (best || !storedToo) return best?.id || null;
  const v = visits.find((x) => x[field]);
  return v ? String(v[field]) : null;
};

export async function backfillDeskLogPeople(db, { apply = false, dealerId = null, days = 30, logger = console } = {}) {
  const since = new Date(Date.now() - days * 864e5);
  const visits = await db.collection('desklogentries').find({ is_deleted: { $ne: true }, checked_in_at: { $gte: since },
    ...(dealerId ? { dealer_id: String(dealerId) } : {}) },
  { projection: { dealer_id: 1, lead_id: 1, checked_in_at: 1, salesperson_id: 1, sales_manager_id: 1, bdc_agent_id: 1, history: 1 } })
    .sort({ checked_in_at: -1 }).toArray();
  const byLead = new Map();
  for (const v of visits) if (v.lead_id) (byLead.get(String(v.lead_id)) || byLead.set(String(v.lead_id), []).get(String(v.lead_id))).push(v);
  const users = db.collection('users');
  const nameOf = async (id) => (id && mongoose.isValidObjectId(id)
    ? (await users.findOne({ _id: new mongoose.Types.ObjectId(id) }, { projection: { name: 1 } }))?.name || id : 'nobody');
  let changed = 0;
  for (const [leadId, list] of byLead) {
    const lead = await db.collection('leads').findOne({ _id: new mongoose.Types.ObjectId(leadId) },
      { projection: { dealer_id: 1, customer_id: 1, name: 1, assigned_to: 1, manager: 1, bdc_agent: 1 } });
    if (!lead) continue;
    const set = {};
    const lines = [];
    for (const [visitField, leadField, label] of MAP) {
      const want = lastSet(list, visitField, visitField !== 'bdc_agent_id');
      if (!want || !mongoose.isValidObjectId(want) || String(lead[leadField] || '') === want) continue;
      set[leadField] = new mongoose.Types.ObjectId(want);
      lines.push(`${label}: ${await nameOf(lead[leadField] ? String(lead[leadField]) : null)} -> ${await nameOf(want)}`);
    }
    const oldOwner = lead.assigned_to ? String(lead.assigned_to) : null;
    if (set.assigned_to && oldOwner && !lead.bdc_agent && !set.bdc_agent) {
      set.bdc_agent = new mongoose.Types.ObjectId(oldOwner);
      lines.push(`BDC Agent: nobody -> ${await nameOf(oldOwner)} (the Desk Log showed them as BDC Agent)`);
    }
    if (!lines.length) continue;
    changed += 1;
    logger.log(`dealer ${lead.dealer_id} lead ${leadId} (${lead.name || 'no name'}): ${lines.join('; ')}`);
    if (!apply) continue;
    await db.collection('leads').updateOne({ _id: lead._id }, { $set: { ...set, updatedAt: new Date() } });
    const now = { ...lead, ...set };
    await db.collection('desklogentries').updateMany({ lead_id: lead._id }, { $set: {
      salesperson_id: now.assigned_to || null, sales_manager_id: now.manager || null, bdc_agent_id: now.bdc_agent || null } });
    if (set.assigned_to) {
      await db.collection('activitylogs').insertOne({ at: new Date(), dealer_id: String(lead.dealer_id), lead_id: lead._id,
        customer_id: lead.customer_id || null, actor_type: 'system', actor_name: 'Desk Log sync', action: 'lead_reassigned',
        from: oldOwner ? await nameOf(oldOwner) : null, to: await nameOf(String(set.assigned_to)) });
    }
  }
  logger.log(`${changed} lead(s) ${apply ? 'updated' : 'would change'} (${byLead.size} with visits in ${days} days)`);
  return changed;
}

async function main() {
  const argv = process.argv.slice(2);
  const daysArg = argv.find((a) => a.startsWith('--days='));
  const opts = parseArgs(argv.filter((a) => !a.startsWith('--days=')));
  const days = daysArg ? Number(daysArg.slice(7)) : 30;
  if (!(days > 0)) opts.errors.push('--days must be a number above 0');
  if (opts.errors.length) { console.error(opts.errors.join('\n')); process.exitCode = 1; return; }
  const connection = mongoose.createConnection(opts.uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  try {
    await connection.asPromise();
    console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'} on ${connection.name}${opts.dealerId ? `, dealer ${opts.dealerId}` : ''}, ${days} days`);
    await backfillDeskLogPeople(connection.db, { apply: opts.apply, dealerId: opts.dealerId, days });
  } catch (error) {
    console.error('BACKFILL_FAILED:', error?.message);
    process.exitCode = 1;
  } finally {
    await connection.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
