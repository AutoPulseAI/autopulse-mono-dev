import Vehicle from '../models/Vehicle.js';
import { STOCK_FIELDS, stockOf } from './stockNumber.js';
import { vehicleSpec } from './vehicleSpec.js';

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const FIELDS = '-imagesSecure -imageurls -imageUrls -photourls -photoUrls -options -comments -description -accessories';
const GONE_LIMIT = 4;

function matchFor(text) {
  const raw = String(text || '').trim().slice(0, 60);
  const compact = raw.replace(/\s+/g, '');
  if (compact.length < 2) return null;
  const has = new RegExp(escape(compact), 'i');
  const words = raw.split(/\s+/).filter(Boolean).slice(0, 5);
  const wordMatch = (w) => {
    const re = new RegExp(escape(w), 'i');
    return { $or: [{ make: re }, { model: re }, { trim: re }, ...(/^\d{4}$/.test(w) ? [{ year: Number(w) }, { year: w }] : [])] };
  };
  return { compact, or: [...STOCK_FIELDS.map((f) => ({ [f]: has })), { vin: has }, { $and: words.map(wordMatch) }] };
}

function shape(c) {
  const spec = vehicleSpec(c);
  return { stock_number: stockOf(c), vin: spec.vin || null, year: Number(c.year) || null, make: c.make || null,
    model: c.model || null, trim: c.trim || null, condition: spec.condition || c.condition || null, color: spec.color || null,
    mileage: Number(spec.miles) || null, price: Number(c.internetReduced || c.internetSpecial) || Number(spec.price) || null,
    in_stock: !c.removedAt, spec };
}

export async function lookupInventory(dealerId, text, { limit = 8 } = {}) {
  const m = matchFor(text);
  if (!m) return [];
  const q = m.compact.toLowerCase();
  const [inStock, gone] = await Promise.all([
    Vehicle.find({ dealerId: String(dealerId), removedAt: null, $or: m.or }).select(FIELDS).limit(40).lean(),
    Vehicle.find({ dealerId: String(dealerId), removedAt: { $ne: null }, $or: m.or }).select(FIELDS)
      .sort({ removedAt: -1 }).limit(GONE_LIMIT * 3).lean(),
  ]);
  const starts = (v) => String(v || '').toLowerCase().startsWith(q);
  const rank = (c) => (String(stockOf(c) || '').toLowerCase() === q || String(c.vin || '').toLowerCase() === q ? 0
    : starts(stockOf(c)) || starts(c.vin) ? 1 : 2);
  inStock.sort((a, b) => rank(a) - rank(b) || String(stockOf(a) || '').localeCompare(String(stockOf(b) || '')));
  const seen = new Set(inStock.map((c) => String(c.vin || stockOf(c))));
  const old = gone.filter((c) => !seen.has(String(c.vin || stockOf(c))) && seen.add(String(c.vin || stockOf(c))))
    .sort((a, b) => rank(a) - rank(b)).slice(0, GONE_LIMIT);
  return [...inStock.slice(0, limit), ...old].map(shape);
}
