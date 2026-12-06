#!/usr/bin/env node
import mongoose from 'mongoose';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './dedupe-active-bookings.js';

const CLOSED = /closed|delivered|dnd|opted out|duplicate/i;
const s = (v) => (v ? String(v) : null);

export async function repairStaffAccounts(db, { apply = false, dealerId = null, assignUnowned = false, rebalance = false, serviceAdvisors = false, logger = console } = {}) {
  const dealers = await db.collection('users').find({ 'dealer_account_information.store_name': { $exists: true },
    ...(dealerId ? { _id: new mongoose.Types.ObjectId(String(dealerId)) } : {}) }, { projection: { _id: 1, name: 1 } }).toArray();
  for (const dealer of dealers) {
    const D = String(dealer._id);
    logger.log(`\n${dealer.name} (${D})`);
    const staff = await db.collection('users').find({ parent_id: { $in: [D, dealer._id] } }, { projection: { name: 1, email: 1, is_deleted: 1, login_disabled: 1 } }).toArray();
    const live = staff.filter((u) => !u.is_deleted && !u.login_disabled);
    const byEmail = new Map(live.map((u) => [String(u.email || '').toLowerCase(), u]));
    const nameKey = (v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const map = new Map();
    for (const u of staff.filter((x) => x.is_deleted)) {
      const email = String(u.email || '').replace(/^deleted-[0-9a-f]{24}-/i, '').toLowerCase();
      const sameName = live.filter((x) => nameKey(x.name) === nameKey(u.name));
      const to = byEmail.get(email) || (sameName.length === 1 ? sameName[0] : null);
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
    let moves = [];
    if (rebalance && members.length > 1) {
      const since = new Date(Date.now() - 7 * 864e5);
      const open = await db.collection('leads').find({ dealer_id: D, merged_into: { $in: [null] }, department: { $nin: ['service', 'parts'] },
        fe_lead_status: { $not: CLOSED }, assigned_to: { $in: members.map((m) => new mongoose.Types.ObjectId(m)) } },
      { projection: { assigned_to: 1, bdc_agent: 1, customer_id: 1 } }).toArray();
      const count = new Map(members.map((m) => [m, 0]));
      for (const l of open) count.set(String(l.assigned_to), (count.get(String(l.assigned_to)) || 0) + 1);
      const target = Math.ceil(open.length / members.length);
      const touched = new Set((await db.collection('emails').distinct('lead_id', { dealer_id: D, message_by: { $ne: null }, timestamp: { $gte: since },
        ai_generated: { $ne: true }, is_note: { $ne: true }, internal_use: { $ne: true }, status: { $nin: ['received', 'incoming'] },
        communication_type: { $in: ['sms', 'email', 'call'] }, lead_id: { $in: open.map((l) => l._id) } })).map(String));
      for (const t of await db.collection('ai_call_tasks').distinct('lead_id', { dealer_id: D, status: 'completed', closed_at: { $gte: since } })) touched.add(String(t));
      for (const l of open) {
        const from = String(l.assigned_to);
        if (count.get(from) <= target || touched.has(String(l._id))) continue;
        const to = [...count.entries()].filter(([, n]) => n < target).sort((a, b) => a[1] - b[1])[0]?.[0];
        if (!to) break;
        count.set(from, count.get(from) - 1); count.set(to, count.get(to) + 1);
        moves.push({ lead: l, from, to });
      }
      if (apply) {
        for (const m of moves) {
          const set = { assigned_to: new mongoose.Types.ObjectId(m.to) };
          if (!m.lead.bdc_agent || String(m.lead.bdc_agent) === m.from) set.bdc_agent = new mongoose.Types.ObjectId(m.to);
          await db.collection('leads').updateOne({ _id: m.lead._id }, { $set: set });
          await db.collection('ai_call_tasks').updateMany({ lead_id: String(m.lead._id), status: 'open', assigned_to: m.from }, { $set: { assigned_to: m.to, moved_from: m.from, moved_at: new Date(), moved_by: 'even out' } });
          await db.collection('activitylogs').insertOne({ at: new Date(), dealer_id: D, lead_id: m.lead._id, customer_id: m.lead.customer_id || null, actor_type: 'system',
            actor_name: 'Even out', action: 'lead_reassigned', from: name(m.from), to: name(m.to), from_id: new mongoose.Types.ObjectId(m.from), to_id: new mongoose.Types.ObjectId(m.to), detail: 'Leads spread evenly across the round robin' });
        }
      }
      const after = Object.fromEntries([...count.entries()].map(([k, n]) => [name(k), n]));
      logger.log(`  even out: ${moves.length} lead(s) ${apply ? 'moved' : 'would move'} (target ${target} each; leads a person texted, emailed or called in the last 7 days stay: ${touched.size}) -> ${JSON.stringify(after)}`);
    }
    if (serviceAdvisors) {
      const roles = await db.collection('roles').find({ entity_id: { $in: [D, dealer._id] }, job_role: { $in: ['service_advisor', 'service_manager'] } }, { projection: { job_role: 1 } }).toArray();
      const personal = await db.collection('roles').find({ base_role: { $in: roles.map((r) => r._id) } }, { projection: { base_role: 1 } }).toArray();
      const jobOf = new Map([...roles.map((r) => [String(r._id), r.job_role]), ...personal.map((p) => [String(p._id), roles.find((r) => String(r._id) === String(p.base_role))?.job_role])]);
      const people = await db.collection('users').find({ parent_id: { $in: [D, dealer._id] }, is_deleted: { $ne: true }, login_disabled: { $ne: true }, role: { $in: [...jobOf.keys()].map((x) => new mongoose.Types.ObjectId(x)) } }, { projection: { name: 1, role: 1 } }).toArray();
      const advisors = people.filter((p) => jobOf.get(String(p.role)) === 'service_advisor');
      const managers = people.filter((p) => jobOf.get(String(p.role)) === 'service_manager');
      logger.log(`  service rule: advisors ${advisors.map((a) => a.name).join(', ') || 'NONE'} | backup service managers ${managers.map((a) => a.name).join(', ') || 'NONE'}`);
      if (apply && advisors.length) {
        await db.collection('assignmentrules').updateOne({ dealer_id: D, method: 'round_robin', department: 'service', is_deleted: { $ne: true } },
          { $set: { members: advisors.map((a) => a._id), include_manager: true, updated_by_name: 'AutoPulse support' } });
      }
    }
    if (!leads && !tasks && !reminders && !unowned.length) continue;
    for (const [from, to] of map) logger.log(`  old account ${from} (${name(from)}) -> ${to ? `${name(to)} ${to}` : 'no live account with the same email'}`);
    logger.log(`  leads pointing at old accounts: ${leads} | open call tasks: ${tasks} | open reminders: ${reminders}`);
    logger.log(`  open sales leads with no owner or owned by the dealer account: ${unowned.length}${assignUnowned ? ` -> ${given} ${apply ? 'given' : 'would be given'} to the round robin (${members.map(name).join(', ') || 'nobody in the rule'})` : ' (add --assign-unowned to give them to the round robin)'}`);
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const flags = ['--assign-unowned', '--rebalance', '--service-advisors'];
  const opts = parseArgs(argv.filter((a) => !flags.includes(a)));
  if (opts.errors.length) { console.error(opts.errors.join('\n')); process.exitCode = 1; return; }
  const connection = mongoose.createConnection(opts.uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
  try {
    await connection.asPromise();
    console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'} on ${connection.name}${opts.dealerId ? `, dealer ${opts.dealerId}` : ''}`);
    await repairStaffAccounts(connection.db, { apply: opts.apply, dealerId: opts.dealerId, assignUnowned: argv.includes('--assign-unowned'),
      rebalance: argv.includes('--rebalance'), serviceAdvisors: argv.includes('--service-advisors') });
  } catch (error) {
    console.error('REPAIR_FAILED:', error?.message);
    process.exitCode = 1;
  } finally {
    await connection.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
