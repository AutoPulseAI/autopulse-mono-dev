export const CO_BUYER_FIELDS = [
  ['co_buyer_name', 'Name', 120],
  ['co_buyer_address', 'Street address', 160],
  ['co_buyer_city', 'City', 60],
  ['co_buyer_state', 'State', 20],
  ['co_buyer_zip', 'ZIP', 10],
  ['co_buyer_county', 'County', 60],
  ['co_buyer_phone', 'Mobile phone', 20],
  ['co_buyer_other_phone', 'Phone', 20],
  ['co_buyer_email', 'Email', 120],
  ['co_buyer_birthday', 'Date of birth', 10],
  ['co_buyer_dl_number', "Driver's license #", 30],
  ['co_buyer_dl_state', 'License state', 20],
];

export const CO_BUYER_LABELS = Object.fromEntries(CO_BUYER_FIELDS.map(([k, label]) => [k, `co-buyer ${label.toLowerCase()}`]));

export function coBuyerProblem(details) {
  const d = details || {};
  if (d.co_buyer_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.co_buyer_email)) return 'The co-buyer email is not valid';
  if (d.co_buyer_phone && String(d.co_buyer_phone).replace(/\D/g, '').length < 10) return 'The co-buyer mobile phone needs 10 digits';
  if (d.co_buyer_other_phone && String(d.co_buyer_other_phone).replace(/\D/g, '').length < 10) return 'The co-buyer phone needs 10 digits';
  if (d.co_buyer_zip && !/^\d{5}(-\d{4})?$/.test(d.co_buyer_zip)) return 'The co-buyer ZIP must be 5 digits';
  if (d.co_buyer_birthday && (!/^\d{4}-\d{2}-\d{2}$/.test(d.co_buyer_birthday) || d.co_buyer_birthday > new Date().toISOString().slice(0, 10))) return 'The co-buyer date of birth is not a past date';
  return null;
}

export function coBuyerFromDms(dms) {
  const p = dms?.co_buyer;
  if (!p) return {};
  const phone = (label) => (p.phones || []).find((x) => x.label === label)?.value || '';
  return {
    co_buyer_name: p.full_name || [p.first_name, p.last_name].filter(Boolean).join(' '),
    co_buyer_address: p.address || '',
    co_buyer_phone: phone('Cell'),
    co_buyer_other_phone: phone('Home') || phone('Work'),
    co_buyer_email: p.emails?.[0] || '',
  };
}

export function coBuyerShow(key, v, fmtPhone) {
  return key === 'co_buyer_phone' || key === 'co_buyer_other_phone' ? fmtPhone(v) : v;
}
