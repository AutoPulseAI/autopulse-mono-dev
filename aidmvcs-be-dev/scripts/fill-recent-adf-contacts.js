#!/usr/bin/env node
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './dedupe-active-bookings.js';
import { RECENT_DAYS } from '../app/lib/repairs/recentOrphanLeads.js';
import { fillRecentAdfContacts } from '../app/lib/repairs/recentAdfContacts.js';

const USAGE = 'Usage: node scripts/fill-recent-adf-contacts.js --uri="$URI" --allow-remote [--dealer=<id>] [--apply]';

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.errors.length) { console.error(opts.errors.join('\n')); console.error(USAGE); process.exitCode = 1; return; }
  try {
    await mongoose.connect(opts.uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
    console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'}: ADF address and extra phones for leads from the last ${RECENT_DAYS} days${opts.dealerId ? `, dealer ${opts.dealerId}` : ''}`);
    const { samples, ...result } = await fillRecentAdfContacts({ apply: opts.apply, dealerId: opts.dealerId, sample: 25 });
    console.log(JSON.stringify(result, null, 2));
    for (const s of samples) console.log(s.dealer_id, s.lead_id, '|', s.name || '-', '|', s.phones || '-', '|', s.address || '-');
  } catch (error) {
    console.error('FILL_FAILED:', error?.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
