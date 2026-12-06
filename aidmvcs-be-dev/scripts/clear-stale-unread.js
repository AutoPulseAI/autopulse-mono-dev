#!/usr/bin/env node
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './dedupe-active-bookings.js';
import { LEAD_FILE } from '../app/lib/unreadReply.js';

export async function clearStaleUnread(db, { apply = false, dealerId = null, days = 7, logger = console } = {}) {
  const base = { status: { $in: ['received', 'incoming'] }, read: { $ne: true }, ...(dealerId ? { dealer_id: String(dealerId) } : {}) };
  const leadFiles = { ...base, $or: [{ is_lead_email: true }, { mail_content: LEAD_FILE }] };
  const old = { ...base, timestamp: { $lt: new Date(Date.now() - days * 864e5) } };
  const emails = db.collection('emails');
  const byDealer = async (q) => (await emails.aggregate([{ $match: q }, { $group: { _id: '$dealer_id', n: { $sum: 1 } } }]).toArray())
    .map((r) => `${r._id}: ${r.n}`).join(', ') || 'none';
  logger.log(`lead files not marked seen: ${await emails.countDocuments(leadFiles)} (${await byDealer(leadFiles)})`);
  logger.log(`customer messages older than ${days} days not marked seen: ${await emails.countDocuments(old)} (${await byDealer(old)})`);
  const recent = { ...base, timestamp: { $gte: new Date(Date.now() - days * 864e5) }, is_lead_email: { $ne: true }, mail_content: { $not: LEAD_FILE } };
  logger.log(`real replies from the last ${days} days that keep their dot: ${await emails.countDocuments(recent)}`);
  if (!apply) return;
  const set = { $set: { read: true, read_at: new Date(), read_reason: 'clean-up 6 Dec 2026' } };
  const a = await emails.updateMany(leadFiles, set);
  const b = await emails.updateMany(old, set);
  logger.log(`marked seen: ${a.modifiedCount} lead files, ${b.modifiedCount} older messages`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.errors.length) { console.error(opts.errors.join('\n')); process.exitCode = 1; return; }
  const connection = mongoose.createConnection(opts.uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  try {
    await connection.asPromise();
    console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'} on ${connection.name}${opts.dealerId ? `, dealer ${opts.dealerId}` : ''}`);
    await clearStaleUnread(connection.db, { apply: opts.apply, dealerId: opts.dealerId });
  } catch (error) {
    console.error('CLEANUP_FAILED:', error?.message);
    process.exitCode = 1;
  } finally {
    await connection.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
