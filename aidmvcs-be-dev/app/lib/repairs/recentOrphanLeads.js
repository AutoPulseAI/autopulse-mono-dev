import Lead from '../../models/Lead.js';
import { findContactMatches, linkCustomerToLead, normalizeEmail, normalizePhone } from '../customerResolver.js';

export const RECENT_DAYS = 7;
export const CUSTOMER_LINK_QUEUE = 'customerLinkQueue';
export const CUSTOMER_LINK_JOB = 'link-recent-orphan-leads';
export const CUSTOMER_LINK_PATTERN = '0 8 * * *';

export function recentOrphanQuery({ now = new Date(), days = RECENT_DAYS, dealerId = null } = {}) {
  return { customer_id: null, merged_into: { $in: [null] }, is_deleted: { $ne: true },
    createdAt: { $gte: new Date(now.getTime() - days * 864e5) }, ...(dealerId ? { dealer_id: String(dealerId) } : {}) };
}

async function plannedOutcome(lead) {
  const email = normalizeEmail(lead.email);
  const phone = normalizePhone(lead.phone);
  if (!email && !phone) return 'new_no_contact';
  const { emailCustomer, phoneCustomer } = await findContactMatches(lead.dealer_id, email, phone);
  if (emailCustomer && phoneCustomer && String(emailCustomer._id) !== String(phoneCustomer._id)) return 'conflict_phone_customer';
  return emailCustomer || phoneCustomer ? 'existing' : 'new';
}

export async function linkRecentOrphanLeads({ apply = false, now = new Date(), days = RECENT_DAYS, dealerId = null, sample = 0, logger = console } = {}) {
  const result = { checked: 0, new: 0, new_no_contact: 0, existing: 0, conflict_phone_customer: 0, linked: 0, failed: 0, samples: [] };
  const rows = await Lead.find(recentOrphanQuery({ now, days, dealerId })).select('_id').sort({ createdAt: 1 }).lean();
  for (const row of rows) {
    const lead = await Lead.findById(row._id);
    if (!lead || lead.customer_id) continue;
    result.checked += 1;
    const outcome = await plannedOutcome(lead);
    result[outcome] += 1;
    if (result.samples.length < sample) {
      result.samples.push({ lead_id: String(lead._id), dealer_id: String(lead.dealer_id), created: lead.createdAt,
        name: lead.name || null, phone: lead.phone || null, email: lead.email || null, outcome });
    }
    if (!apply) continue;
    const done = await linkCustomerToLead(lead, { quiet: true }).catch((error) => { logger.error('[customer-link]', String(lead._id), error?.message); return null; });
    if (done?.customerId) result.linked += 1; else result.failed += 1;
  }
  return result;
}
