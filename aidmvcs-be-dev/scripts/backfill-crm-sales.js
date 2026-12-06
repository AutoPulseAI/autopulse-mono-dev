#!/usr/bin/env node
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './dedupe-active-bookings.js';
import fs from 'node:fs';
import dotenv from 'dotenv';

function loadServerEnv() {
  for (const f of fs.readdirSync('.').filter((n) => n.startsWith('.env'))) dotenv.config({ path: f, override: false, quiet: true });
}

async function main() {
  loadServerEnv();
  const opts = parseArgs(process.argv.slice(2));
  if (opts.errors.length) { console.error(opts.errors.join('\n')); process.exitCode = 1; return; }
  try {
    await mongoose.connect(opts.uri, { autoIndex: false, serverSelectionTimeoutMS: 10000 });
    const { recordCrmSale, dealNumber } = await import('../app/lib/crmSale.js');
    const db = mongoose.connection.db;
    console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'} on ${db.databaseName}${opts.dealerId ? `, dealer ${opts.dealerId}` : ''}`);
    const leads = await db.collection('leads').find({ fe_lead_status: /^sold\s*-?\s*delivered$/i, customer_id: { $ne: null },
      merged_into: { $in: [null] }, is_deleted: { $ne: true }, ...(opts.dealerId ? { dealer_id: String(opts.dealerId) } : {}) },
    { projection: { dealer_id: 1, name: 1, statusChangedAt: 1, updatedAt: 1, vehicle_year: 1, vehicle_make: 1, vehicle_model: 1 } }).toArray();
    const tzOf = new Map();
    let added = 0;
    for (const lead of leads) {
      if (await db.collection('deals').findOne({ dealer_id: String(lead.dealer_id), deal_number: dealNumber(lead._id) }, { projection: { _id: 1 } })) continue;
      added += 1;
      if (added <= 40) console.log(`dealer ${lead.dealer_id} lead ${lead._id} (${lead.name || 'no name'}): ${[lead.vehicle_year, lead.vehicle_make, lead.vehicle_model].filter(Boolean).join(' ') || 'car from the Desk Log / unknown'}`);
      if (!opts.apply) continue;
      if (!tzOf.has(String(lead.dealer_id))) {
        const d = mongoose.isValidObjectId(String(lead.dealer_id)) ? await db.collection('users').findOne({ _id: new mongoose.Types.ObjectId(String(lead.dealer_id)) }, { projection: { 'dealer_account_information.time_zone': 1 } }) : null;
        tzOf.set(String(lead.dealer_id), d?.dealer_account_information?.time_zone || 'America/New_York');
      }
      await recordCrmSale({ leadId: lead._id, at: lead.statusChangedAt || lead.updatedAt || new Date(), tz: tzOf.get(String(lead.dealer_id)) });
    }
    console.log(`${added} sold-delivered lead(s) ${opts.apply ? 'added to' : 'would be added to'} their customer's vehicles (${leads.length} sold delivered)`);
  } catch (error) {
    console.error('BACKFILL_FAILED:', error?.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
