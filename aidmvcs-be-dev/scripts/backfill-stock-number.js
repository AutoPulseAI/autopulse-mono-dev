#!/usr/bin/env node
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { STOCK_FIELDS, stockOf } from '../app/lib/stockNumber.js';
import { isLocalUri } from './normalize-legacy-statuses.js';

const EMPTY = [{ stockNumber: { $exists: false } }, { stockNumber: null }, { stockNumber: '' }];

export async function backfillStockNumber(db, { apply = false, dealerId = null, log = () => {} } = {}) {
  const vehicles = db.collection('vehicles');
  const filter = { $and: [{ $or: EMPTY }, { $or: STOCK_FIELDS.slice(1).map((f) => ({ [f]: { $nin: [null, ''] } })) }],
    ...(dealerId ? { dealerId: String(dealerId) } : {}) };
  const projection = Object.fromEntries([...STOCK_FIELDS, 'dealerId'].map((f) => [f, 1]));
  const out = { cars: 0, updated: 0, changed_meanwhile: 0, by_dealer: {} };
  for await (const car of vehicles.find(filter, { projection })) {
    const stock = stockOf(car);
    if (!stock) continue;
    out.cars += 1;
    out.by_dealer[car.dealerId] = (out.by_dealer[car.dealerId] || 0) + 1;
    if (!apply) continue;
    const res = await vehicles.updateOne({ _id: car._id, $or: EMPTY }, { $set: { stockNumber: stock } });
    if (res.modifiedCount) out.updated += 1; else out.changed_meanwhile += 1;
  }
  const names = await db.collection('users').find({ _id: { $in: Object.keys(out.by_dealer)
    .filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id)) } },
  { projection: { name: 1 } }).toArray();
  const nameOf = new Map(names.map((u) => [String(u._id), u.name]));
  log(`${apply ? 'APPLY' : 'DRY RUN'}${dealerId ? ` (dealer ${dealerId})` : ''}: ${out.cars} car(s) have a stock number under another name`);
  for (const [id, n] of Object.entries(out.by_dealer).sort((a, b) => b[1] - a[1])) log(`  ${nameOf.get(id) || id}: ${n}`);
  log(apply ? `${out.updated} car(s) updated; ${out.changed_meanwhile} changed meanwhile and left alone.`
    : 'Nothing written. Add --apply to copy them into stockNumber.');
  return out;
}

function argValue(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
}

async function main() {
  const args = process.argv.slice(2);
  const known = new Set(['--apply', '--allow-remote', '--uri', '--dealer']);
  const bad = args.filter((a, i) => a.startsWith('--') && !known.has(a)
    || (!a.startsWith('--') && !['--uri', '--dealer'].includes(args[i - 1])));
  const uri = argValue(args, '--uri') || process.env.MONGODB_URI;
  if (bad.length || !uri) {
    console.error('Usage: MONGODB_URI=... node scripts/backfill-stock-number.js [--apply] [--dealer <id>] [--uri <uri>] [--allow-remote]');
    process.exitCode = 1;
    return;
  }
  if (!isLocalUri(uri) && !args.includes('--allow-remote')) {
    console.error('Refusing a non-local database. Add --allow-remote if you really mean it.');
    process.exitCode = 1;
    return;
  }
  const connection = mongoose.createConnection(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  try {
    await connection.asPromise();
    await backfillStockNumber(connection.db, { apply: args.includes('--apply'), dealerId: argValue(args, '--dealer'),
      log: (line) => console.log(line) });
  } catch (error) {
    console.error('backfill-stock-number failed:', error?.message);
    process.exitCode = 1;
  } finally {
    await connection.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
