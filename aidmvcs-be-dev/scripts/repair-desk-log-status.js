#!/usr/bin/env node
import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';
import { parseArgs } from './dedupe-active-bookings.js';
import fs from 'node:fs';
import dotenv from 'dotenv';

function loadServerEnv() {
  for (const f of fs.readdirSync('.').filter((n) => n.startsWith('.env'))) dotenv.config({ path: f, override: false, quiet: true });
}
import { leadStatusForOutcome } from '../app/lib/deskLog/deskLog.js';
import { outcomeForLeadStatus } from '../app/lib/deskLog/sync.js';

const VISIT_STATUSES = ['Sold Pending', 'Sold Delivered', 'Unsold'];
const key = (o) => (o ? `${o.outcome}|${o.unsold_reason || ''}` : 'none');

function leadOutcome(lead) {
  if (lead.fe_lead_status === 'DND' && lead.unsold_reason === 'DND') return { outcome: 'UNSOLD', unsold_reason: 'DND' };
  return outcomeForLeadStatus(lead.fe_lead_status, lead.unsold_reason || null);
}

function visitTime(v) {
  const changes = (v.history || []).filter((h) => h.field === 'outcome' || h.field === 'unsold_reason').map((h) => new Date(h.at).getTime());
  return Math.max(v.outcome_at ? new Date(v.outcome_at).getTime() : 0, ...changes, 0);
}

export async function repairDeskLogStatus(db, { apply = false, dealerId = null, days = 90, logger = console, tellAi = null } = {}) {
  const since = new Date(Date.now() - days * 864e5);
  const visits = await db.collection('desklogentries').find({ is_deleted: { $ne: true }, checked_in_at: { $gte: since },
    ...(dealerId ? { dealer_id: String(dealerId) } : {}) }).sort({ checked_in_at: -1, _id: -1 }).toArray();
  const latest = new Map();
  for (const v of visits) if (v.lead_id && !latest.has(String(v.lead_id))) latest.set(String(v.lead_id), v);
  let changed = 0;
  for (const [leadId, visit] of latest) {
    const lead = await db.collection('leads').findOne({ _id: new mongoose.Types.ObjectId(leadId) },
      { projection: { dealer_id: 1, name: 1, fe_lead_status: 1, unsold_reason: 1, statusChangedAt: 1 } });
    if (!lead) continue;
    const fromLead = leadOutcome(lead);
    const fromVisit = visit.outcome ? { outcome: visit.outcome, unsold_reason: visit.unsold_reason || null } : null;
    if (!fromLead || key(fromLead) === key(fromVisit)) continue;
    const leadAt = lead.statusChangedAt ? new Date(lead.statusChangedAt).getTime() : 0;
    const leadWins = !fromVisit || leadAt >= visitTime(visit);
    changed += 1;
    logger.log(`dealer ${lead.dealer_id} lead ${leadId} (${lead.name || 'no name'}): lead ${key(fromLead)} vs Desk Log ${key(fromVisit)} -> ${leadWins ? 'Desk Log takes the lead status' : 'lead takes the Desk Log outcome'}`);
    if (!apply) continue;
    const at = new Date();
    if (leadWins) {
      await db.collection('desklogentries').updateOne({ _id: visit._id }, { $set: { outcome: fromLead.outcome, unsold_reason: fromLead.unsold_reason, outcome_at: at },
        $push: { history: { field: 'outcome', from: visit.outcome || null, to: fromLead.outcome, at, by: null, by_name: 'Status repair' } } });
      continue;
    }
    const change = leadStatusForOutcome(fromVisit.outcome, fromVisit.unsold_reason);
    if (!change) continue;
    const status = change.manager_outcome || change.status;
    await db.collection('leads').updateOne({ _id: lead._id }, { $set: { status, lead_status: status, fe_lead_status: status,
      unsold_reason: change.unsold_reason || null, statusChangedAt: at, status_source: 'staff',
      ...(change.manager_outcome ? { manager_outcome: change.manager_outcome, manager_outcome_at: at } : {}) } });
    await db.collection('activitylogs').insertOne({ at, dealer_id: String(lead.dealer_id), lead_id: lead._id, actor_type: 'system',
      actor_name: 'Status repair', action: 'status_changed', from: lead.fe_lead_status || null, to: status, detail: 'Matched to the Desk Log visit' });
    if (tellAi) await tellAi({ leadId, dealerId: String(lead.dealer_id), status: change.status, managerOutcome: change.manager_outcome || null,
      unsoldReason: change.unsold_reason || null }).catch(() => null);
  }
  logger.log(`${changed} lead(s) ${apply ? 'fixed' : 'would change'} (${latest.size} with a visit in ${days} days)`);
  return changed;
}

async function main() {
  loadServerEnv();
  const argv = process.argv.slice(2);
  const daysArg = argv.find((a) => a.startsWith('--days='));
  const opts = parseArgs(argv.filter((a) => !a.startsWith('--days=')));
  const days = daysArg ? Number(daysArg.slice(7)) : 90;
  if (opts.errors.length) { console.error(opts.errors.join('\n')); process.exitCode = 1; return; }
  try {
    await mongoose.connect(opts.uri, { autoIndex: false, serverSelectionTimeoutMS: 10000 });
    const { notifyAiOfStaffStatus } = await import('../app/lib/ai/aiStaff.js');
    console.log(`${opts.apply ? 'APPLY' : 'DRY RUN'} on ${mongoose.connection.name}${opts.dealerId ? `, dealer ${opts.dealerId}` : ''}, ${days} days`);
    await repairDeskLogStatus(mongoose.connection.db, { apply: opts.apply, dealerId: opts.dealerId, days, tellAi: notifyAiOfStaffStatus });
  } catch (error) {
    console.error('REPAIR_FAILED:', error?.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
