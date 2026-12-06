#!/usr/bin/env node
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './dedupe-active-bookings.js';

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.errors.length) { console.error(opts.errors.join('\n')); process.exitCode = 1; return; }
  const connection = mongoose.createConnection(opts.uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  try {
    await connection.asPromise();
    const db = connection.db;
    console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'} on ${connection.name}${opts.dealerId ? `, dealer ${opts.dealerId}` : ''}`);
    const moves = await db.collection('activitylogs').find({ action: 'lead_reassigned', actor_name: 'Even out',
      ...(opts.dealerId ? { dealer_id: String(opts.dealerId) } : {}) }).sort({ at: -1 }).toArray();
    const seen = new Set();
    let back = 0, skipped = 0;
    const perPerson = new Map();
    for (const m of moves) {
      if (!m.lead_id || seen.has(String(m.lead_id))) continue;
      seen.add(String(m.lead_id));
      const lead = await db.collection('leads').findOne({ _id: m.lead_id }, { projection: { assigned_to: 1, bdc_agent: 1, name: 1, dealer_id: 1, customer_id: 1 } });
      if (!lead || String(lead.assigned_to || '') !== String(m.to_id || '')) { skipped += 1; continue; }
      back += 1;
      perPerson.set(m.from || 'someone', (perPerson.get(m.from || 'someone') || 0) + 1);
      if (!opts.apply) continue;
      const set = { assigned_to: m.from_id };
      if (String(lead.bdc_agent || '') === String(m.to_id)) set.bdc_agent = m.from_id;
      await db.collection('leads').updateOne({ _id: lead._id }, { $set: set });
      await db.collection('ai_call_tasks').updateMany({ lead_id: String(lead._id), status: 'open', assigned_to: String(m.to_id) },
        { $set: { assigned_to: String(m.from_id), moved_from: String(m.to_id), moved_at: new Date(), moved_by: 'even out undone' } });
      await db.collection('activitylogs').insertOne({ at: new Date(), dealer_id: String(lead.dealer_id), lead_id: lead._id, customer_id: lead.customer_id || null,
        actor_type: 'system', actor_name: 'Even out undone', action: 'lead_reassigned', from: m.to, to: m.from, from_id: m.to_id, to_id: m.from_id,
        detail: 'Back to the person assigned before (eLeads)' });
    }
    console.log(`${back} lead(s) ${opts.apply ? 'returned' : 'would return'} to their earlier person; ${skipped} skipped (changed since)`);
    console.log('by person:', [...perPerson.entries()].map(([k, n]) => `${k} ${n}`).join(', '));
  } catch (error) {
    console.error('FAILED:', error?.message);
    process.exitCode = 1;
  } finally {
    await connection.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
