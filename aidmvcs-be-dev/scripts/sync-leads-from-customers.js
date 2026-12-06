#!/usr/bin/env node
import mongoose from 'mongoose';
import fs from 'node:fs';
import dotenv from 'dotenv';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './dedupe-active-bookings.js';

const primary = (list) => (list || []).find((x) => x?.is_primary && !x?.is_deleted)?.value || (list || []).find((x) => !x?.is_deleted)?.value || null;

async function main() {
  for (const f of fs.readdirSync('.').filter((n) => n.startsWith('.env'))) dotenv.config({ path: f, override: false, quiet: true });
  const opts = parseArgs(process.argv.slice(2));
  if (opts.errors.length) { console.error(opts.errors.join('\n')); process.exitCode = 1; return; }
  try {
    await mongoose.connect(opts.uri, { autoIndex: false, serverSelectionTimeoutMS: 10000 });
    const { syncLeadsFromCustomer } = await import('../app/lib/customerSync.js');
    const db = mongoose.connection.db;
    console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'} on ${db.databaseName}${opts.dealerId ? `, dealer ${opts.dealerId}` : ''}`);
    const leads = await db.collection('leads').find({ customer_id: { $ne: null }, merged_into: { $in: [null] }, ...(opts.dealerId ? { dealer_id: String(opts.dealerId) } : {}) },
      { projection: { customer_id: 1, name: 1, phone: 1, email: 1 } }).toArray();
    const byCustomer = new Map();
    for (const l of leads) (byCustomer.get(String(l.customer_id)) || byCustomer.set(String(l.customer_id), []).get(String(l.customer_id))).push(l);
    let customers = 0, differ = 0, shown = 0;
    const fields = { name: 0, phone: 0, email: 0 };
    for (const [cid, list] of byCustomer) {
      if (!mongoose.isValidObjectId(cid)) continue;
      const c = await db.collection('customers').findOne({ _id: new mongoose.Types.ObjectId(cid) }, { projection: { name: 1, phones: 1, emails: 1, merged_into: 1 } });
      if (!c || c.merged_into) continue;
      const want = { name: c.name || null, phone: primary(c.phones), email: primary(c.emails) };
      const off = list.filter((l) => Object.entries(want).some(([k, v]) => v && String(l[k] || '') !== String(v)));
      if (!off.length) continue;
      customers += 1; differ += off.length;
      for (const l of off) for (const [k, v] of Object.entries(want)) if (v && String(l[k] || '') !== String(v)) fields[k] += 1;
      if (shown < 25) { shown += 1; const l = off[0]; console.log(`customer ${cid} "${c.name}": lead ${l._id} has ${['name', 'phone', 'email'].filter((k) => want[k] && String(l[k] || '') !== String(want[k])).map((k) => `${k} "${l[k] || ''}" -> "${want[k]}"`).join(', ')}`); }
      if (opts.apply) await syncLeadsFromCustomer(cid);
    }
    console.log(`${differ} lead(s) of ${customers} customer(s) ${opts.apply ? 'now match' : 'differ from'} their customer profile (name ${fields.name}, phone ${fields.phone}, email ${fields.email})`);
  } catch (error) {
    console.error('FAILED:', error?.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
