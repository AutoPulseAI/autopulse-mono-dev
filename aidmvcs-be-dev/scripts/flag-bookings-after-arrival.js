#!/usr/bin/env node
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './dedupe-active-bookings.js';
import moment from 'moment-timezone';

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.errors.length) { console.error(opts.errors.join('\n')); process.exitCode = 1; return; }
  const connection = mongoose.createConnection(opts.uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  try {
    await connection.asPromise();
    const db = connection.db;
    console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'} on ${connection.name}${opts.dealerId ? `, dealer ${opts.dealerId}` : ''}`);
    const visits = await db.collection('desklogentries').find({ is_deleted: { $ne: true }, ...(opts.dealerId ? { dealer_id: String(opts.dealerId) } : {}) },
      { projection: { lead_id: 1, checked_in_at: 1 } }).toArray();
    let flagged = 0;
    const zones = new Map();
    const zoneOf = async (dealerId) => {
      if (!zones.has(String(dealerId))) {
        const d = mongoose.isValidObjectId(String(dealerId)) ? await db.collection('users').findOne({ _id: new mongoose.Types.ObjectId(String(dealerId)) }, { projection: { 'dealer_account_information.time_zone': 1 } }) : null;
        zones.set(String(dealerId), d?.dealer_account_information?.time_zone || 'America/New_York');
      }
      return zones.get(String(dealerId));
    };
    for (const v of visits) {
      if (!v.lead_id || !v.checked_in_at) continue;
      const q = { lead_id: String(v.lead_id), booked_after_arrival: { $exists: false },
        createdAt: { $gte: v.checked_in_at, $lte: new Date(new Date(v.checked_in_at).getTime() + 12 * 3600e3) } };
      const rows = await db.collection('bookings').find(q, { projection: { customerName: 1, createdAt: 1, dealer_id: 1, bookingDate: 1 } }).toArray();
      for (const b of rows) {
        const tz = await zoneOf(b.dealer_id);
        if (!b.bookingDate || moment(b.bookingDate).tz(tz).format('YYYY-MM-DD') !== moment(v.checked_in_at).tz(tz).format('YYYY-MM-DD')) {
          console.log(`kept: booking ${b._id} (${b.customerName || 'no name'}) is for ${b.bookingDate ? moment(b.bookingDate).tz(tz).format('MMM D') : 'no date'}, a later visit`);
          continue;
        }
        flagged += 1;
        if (flagged <= 30) console.log(`dealer ${b.dealer_id}: booking ${b._id} (${b.customerName || 'no name'}) for the same day, made ${moment(b.createdAt).tz(tz).format('MMM D h:mm A')} after the check-in at ${moment(v.checked_in_at).tz(tz).format('h:mm A')}`);
        if (opts.apply) await db.collection('bookings').updateOne({ _id: b._id }, { $set: { booked_after_arrival: v.checked_in_at } });
      }
    }
    console.log(`${flagged} appointment(s) booked after the customer arrived ${opts.apply ? 'flagged' : 'would be flagged'}: no show credit`);
  } catch (error) {
    console.error('FAILED:', error?.message);
    process.exitCode = 1;
  } finally {
    await connection.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
