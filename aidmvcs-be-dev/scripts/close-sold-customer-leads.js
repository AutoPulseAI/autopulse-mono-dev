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
    const { closeOtherSalesLeads } = await import('../app/lib/soldOtherLeads.js');
    const db = mongoose.connection.db;
    console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'} on ${db.databaseName}${opts.dealerId ? `, dealer ${opts.dealerId}` : ''}`);
    const sold = await db.collection('leads').find({ fe_lead_status: { $in: ['Sold Pending', 'Sold Delivered'] }, customer_id: { $ne: null },
      merged_into: { $in: [null] }, department: { $nin: ['service', 'parts'] }, ...(opts.dealerId ? { dealer_id: String(opts.dealerId) } : {}) }).toArray();
    let total = 0;
    for (const lead of sold) {
      const cid = String(lead.customer_id);
      const family = [cid, ...(mongoose.isValidObjectId(cid) ? [new mongoose.Types.ObjectId(cid)] : [])];
      const merged = await db.collection('customers').find({ merged_into: { $in: family } }).project({ _id: 1 }).toArray();
      for (const m of merged) family.push(m._id, String(m._id));
      const others = await db.collection('leads').find({ _id: { $ne: lead._id }, dealer_id: String(lead.dealer_id), customer_id: { $in: family },
        merged_into: { $in: [null] }, is_deleted: { $ne: true }, department: { $nin: ['service', 'parts'] }, fe_lead_status: { $nin: CLOSED } })
        .project({ name: 1, fe_lead_status: 1 }).toArray();
      if (!others.length) continue;
      total += others.length;
      for (const o of others) console.log(`dealer ${lead.dealer_id}: ${o.name || 'no name'} (${o._id}) ${o.fe_lead_status} -> Closed Lost (Sold - other lead ${lead._id}, ${lead.fe_lead_status})`);
      if (opts.apply) await closeOtherSalesLeads({ lead, actorName: 'Sold on another lead' });
    }
    console.log(`${total} open lead(s) ${opts.apply ? 'closed' : 'would close'}`);
  } catch (error) {
    console.error('FAILED:', error?.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
