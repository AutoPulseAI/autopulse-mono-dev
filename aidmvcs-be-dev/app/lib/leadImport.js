const MULTI_WORD_MAKES = ['land rover', 'alfa romeo', 'aston martin'];
const CONDITION = { n: 'new', u: 'used', c: 'certified' };

export const headerKey = (h) => String(h || '').replace(/^﻿/, '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

const pick = (row, ...keys) => {
  for (const k of keys) {
    const v = row[k];
    if (v != null && String(v).trim()) return String(v).trim();
  }
  return '';
};

const junkPart = (p) => !p || /^\d{5,}$/.test(p) || /^\(?no name\)?$/i.test(p) || /^unknown$/i.test(p) || /^name$/i.test(p);

export function splitName(raw) {
  const text = String(raw || '').trim();
  if (!text || /^\(?no name\)?$/i.test(text)) return { name: '', first_name: '', last_name: '' };
  if (text.includes(',')) {
    const [lastRaw, ...rest] = text.split(',');
    const last = lastRaw.trim();
    const first = rest.join(',').trim();
    const bothJunk = /^unknown$/i.test(last) && /^name$/i.test(first);
    const f = bothJunk || junkPart(first) ? '' : first;
    const l = bothJunk || junkPart(last) ? '' : last;
    return { name: [f, l].filter(Boolean).join(' '), first_name: f, last_name: l };
  }
  const parts = text.split(/\s+/);
  return { name: text, first_name: parts[0] || '', last_name: parts.slice(1).join(' ') };
}

export function splitVehicle(raw) {
  const text = String(raw || '').trim();
  const m = /^(\d{4})\s+([NUC])\s+(.+)$/i.exec(text) || /^(\d{4})\s+()(.+)$/.exec(text);
  if (!m) return text ? { make: '', model: text, year: '', condition: '' } : null;
  const rest = m[3].trim();
  const lower = rest.toLowerCase();
  const multi = MULTI_WORD_MAKES.find((mk) => lower === mk || lower.startsWith(`${mk} `));
  const words = rest.split(/\s+/);
  const n = multi ? multi.split(' ').length : 1;
  return { year: m[1], condition: CONDITION[(m[2] || '').toLowerCase()] || '', make: words.slice(0, n).join(' '), model: words.slice(n).join(' ') };
}

export function parseDate(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/.exec(text);
  const d = us ? new Date(Date.UTC(Number(us[3].length === 2 ? `20${us[3]}` : us[3]), Number(us[1]) - 1, Number(us[2]), 17)) : new Date(text);
  return Number.isNaN(d.getTime()) ? null : d;
}

const onlySubSource = (row) => {
  const filled = Object.entries(row).filter(([, v]) => String(v ?? '').trim());
  return filled.length === 1 && filled[0][0] === 'source' ? filled[0][1].trim() : null;
};

export function parseImportRows(rows) {
  const leads = [];
  for (const row of rows) {
    const sub = onlySubSource(row);
    if (sub !== null) {
      if (leads.length && !leads[leads.length - 1].sub_source) leads[leads.length - 1].sub_source = sub;
      continue;
    }
    if (!Object.values(row).some((v) => String(v ?? '').trim())) continue;
    const first = pick(row, 'first_name', 'firstname', 'first');
    const last = pick(row, 'last_name', 'lastname', 'last');
    const who = first || last ? { first_name: first, last_name: last, name: [first, last].filter(Boolean).join(' ') }
      : splitName(pick(row, 'name', 'customer', 'customer_name', 'full_name'));
    const vehicle = splitVehicle(pick(row, 'vehicle', 'vehicle_of_interest'));
    leads.push({
      ...who,
      email: pick(row, 'email', 'email_address'),
      phone: pick(row, 'phone', 'phone_number', 'mobile', 'cell', 'cell_phone'),
      vehicle_make: pick(row, 'make', 'vehicle_make') || vehicle?.make || '',
      vehicle_model: pick(row, 'model', 'vehicle_model') || vehicle?.model || '',
      vehicle_year: pick(row, 'year', 'vehicle_year') || vehicle?.year || '',
      condition: vehicle?.condition || '',
      vin: pick(row, 'vin'),
      comments: pick(row, 'comments', 'comment', 'notes'),
      lead_source: pick(row, 'source', 'lead_source'),
      sub_source: pick(row, 'sub_source', 'subsource') || null,
      lead_date: parseDate(pick(row, 'lead_date', 'date_in', 'date', 'created_at', 'createdat')),
      old_salesperson: pick(row, 'salesperson', 'sales_person', 'owner'),
    });
  }
  return leads;
}

export function formatPhone(phone) {
  const cleaned = String(phone || '').replace(/\D/g, '');
  if (cleaned.length > 10) return `+${cleaned}`;
  if (cleaned.length === 10) return `+1${cleaned}`;
  return null;
}
