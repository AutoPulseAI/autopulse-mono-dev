import mongoose from 'mongoose';
import Lead from '../../models/Lead.js';
import Customer from '../../models/Customer.js';
import RawAdfPayload from '../../models/RawAdfPayload.js';
import { parseAdfLeadEmail } from '../adfLeadParser.js';
import { adfContactPlan, saveAdfContactExtras } from '../adfContactExtras.js';
import { RECENT_DAYS } from './recentOrphanLeads.js';

async function rawAdfFor(lead) {
  const ids = new Set([lead.sourcemail].filter(Boolean).map(String));
  const emails = await mongoose.connection.db.collection('emails').find({ lead_id: { $in: [lead._id, String(lead._id)] } },
    { projection: { message_id: 1 } }).sort({ timestamp: 1 }).limit(20).toArray();
  for (const e of emails) if (e.message_id) ids.add(String(e.message_id));
  if (!ids.size) return null;
  const rows = await RawAdfPayload.find({ dealer_id: String(lead.dealer_id), message_id: { $in: [...ids] } })
    .sort({ source: -1, createdAt: 1 }).lean();
  return rows[0]?.raw_xml || null;
}

export async function fillRecentAdfContacts({ apply = false, now = new Date(), days = RECENT_DAYS, dealerId = null, sample = 0 } = {}) {
  const result = { checked: 0, with_adf: 0, phones_added: 0, mobile_labels: 0, address_main: 0, address_extra: 0, nothing_new: 0, failed: 0, samples: [] };
  const leads = await Lead.find({ customer_id: { $ne: null }, createdAt: { $gte: new Date(now.getTime() - days * 864e5) },
    ...(dealerId ? { dealer_id: String(dealerId) } : {}) }).select('_id dealer_id customer_id phone sourcemail name createdAt').lean();
  for (const lead of leads) {
    result.checked += 1;
    try {
      const xml = await rawAdfFor(lead);
      if (!xml) continue;
      const adf = parseAdfLeadEmail(xml);
      if (!adf) continue;
      result.with_adf += 1;
      const customer = await Customer.findById(lead.customer_id).select('phones addresses removed_contacts').lean();
      if (!customer) continue;
      const input = { leadPhone: lead.phone, phones: adf.phones, address: adf.address };
      const plan = adfContactPlan(customer, input);
      result.phones_added += plan.phones.length;
      if (plan.labelMobile) result.mobile_labels += 1;
      if (plan.address) result[plan.address.is_primary ? 'address_main' : 'address_extra'] += 1;
      if (!plan.phones.length && !plan.labelMobile && !plan.address) { result.nothing_new += 1; continue; }
      if (result.samples.length < sample) {
        result.samples.push({ lead_id: String(lead._id), dealer_id: String(lead.dealer_id), name: lead.name || null,
          phones: plan.phones.map((p) => `${p.value} (${p.label})`).join(', '),
          address: plan.address ? `${[plan.address.line1, plan.address.city, plan.address.state, plan.address.zip].filter(Boolean).join(', ')}${plan.address.is_primary ? ' [main]' : ' [extra]'}` : '' });
      }
      if (apply) await saveAdfContactExtras({ customerId: lead.customer_id, ...input });
    } catch {
      result.failed += 1;
    }
  }
  return result;
}
