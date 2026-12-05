#!/usr/bin/env node
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './dedupe-active-bookings.js';
import { RECENT_DAYS, linkRecentOrphanLeads } from '../app/lib/repairs/recentOrphanLeads.js';

const USAGE = 'Usage: node scripts/link-recent-orphan-leads.js --uri="$URI" --allow-remote [--dealer=<id>] [--apply]';

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.errors.length) { console.error(opts.errors.join('\n')); console.error(USAGE); process.exitCode = 1; return; }
  try {
    await mongoose.connect(opts.uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
    console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'}: leads from the last ${RECENT_DAYS} days with no customer profile${opts.dealerId ? `, dealer ${opts.dealerId}` : ''}`);
    const { samples, ...result } = await linkRecentOrphanLeads({ apply: opts.apply, dealerId: opts.dealerId, sample: 25 });
    console.log(JSON.stringify(result, null, 2));
    for (const s of samples) console.log(s.created?.toISOString?.().slice(0, 16), s.dealer_id, s.lead_id, s.outcome, '|', s.name || '-', '|', s.phone || '-', '|', s.email || '-');
  } catch (error) {
    console.error('LINK_FAILED:', error?.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
