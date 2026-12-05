import Customer from '../models/Customer.js';
import { normalizePhone } from './customerResolver.js';
import { liveAddresses } from './customerAddresses.js';

const ADDRESS_LABELS = ['home', 'work', 'billing', 'other'];
const key = (a) => [a?.line1, a?.zip || a?.city].map((v) => String(v || '').trim().toLowerCase().replace(/\s+/g, ' ')).join('|');

export function adfContactPlan(customer, { leadPhone, phones = [], address = null } = {}) {
  const plan = { phones: [], labelMobile: null, address: null };
  const onFile = new Set((customer?.phones || []).map((p) => normalizePhone(p.value)));
  const removed = new Set((customer?.removed_contacts || []).filter((r) => r.kind === 'phone').map((r) => normalizePhone(r.value)));
  const main = normalizePhone(leadPhone || '');
  for (const p of phones) {
    const value = normalizePhone(p.value || '');
    if (!value || value.length !== 10) continue;
    const label = p.type === 'cellphone' ? 'mobile' : 'other';
    if (value === main) {
      const entry = (customer?.phones || []).find((x) => normalizePhone(x.value) === value);
      if (label === 'mobile' && entry && !entry.label) plan.labelMobile = entry.value;
      continue;
    }
    if (onFile.has(value) || removed.has(value) || plan.phones.some((x) => x.value === value)) continue;
    plan.phones.push({ value, label });
  }
  if (address?.line1 && address?.city) {
    const all = customer?.addresses || [];
    if (!all.some((a) => key(a) === key(address))) {
      const label = ADDRESS_LABELS.includes(address.type) ? address.type : 'home';
      plan.address = { line1: address.line1, line2: address.line2 || '', city: address.city, state: address.state || '',
        zip: address.zip || '', label, is_primary: !liveAddresses(customer).length };
    }
  }
  return plan;
}

export async function saveAdfContactExtras({ customerId, leadPhone, phones, address, source = 'adf' }) {
  if (!customerId) return null;
  const customer = await Customer.findById(customerId).select('phones addresses removed_contacts').lean();
  if (!customer) return null;
  const plan = adfContactPlan(customer, { leadPhone, phones, address });
  const now = new Date();
  for (const p of plan.phones) {
    await Customer.updateOne({ _id: customerId, 'phones.value': { $ne: p.value } },
      { $push: { phones: { value: p.value, label: p.label, is_primary: false, source, added_at: now } } });
  }
  if (plan.labelMobile) {
    await Customer.updateOne({ _id: customerId, phones: { $elemMatch: { value: plan.labelMobile, label: { $in: [null] } } } },
      { $set: { 'phones.$.label': 'mobile' } });
  }
  if (plan.address) {
    if (plan.address.is_primary) {
      await Customer.updateOne({ _id: customerId, addresses: { $not: { $elemMatch: { is_deleted: { $ne: true } } } } },
        { $push: { addresses: { ...plan.address, added_at: now } } });
    } else {
      await Customer.updateOne({ _id: customerId }, { $push: { addresses: { ...plan.address, is_primary: false, added_at: now } } });
    }
  }
  return plan;
}
