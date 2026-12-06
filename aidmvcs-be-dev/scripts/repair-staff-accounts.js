#!/usr/bin/env node
import mongoose from 'mongoose';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './dedupe-active-bookings.js';

const CLOSED = /closed|delivered|dnd|opted out/i;
const s = (v) => (v ? String(v) : null);

export async function repairStaffAccounts(db, { apply = false, dealerId = null, assignUnowned = false, logger = console } = {}) {
  const dealers = await db.collection('users').find({ 'dealer_account_information.store_name': { $exists: true },
    ...(dealerId ? { _id: new mongoose.Types.ObjectId(String(dealerId)) } : {}) }, { projection: { _id: 1, name: 1 } }).toArray();
  for (const dealer of dealers) {
    const D = String(dealer._id);
    const staff = await db.collection('users').find({ parent_id: { $in: [D, dealer._id] } }, { projection: { name: 1, email: 1, is_deleted: 1, login_disabled: 1 } }).toArray();
    const live = staff.filter((u) => !u.is_deleted && !u.login_disabled);
    const byEmail = new Map(live.map((u) => [String(u.email || '').toLowerCase(), u]));
    const map = new Map();
    for (const u of staff.filter((x) => x.is_deleted)) {
      const email = String(u.email || '').replace(/^deleted-[0-9a-f]{24}-/i, '').toLowerCase();
      const to = byEmail.get(email);
      map.set(String(u._id), to ? String(to._id) : null);
    }
    const name = (id) => staff.find((u) => String(u._id) === String(id))?.name || 'nobody';
    const ids = [...map.keys()];
    const oids = ids.map((x) => new mongoose.Types.ObjectId(x));
    const fields = ['assigned_to', 'bdc_agent', 'salesperson', 'manager', 'fi_manager'];
    let leads = 0;
    if (ids.length) {
      const rows = await db.collection('leads').find({ dealer_id: D, $or: fields.map((f) => ({ [f]: { $in: oids } })) },
        { projection: Object.fromEntries(fields.map((f) => [f, 1])) }).toArray();
      for (const l of rows) {
        const set = {}; const unset = {};
        for (const f of fields) if (l[f] && map.has(String(l[f]))) { const to = map.get(String(l[f])); if (to) set[f] = new mongoose.Types.ObjectId(to); else unset[f] = 1; }
        leads += 1;
        if (apply) await db.collection('leads').updateOne({ _id: l._id }, { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) });
      }
    }
    let tasks = 0;
    for (const [from, to] of map) {
      const q = { dealer_id: D, status: 'open', assigned_to: from };
      const n = await db.collection('ai_call_tasks').countDocuments(q);
      if (!n) continue;
      tasks += n;
      if (apply) await db.collection('ai_call_tasks').updateMany(q, { $set: { assigned_to: to, moved_from: from, moved_at: new Date(), moved_by: 'staff account repair' } });
    }
    let reminders = 0;
    if (oids.length) {
      reminders = await db.collection('leadreminders').countDocuments({ dealer_id: D, done_at: null, assigned_to: { $in: oids } });
      if (apply) for (const [from, to] of map) await db.collection('leadreminders').updateMany({ dealer_id: D, done_at: null, assigned_to: new mongoose.Types.ObjectId(from) }, { $set: { assigned_to: to ? new mongoose.Types.ObjectId(to) : null } });
    }
    const rule = await db.collection('assignmentrules').findOne({ dealer_id: D, method: 'round_robin', department: 'sales', active: { $ne: false }, is_deleted: { $ne: true } });
    const members = (rule?.members || []).map(String).filter((m) => live.some((u) => String(u._id) === m));
    const unownedQ = { dealer_id: D, merged_into: { $in: [null] }, department: { $nin: ['service', 'parts'] }, fe_lead_status: { $not: CLOSED },
      $or: [{ assigned_to: null }, { assigned_to: { $exists: false } }, { assigned_to: dealer._id }, { assigned_to: D }] };
    const unowned = await db.collection('leads').find(unownedQ, { projection: { _id: 1 } }).toArray();
    let given = 0;
    if (assignUnowned && members.length && unowned.length) {
      for (const l of unowned) {
        const pick = members[parseInt(crypto.createHash('md5').update(String(l._id)).digest('hex').slice(0, 8), 16) % members.length];
        given += 1;
        if (apply) await db.collection('leads').updateOne({ _id: l._id }, { $set: { assigned_to: new mongoose.Types.ObjectId(pick), bdc_agent: new mongoose.Types.ObjectId(pick) } });
      }
    }
    if (!leads && !tasks && !reminders && !unowned.length) continue;
    logger.log(`\n${dealer.name} (${D})`);
    for (const [from, to] of map) logger.log(`  old account ${from} (${name(from)}) -> ${to ? `${name(to)} ${to}` : 'no live account with the same email'}`);
    logger.log(`  leads pointing at old accounts: ${leads} | open call tasks: ${tasks} | open reminders: ${reminders}`);
    logger.log(`  open sales leads with no owner or owned by the dealer account: ${unowned.length}${assignUnowned ? ` -> ${given} ${apply ? 'given' : 'would be given'} to the round robin (${members.map(name).join(', ') || 'nobody in the rule'})` : ' (add --assign-unowned to give them to the round robin)'}`);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const assignUnowned = argv.includes('--assign-unowned');
  const opts = parseArgs(argv.filter((a) => a !== '--assign-unowned'));
  if (opts.errors.length) { console.error(opts.errors.join('\n')); process.exitCode = 1; return; }
  const connection = mongoose.createConnection(opts.uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  try {
    await connection.asPromise();
    console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'} on ${connection.name}${opts.dealerId ? `, dealer ${opts.dealerId}` : ''}`);
    await repairStaffAccounts(connection.db, { apply: opts.apply, dealerId: opts.dealerId, assignUnowned });
  } catch (error) {
    console.error('REPAIR_FAILED:', error?.message);
    process.exitCode = 1;
  } finally {
    await connection.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
