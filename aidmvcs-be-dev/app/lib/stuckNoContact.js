import mongoose from 'mongoose';
import Lead from '../models/Lead.js';
import Customer from '../models/Customer.js';
import Email from '../models/Email.js';
import Booking from '../models/Booking.js';
import { AiConfigItem, AiConfigVersion } from '../models/AiConfig.js';
import { openStatusFilter, workOutStuck } from './actionQueues.js';
import { markLeadClosedFromAi } from './ai/aiDnd.js';
import { notifyAiOfAiClosing } from './ai/aiStaff.js';
import { clearPendingJobs } from './followupService.js';
import { cancelAllRemindersForLead } from './appointmentReminderService.js';
import { logActivity } from './activityLog.js';

export const RULE_KEY = 'close_stuck_no_contact';
export const REASON = 'No phone or email';
export const MIN_AGE_MS = 24 * 3600e3;
export const CHECK_EVERY_MS = 3600e3;
export const OK_ID = 'stuck_no_contact_ok';

const DAY = 86400000;
const WINDOW_DAYS = 90;
const ALL_OPEN = 1000000;
const PLACEHOLDER_WORDS = new Set(['', 'na', 'n/a', 'none', 'null', 'undefined', 'unknown', 'no', 'nil', '-', '--',
  'noemail', 'no-email', 'no email', 'nophone', 'no phone', 'no-phone', '0']);
const PLACEHOLDER_EMAIL_LOCAL = new Set(['noemail', 'no-email', 'no_email', 'none', 'na', 'n/a', 'noreply', 'no-reply',
  'donotreply', 'do-not-reply', 'nomail', 'null', 'unknown']);

export function hasPhone(value) {
  if (value === null || value === undefined) return false;
  const text = String(value).trim().toLowerCase();
  if (PLACEHOLDER_WORDS.has(text)) return false;
  const digits = text.replace(/\D/g, '');
  if (!digits) return false;
  return !/^(\d)\1*$/.test(digits);
}

export function hasEmail(value) {
  if (value === null || value === undefined) return false;
  const text = String(value).trim().toLowerCase();
  if (PLACEHOLDER_WORDS.has(text)) return false;
  const at = text.indexOf('@');
  if (at < 0) return true;
  return !PLACEHOLDER_EMAIL_LOCAL.has(text.slice(0, at));
}

export function noContact(lead, customer) {
  if (hasPhone(lead?.phone) || hasEmail(lead?.email)) return false;
  if (!customer) return true;
  if ((customer.phones || []).some((p) => hasPhone(p?.value))) return false;
  if ((customer.emails || []).some((e) => hasEmail(e?.value))) return false;
  return true;
}

export async function ruleOn() {
  try {
    const item = await AiConfigItem.findOne({ type: 'compliance', key: 'conversation_rules', dealer_id: null,
      deleted: { $ne: true } }).lean();
    const version = item?.published_version
      ? await AiConfigVersion.findOne({ item_id: item._id, version: item.published_version }).lean() : null;
    const value = version?.content?.[RULE_KEY];
    return typeof value === 'boolean' ? value : true;
  } catch {
    return false;
  }
}

export async function cleanupApproved() {
  const row = await mongoose.connection.db.collection('crm_repairs').findOne({ _id: OK_ID });
  return !!row?.ok_at;
}

export async function approveCleanup(by) {
  await mongoose.connection.db.collection('crm_repairs').updateOne({ _id: OK_ID },
    { $set: { ok_at: new Date(), ok_by: by || null } }, { upsert: true });
}

export async function dealersWithOpenLeads(now = new Date()) {
  const ids = await Lead.distinct('dealer_id', { merged_into: { $in: [null] }, fe_lead_status: openStatusFilter,
    createdAt: { $gte: new Date(now - WINDOW_DAYS * DAY) } });
  return ids.filter(Boolean).map(String);
}

export async function findNoContactStuck(dealerId, now = new Date()) {
  const { rows } = await workOutStuck(String(dealerId), now, ALL_OPEN);
  const old = rows.filter((r) => now - new Date(r.since) >= MIN_AGE_MS);
  if (!old.length) return [];
  const leads = await Lead.find({ _id: { $in: old.map((r) => r.lead_id) } }).select('phone email customer_id').lean();
  const byLead = new Map(leads.map((l) => [String(l._id), l]));
  const customerIds = leads.map((l) => l.customer_id).filter(Boolean);
  const customers = customerIds.length
    ? await Customer.find({ _id: { $in: customerIds } }).select('phones emails').lean() : [];
  const byCustomer = new Map(customers.map((c) => [String(c._id), c]));
  return old.filter((r) => {
    const lead = byLead.get(r.lead_id);
    if (!lead) return false;
    return noContact(lead, lead.customer_id ? byCustomer.get(String(lead.customer_id)) : null);
  });
}

export async function closeLead(dealerId, row) {
  const result = await markLeadClosedFromAi({ dealer_id: String(dealerId), lead_id: row.lead_id, status: 'Closed - Lost',
    reason: REASON }, { Lead, Email, Booking, clearPendingJobs, cancelAllRemindersForLead, logActivity });
  if (result.updated) {
    await notifyAiOfAiClosing({ leadId: row.lead_id, dealerId: String(dealerId), reason: REASON }).catch(() => null);
  }
  return result;
}

export async function runNoContactSweep({ apply = false, now = new Date(), dealerIds = null, log = () => {} } = {}) {
  const dealers = dealerIds || await dealersWithOpenLeads(now);
  const out = [];
  for (const dealerId of dealers) {
    const rows = await findNoContactStuck(dealerId, now).catch((error) => {
      log(`[stuck-no-contact] dealer ${dealerId} failed: ${error?.message}`);
      return [];
    });
    for (const row of rows) {
      const entry = { dealer_id: dealerId, lead_id: row.lead_id, name: row.name, status: row.status, reason: row.reason,
        source: row.source, owner: row.owner, since: row.since, result: 'would_close' };
      if (apply) {
        const result = await closeLead(dealerId, row).catch((error) => ({ updated: false, reason: error?.message }));
        entry.result = result.updated ? 'closed' : `kept: ${result.reason || 'not found'}`;
      }
      out.push(entry);
    }
  }
  return out;
}

export async function hourlyNoContactCheck({ now = new Date(), log = console.log } = {}) {
  if (!(await cleanupApproved())) return { skipped: 'waiting for the cleanup OK' };
  if (!(await ruleOn())) return { skipped: 'off in AI Studio' };
  const rows = await runNoContactSweep({ apply: true, now, log });
  const closed = rows.filter((r) => r.result === 'closed').length;
  if (rows.length) log(`[stuck-no-contact] closed ${closed} of ${rows.length}`);
  return { closed, checked: rows.length };
}
