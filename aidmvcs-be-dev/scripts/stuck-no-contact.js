#!/usr/bin/env node
import fs from 'node:fs';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { approveCleanup, runNoContactSweep } from '../app/lib/stuckNoContact.js';
import { isLocalUri } from './normalize-legacy-statuses.js';

const USAGE = 'Usage: MONGODB_URI=... node scripts/stuck-no-contact.js [--csv <file>] [--apply --by "<name>"] [--allow-remote]';
const argValue = (args, name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const cell = (v) => { const t = v instanceof Date ? v.toISOString() : String(v ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };

dotenv.config({ path: '.env.local' });
dotenv.config();

async function main() {
  const args = process.argv.slice(2);
  const uri = argValue(args, '--uri') || process.env.MONGODB_URI;
  if (!uri) { console.error(USAGE); process.exitCode = 1; return; }
  if (!isLocalUri(uri) && !args.includes('--allow-remote')) { console.error('Refusing a non-local database. Add --allow-remote if you really mean it.'); process.exitCode = 1; return; }
  const apply = args.includes('--apply');
  const by = argValue(args, '--by');
  if (apply && !by) { console.error('--apply needs --by "<who approved the list>"'); process.exitCode = 1; return; }
  const csv = argValue(args, '--csv') || `stuck-no-contact-${new Date().toISOString().slice(0, 10)}${apply ? '-applied' : ''}.csv`;
  await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  try {
    if (apply) await approveCleanup(by);
    const rows = await runNoContactSweep({ apply, log: (l) => console.log(l) });
    const dealers = await mongoose.connection.db.collection('users').find({ _id: { $in: [...new Set(rows.map((r) => r.dealer_id))]
      .filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id)) } }).project({ name: 1 }).toArray();
    const names = new Map(dealers.map((d) => [String(d._id), d.name || String(d._id)]));
    const header = ['dealer', 'dealer_id', 'lead_id', 'customer', 'lead_status', 'stuck_reason', 'source', 'owner', 'since', 'result'];
    const lines = rows.map((r) => [names.get(r.dealer_id) || r.dealer_id, r.dealer_id, r.lead_id, r.name, r.status, r.reason, r.source,
      r.owner, r.since, r.result].map(cell).join(','));
    fs.writeFileSync(csv, [header.join(','), ...lines].join('\n') + '\n');
    const counts = new Map();
    for (const r of rows) {
      const key = `${names.get(r.dealer_id) || r.dealer_id}\t${r.result}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    console.log(apply ? 'APPLIED' : 'DRY RUN (nothing changed)');
    for (const [key, n] of [...counts].sort()) console.log(`${n}\t${key}`);
    console.log(`total ${rows.length}  csv ${csv}`);
  } catch (error) {
    console.error('stuck-no-contact failed:', error?.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) { await main(); process.exit(process.exitCode || 0); }
