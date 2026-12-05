import mongoose from 'mongoose';
import FormDetails from '../../models/FormDetails.js';
import { SOURCES, cityStateZip, phoneText } from './sources.js';

const PERSON = /^(customer|co_buyer)\./;
const EDITABLE = /^(customer|co_buyer|vehicle|deal|trade)\./;
const enc = (k) => k.replace(/\./g, '__');
const dec = (values) => Object.fromEntries(Object.entries(values || {}).map(([k, v]) => [k.replace(/__/g, '.'), v]));
const id = (v) => (v && mongoose.isValidObjectId(String(v)) ? new mongoose.Types.ObjectId(String(v)) : null);

export const labelKey = (label) => {
  const t = String(label || '').toLowerCase().replace(/[^a-z0-9#$ ]+/g, ' ').replace(/\s+/g, ' ').trim();
  return t ? `label:${t}` : null;
};
const isLabel = (k) => /^label:[a-z0-9#$ ]{1,80}$/.test(k);

export const editableSources = (finance) => SOURCES.filter((s) => EDITABLE.test(s.key) && s.key !== 'customer.city_state_zip' && (finance || !s.sensitive));

export async function savedDetails(dealerId, customerId, leadId) {
  const docs = await FormDetails.find({ dealer_id: dealerId, customer_id: id(customerId), lead_id: { $in: [null, ...(id(leadId) ? [id(leadId)] : [])] } }).lean();
  const person = dec(docs.find((d) => !d.lead_id)?.values);
  const deal = id(leadId) ? dec(docs.find((d) => d.lead_id)?.values) : person;
  return { ...Object.fromEntries(Object.entries(person).filter(([k]) => PERSON.test(k))),
    ...Object.fromEntries(Object.entries(deal).filter(([k]) => !PERSON.test(k))) };
}

export function typedByLabel(fields, saved, hand) {
  const out = {};
  for (const f of fields) {
    if (f.field_type === 'replace' || hand.includes(f.field_type) || (f.source && f.fill_policy !== 'person')) continue;
    const k = labelKey(f.label);
    if (k && String(saved?.[k] ?? '').trim()) out[f.id] = String(saved[k]).trim();
  }
  return out;
}

export function withSaved(values, saved, finance) {
  const out = { ...values };
  const allowed = new Set(editableSources(finance).map((s) => s.key));
  for (const [k, v] of Object.entries(saved || {})) if (allowed.has(k) && String(v ?? '').trim()) out[k] = /phone$/.test(k) ? phoneText(v) : String(v).trim();
  if (['customer.address_line', 'customer.city', 'customer.state', 'customer.zip'].some((k) => String(saved?.[k] ?? '').trim())) {
    out['customer.city_state_zip'] = cityStateZip(out['customer.city'], out['customer.state'], out['customer.zip']);
    if (!String(saved?.['customer.address_full'] ?? '').trim()) out['customer.address_full'] = [out['customer.address_line'], out['customer.city_state_zip']].filter(Boolean).join(', ');
  }
  if (saved?.['vehicle.year'] || saved?.['vehicle.make'] || saved?.['vehicle.model'] || saved?.['vehicle.trim']) {
    out['vehicle.make_model'] = saved['vehicle.make_model'] || [out['vehicle.make'], out['vehicle.model']].filter(Boolean).join(' ');
    out['vehicle.description'] = saved['vehicle.description'] || [out['vehicle.year'], out['vehicle.make'], out['vehicle.model'], out['vehicle.trim']].filter(Boolean).join(' ');
  }
  return out;
}

export async function saveDetails({ dealerId, customerId, leadId, values, finance, actor }) {
  const allowed = new Set(editableSources(finance).map((s) => s.key));
  const clean = Object.entries(values || {}).filter(([k]) => allowed.has(k) || isLabel(k)).map(([k, v]) => [k, String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)])
    .map(([k, v]) => [k, v && /phone$/.test(k) ? phoneText(v) : v]);
  const person = clean.filter(([k]) => PERSON.test(k));
  const deal = clean.filter(([k]) => !PERSON.test(k));
  const put = async (lead, pairs) => {
    if (!pairs.length) return;
    const set = {}; const unset = {};
    for (const [k, v] of pairs) { if (v) set[`values.${enc(k)}`] = v; else unset[`values.${enc(k)}`] = ''; }
    await FormDetails.updateOne({ dealer_id: dealerId, customer_id: id(customerId), lead_id: lead },
      { $set: { ...set, ...actor }, ...(Object.keys(unset).length ? { $unset: unset } : {}) },
      { upsert: true });
  };
  if (id(leadId)) { await put(null, person); await put(id(leadId), deal); } else await put(null, [...person, ...deal]);
}
