import mongoose from 'mongoose';
import moment from 'moment-timezone';
import Deal from '../models/Deal.js';
import DeskLogEntry from '../models/DeskLogEntry.js';
import Lead from '../models/Lead.js';
import Vehicle from '../models/Vehicle.js';
import User from '../models/User.js';
import { vehicleFacts } from './vehicleFacts.js';

export const SOURCE = 'crm';
export const dealNumber = (leadId) => `CRM-${leadId}`;
export const NO_VIN = 'NOVIN-';

const clean = (v) => (v == null ? null : String(v).trim() || null);

async function listedPrice(dealerId, vin, stock) {
  const or = [...(vin ? [{ vin }, { VIN: vin }] : []), ...(stock ? [{ stockNumber: stock }, { stocknumber: stock }, { stock_number: stock }] : [])];
  if (!or.length) return null;
  const car = await Vehicle.findOne({ dealerId: String(dealerId), $or: or }).lean();
  const price = car ? vehicleFacts(car).facts.find((f) => f.key === 'price')?.value : null;
  const n = price ? Number(String(price).replace(/[^0-9.]/g, '')) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

export async function recordCrmSale({ leadId, at = new Date(), tz = 'America/New_York' }) {
  try {
    if (!mongoose.isValidObjectId(String(leadId))) return null;
    const lead = await Lead.findById(leadId).lean();
    if (!lead?.customer_id) return null;
    const visit = await DeskLogEntry.findOne({ lead_id: lead._id, is_deleted: { $ne: true } }).sort({ checked_in_at: -1 }).lean();
    const v = visit?.vehicle || {};
    const hasVisitCar = Boolean(clean(v.vin) || clean(v.make) || clean(v.model));
    const vinRaw = clean(hasVisitCar ? v.vin : lead.vin);
    const vin = vinRaw ? vinRaw.toUpperCase().replace(/[^A-Z0-9]/g, '') : null;
    const year = hasVisitCar ? v.year : lead.vehicle_year;
    const make = clean(hasVisitCar ? v.make : lead.vehicle_make);
    const model = clean(hasVisitCar ? v.model : lead.vehicle_model);
    const stock = clean(visit?.stock_number);
    const sellerId = visit?.salesperson_id || lead.salesperson || lead.assigned_to || null;
    const seller = sellerId ? await User.findById(sellerId).select('name').lean() : null;
    const same = await Deal.findOne({ dealer_id: String(lead.dealer_id), customer_id: lead.customer_id, source: SOURCE,
      is_deleted: { $ne: true }, deal_number: { $ne: dealNumber(lead._id) },
      ...(vin ? { vin } : { Year: year ? String(year) : null, Make: make, Model: model }) }).lean();
    if (same) return same;
    const price = await listedPrice(lead.dealer_id, vin, stock);
    const set = {
      dealer_id: String(lead.dealer_id), deal_number: dealNumber(lead._id), vin: vin || `${NO_VIN}${lead._id}`,
      customer_id: lead.customer_id, lead_id: lead._id, source: SOURCE, is_deleted: false, deleted_at: null,
      'Contract Date': moment(at).tz(tz).format('MM/DD/YYYY'), 'Sales Price': price, price_is_listed: Boolean(price),
      Year: year ? String(year) : null, Make: make, Model: model, 'Stock Number': stock, 'Salesman 1 Name': seller?.name || null,
    };
    await Deal.updateOne({ dealer_id: set.dealer_id, deal_number: set.deal_number }, { $set: set }, { upsert: true });
    return set;
  } catch (error) {
    console.error('[crm-sale] could not record', String(leadId), error?.message);
    return null;
  }
}

export async function undoCrmSale(leadId) {
  try {
    const lead = await Lead.findById(leadId).select('dealer_id').lean();
    if (!lead) return null;
    return await Deal.updateOne({ dealer_id: String(lead.dealer_id), deal_number: dealNumber(leadId), source: SOURCE },
      { $set: { is_deleted: true, deleted_at: new Date() } });
  } catch {
    return null;
  }
}

export function withoutCoveredCrmSales(deals) {
  const live = deals.filter((d) => d.is_deleted !== true);
  const dms = live.filter((d) => d.source !== SOURCE);
  const vins = new Set(dms.map((d) => String(d.vin || '').toUpperCase()).filter(Boolean));
  const stocks = new Set(dms.map((d) => clean(d['Stock Number'] || d['Stock #'] || d.StockNumber)).filter(Boolean));
  return live.filter((d) => d.source !== SOURCE || !(vins.has(String(d.vin || '').toUpperCase()) || (d['Stock Number'] && stocks.has(d['Stock Number']))));
}
