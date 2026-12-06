#!/usr/bin/env node
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './dedupe-active-bookings.js';
import fs from 'node:fs';
import dotenv from 'dotenv';

function loadServerEnv() {
  for (const f of fs.readdirSync('.').filter((n) => n.startsWith('.env'))) dotenv.config({ path: f, override: false, quiet: true });
}

const CLOSED = ['Closed - Lost', 'Closed - No Longer Owns', 'Sold Pending', 'Sold Delivered', 'Sold', 'DND', 'Opted Out'];

async function main() {
  loadServerEnv();
  const opts = parseArgs(process.argv.slice(2));
  if (opts.errors.length) { console.error(opts.errors.join('\n')); process.exitCode = 1; return; }
  try {
    await mongoose.connect(opts.uri, { autoIndex: false, serverSelectionTimeoutMS: 10000 });
    const { unmergeLead } = await import('../app/lib/leadMerge.js');
    const { closeOtherSalesLeads } = await import('../app/lib/soldOtherLeads.js');
    const db = mongoose.connection.db;
    console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'} on ${db.databaseName}${opts.dealerId ? `, dealer ${opts.dealerId}` : ''}`);
    const hidden = await db.collection('leads').find({ merged_into: { $nin: [null] }, fe_lead_status: /^sold/i,
      ...(opts.dealerId ? { dealer_id: String(opts.dealerId) } : {}) }).toArray();
    let closing = 0;
    for (const lead of hidden) {
      const cid = String(lead.customer_id || '');
      const fam = [cid, ...(mongoose.isValidObjectId(cid) ? [new mongoose.Types.ObjectId(cid)] : [])];
      const others = await db.collection('leads').find({ _id: { $ne: lead._id }, dealer_id: String(lead.dealer_id), customer_id: { $in: fam },
        merged_into: { $in: [null] }, is_deleted: { $ne: true }, department: { $nin: ['service', 'parts'] }, fe_lead_status: { $nin: CLOSED } })
        .project({ name: 1, fe_lead_status: 1, createdAt: 1 }).toArray();
      const soldAt = lead.manager_outcome_at || lead.statusChangedAt || lead.updatedAt || new Date();
      const newer = others.filter((o) => o.createdAt && new Date(o.createdAt) > new Date(soldAt));
      for (const o of newer) console.log(`    keeps open ${o.name || 'no name'} (${o._id}) ${o.fe_lead_status}: a new inquiry after the sale (${new Date(o.createdAt).toISOString().slice(0, 10)})`);
      others.splice(0, others.length, ...others.filter((o) => !newer.includes(o)));
      closing += others.length;
      console.log(`dealer ${lead.dealer_id}: ${lead.name || 'no name'} (${lead._id}) ${lead.fe_lead_status}, hidden inside lead ${lead.merged_into}`);
      for (const o of others) console.log(`    would close ${o.name || 'no name'} (${o._id}) ${o.fe_lead_status} -> Closed Lost (Sold - other lead)`);
      if (!opts.apply) continue;
      const rec = await db.collection('leadmerges').findOne({ drop_id: lead._id, undone_at: null }, { sort: { at: -1 } });
      if (rec) await unmergeLead({ dealerId: String(lead.dealer_id), mergeId: String(rec._id), user: { name: 'Sale un-merged' } });
      else await db.collection('leads').updateOne({ _id: lead._id }, { $unset: { merged_into: '', merged_at: '', merged_by: '', merged_by_name: '' } });
      const fresh = await db.collection('leads').findOne({ _id: lead._id });
      await closeOtherSalesLeads({ lead: fresh, actorName: 'Sale un-merged', before: soldAt });
    }
    console.log(`${hidden.length} sold lead(s) hidden inside another lead; ${closing} open lead(s) ${opts.apply ? 'closed' : 'would close'}`);
  } catch (error) {
    console.error('FAILED:', error?.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
