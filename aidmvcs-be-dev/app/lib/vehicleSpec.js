import { stockOf } from './stockNumber.js';

export const CONDITIONS = ['New', 'Used', 'Demonstrator'];

export const SPEC_FIELDS = [
  ['year', 'Year', ['year', 'modelyear']],
  ['make', 'Make', ['make']],
  ['model', 'Model', ['model']],
  ['series', 'Series', ['series']],
  ['trim', 'Trim', ['trim']],
  ['body', 'Body', ['body', 'bodystyle', 'bodytype']],
  ['condition', 'Condition', ['condition', 'newused']],
  ['certified', 'Certified', ['certified', 'cpo']],
  ['miles', 'Miles', ['mileage', 'miles', 'odometer']],
  ['color', 'Color', ['exteriorcolor', 'color', 'extcolor']],
  ['interior_color', 'Interior', ['interiorcolor', 'intcolor']],
  ['engine', 'Engine', ['enginedescription', 'engine', 'enginesize']],
  ['drivetrain', 'Drivetrain', ['drivetrain', 'drive', 'drivetype']],
  ['transmission', 'Transmission', ['transmission']],
  ['fuel', 'Fuel', ['fueltype', 'fuel']],
  ['mpg_city', 'City MPG', ['citympg', 'mpgcity']],
  ['mpg_highway', 'Hwy MPG', ['highwaympg', 'mpghighway']],
  ['seats', 'Seats', ['seatingcapacity', 'seats']],
  ['model_code', 'Model code', ['modelcode']],
  ['stock', 'Stock #', []],
  ['vin', 'VIN', ['vin']],
  ['price', 'Price', ['internetreduced', 'internetprice', 'internetspecial', 'customerprice', 'price', 'instoreprice']],
  ['age', 'Days in stock', ['age', 'dom']],
  ['location', 'Location', ['location']],
];

export const SPEC_KEYS = SPEC_FIELDS.map(([k]) => k);
const NUMBER_KEYS = new Set(['miles', 'price', 'age', 'mpg_city', 'mpg_highway', 'seats']);
const squash = (k) => String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
const filled = (v) => v !== undefined && v !== null && String(v).trim() !== '';

export function conditionName(v) {
  const t = String(v ?? '').trim();
  if (!t) return '';
  if (/^n(ew)?$/i.test(t)) return 'New';
  if (/^u(sed)?$/i.test(t) || /pre.?owned/i.test(t)) return 'Used';
  if (/^d(emo|emonstrator)?$/i.test(t) || /^demo/i.test(t)) return 'Demonstrator';
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function certifiedName(v) {
  if (v === true || /^(y|yes|true|1|certified|cpo)$/i.test(String(v ?? '').trim())) return 'Yes';
  return '';
}

export function vehicleSpec(car) {
  if (!car || typeof car !== 'object') return {};
  const byKey = {};
  for (const [k, v] of Object.entries(car)) if (filled(v) && typeof v !== 'object') byKey[squash(k)] ??= v;
  const out = {};
  for (const [key, , names] of SPEC_FIELDS) {
    let raw = key === 'stock' ? stockOf(car) : names.map((n) => byKey[n]).find(filled);
    if (key === 'condition' && !filled(raw) && CONDITIONS.includes(conditionName(byKey.type))) raw = byKey.type;
    if (!filled(raw)) continue;
    let v = String(raw).trim();
    if (key === 'condition') v = conditionName(v);
    if (key === 'certified') v = certifiedName(raw);
    if (key === 'vin') v = v.toUpperCase();
    if (NUMBER_KEYS.has(key)) { const n = Number(String(raw).replace(/[$,\s]/g, '')); v = Number.isFinite(n) && n > 0 ? String(Math.round(n)) : ''; }
    if (v) out[key] = v;
  }
  return out;
}

export function cleanSpec(input, max = 120) {
  const out = {};
  for (const key of SPEC_KEYS) {
    const v = String(input?.[key] ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
    if (!v) continue;
    if (NUMBER_KEYS.has(key)) { const n = Number(v.replace(/[$,\s]/g, '')); if (Number.isFinite(n) && n > 0) out[key] = String(Math.round(n)); continue; }
    out[key] = key === 'vin' ? v.toUpperCase() : key === 'condition' ? conditionName(v) : v;
  }
  return out;
}

export function specRows(spec) {
  return SPEC_FIELDS.filter(([key]) => filled(spec?.[key])).map(([key, label]) => {
    const v = String(spec[key]);
    const value = key === 'miles' ? `${Number(v).toLocaleString('en-US')} mi`
      : key === 'price' ? `$${Number(v).toLocaleString('en-US')}`
        : key === 'age' ? `${v} days` : v;
    return { key, label, value };
  });
}

export const specTitle = (s) => [s?.year, s?.make, s?.model, s?.series, s?.trim].filter(Boolean).join(' ') || s?.vin || 'Vehicle';
