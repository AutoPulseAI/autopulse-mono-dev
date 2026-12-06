import mongoose from 'mongoose';
import moment from 'moment-timezone';
import Customer from '../../models/Customer.js';
import Lead from '../../models/Lead.js';
import TradeIn from '../../models/TradeIn.js';
import User from '../../models/User.js';
import DeskLogEntry from '../../models/DeskLogEntry.js';
import Vehicle from '../../models/Vehicle.js';
import Deal from '../../models/Deal.js';
import { namePartsOf } from '../personName.js';
import { primaryAddress } from '../customerAddresses.js';
import { decryptField } from '../fieldCrypto.js';

const TRADE_FIELDS = [['year', 'Year'], ['make', 'Make'], ['model', 'Model'], ['make_model', 'Make / model'], ['trim', 'Trim'], ['vin', 'VIN'],
  ['miles', 'Mileage'], ['color', 'Color'], ['description', 'Year make model'], ['offer', 'Trade offer'],
  ['acv', 'ACV'], ['payoff', 'Payoff', true], ['lienholder', 'Lienholder', true]];

export const SOURCES = Object.freeze([
  ['customer.full_name', 'Customer', 'Full name'], ['customer.first_name', 'Customer', 'First name'],
  ['customer.middle_name', 'Customer', 'Middle name'], ['customer.last_name', 'Customer', 'Last name'],
  ['customer.phone', 'Customer', 'Phone'],
  ['customer.email', 'Customer', 'Email'], ['customer.address_line', 'Customer', 'Street address'],
  ['customer.city', 'Customer', 'City'], ['customer.state', 'Customer', 'State'], ['customer.zip', 'Customer', 'ZIP'],
  ['customer.address_full', 'Customer', 'Full address (one line)'], ['customer.city_state_zip', 'Customer', 'City, state ZIP'], ['customer.county', 'Customer', 'County'],
  ['customer.home_phone', 'Customer', 'Home phone'], ['customer.work_phone', 'Customer', 'Work phone'],
  ['customer.dob', 'Customer', 'Date of birth'], ['customer.ssn', 'Customer', 'Social Security number', true],
  ['customer.dl_number', 'Customer', "Driver's license #"], ['customer.dl_state', 'Customer', 'License state'],
  ['co_buyer.name', 'Co-buyer', 'Name'], ['co_buyer.phone', 'Co-buyer', 'Phone'], ['co_buyer.email', 'Co-buyer', 'Email'],
  ['co_buyer.address_line', 'Co-buyer', 'Street address'], ['co_buyer.city', 'Co-buyer', 'City'], ['co_buyer.state', 'Co-buyer', 'State'],
  ['co_buyer.zip', 'Co-buyer', 'ZIP'], ['co_buyer.city_state_zip', 'Co-buyer', 'City, state ZIP'],
  ['co_buyer.address_full', 'Co-buyer', 'Full address (one line)'], ['co_buyer.county', 'Co-buyer', 'County'],
  ['co_buyer.dob', 'Co-buyer', 'Date of birth'], ['co_buyer.ssn', 'Co-buyer', 'Social Security number', true],
  ['co_buyer.dl_number', 'Co-buyer', "Driver's license #"], ['co_buyer.dl_state', 'Co-buyer', 'License state'],
  ['vehicle.year', 'Vehicle', 'Year'], ['vehicle.make', 'Vehicle', 'Make'], ['vehicle.model', 'Vehicle', 'Model'],
  ['vehicle.trim', 'Vehicle', 'Trim'], ['vehicle.vin', 'Vehicle', 'VIN'], ['vehicle.stock_number', 'Vehicle', 'Stock #'],
  ['vehicle.description', 'Vehicle', 'Year make model trim'], ['vehicle.color', 'Vehicle', 'Color'], ['vehicle.make_model', 'Vehicle', 'Make / model'],
  ['vehicle.mileage', 'Vehicle', 'Mileage'], ['vehicle.condition', 'Vehicle', 'New / used'],
  ['deal.number', 'Deal', 'Deal #'],
  ...TRADE_FIELDS.map(([k, label, sensitive]) => [`trade.${k}`, 'Trade-in', label, sensitive]),
  ['date.today', 'Dates', "Today's date"], ['date.appointment', 'Dates', 'Appointment date'],
  ['date.visit', 'Dates', 'Showroom visit date'], ['date.lead', 'Dates', 'Lead received'],
  ['staff.salesperson', 'Staff', 'Salesperson'], ['staff.sales_manager', 'Staff', 'Sales manager'],
  ['staff.prepared_by', 'Staff', 'Prepared by (you)'],
  ['dealer.name', 'Dealership', 'Name'], ['dealer.address', 'Dealership', 'Address'], ['dealer.city', 'Dealership', 'City'],
  ['dealer.state', 'Dealership', 'State'], ['dealer.zip', 'Dealership', 'ZIP'], ['dealer.phone', 'Dealership', 'Phone'],
  ['dealer.email', 'Dealership', 'Email'], ['dealer.website', 'Dealership', 'Website'],
].map(([key, group, label, sensitive]) => ({ key, group, label, sensitive: Boolean(sensitive) })));

export const CHECKABLE = Object.freeze({ 'vehicle.condition': ['New', 'Used'] });

export const LIST_SOURCES = Object.freeze([
  ['row.customer_name', 'Customer name'], ['row.phone', 'Phone'], ['row.email', 'Email'], ['row.vehicle', 'Vehicle of interest'],
  ['row.lead_source', 'Lead source'], ['row.status', 'Lead status'], ['row.next_action', 'Next action and when'],
  ['row.appointment', 'Appointment date and time'], ['row.salesperson', 'Salesperson'],
].map(([key, label]) => ({ key, group: '', label })));

export const ticks = (field, values) => {
  const opts = CHECKABLE[field?.source];
  if (!opts || !field.option) return false;
  const v = String(values?.[field.source] ?? '').trim().toLowerCase();
  return Boolean(v) && v === String(field.option).trim().toLowerCase();
};

const BY_KEY = new Map(SOURCES.map((s) => [s.key, s]));
export const isSource = (key) => BY_KEY.has(key);
export const sourceLabel = (key) => (BY_KEY.has(key) ? `${BY_KEY.get(key).group}: ${BY_KEY.get(key).label}` : key);
export const isSensitive = (key) => Boolean(BY_KEY.get(key)?.sensitive);

const text = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
const money = (n) => (n == null || n === '' || !Number.isFinite(Number(n)) ? ''
  : `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
export function phoneText(v) {
  const raw = text(v);
  const d = raw.replace(/\D/g, '');
  const us = d.length === 11 && d[0] === '1' ? d.slice(1) : d;
  if (us.length === 10 && !/^\+(?!1)/.test(raw)) return `(${us.slice(0, 3)}) ${us.slice(3, 6)}-${us.slice(6)}`;
  return raw;
}
const oidOrNull = (v) => (v && mongoose.isValidObjectId(String(v)) ? new mongoose.Types.ObjectId(String(v)) : null);

function primary(list) {
  const items = (list || []).filter((x) => text(x?.value));
  return text((items.find((x) => x.is_primary) || items[0])?.value);
}


const dobText = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? `${v.slice(5, 7)}/${v.slice(8, 10)}/${v.slice(0, 4)}` : '');
const ssnText = (v) => (/^\d{9}$/.test(String(v || '')) ? `${v.slice(0, 3)}-${v.slice(3, 5)}-${v.slice(5)}` : '');

const CO = /\bco ?(buyer|purchaser|applicant|signer)\b/;
export const DL_STATE = /\b(driver'?s?|dl|licen[cs]e)\b.*\b(state|st)\b|\bstate of (issue|licen[cs]e)\b|\bissuing state\b/;
export const DL_NUMBER = /\bdriver'?s?( licen[cs]e)?\b|\bdl\b|^licen[cs]e( (no|number|#))?$/;
const CO_PERSONAL = [[DL_STATE, 'co_buyer.dl_state'], [DL_NUMBER, 'co_buyer.dl_number'], [/\b(d ?o ?b|date of birth|birth ?date)\b/, 'co_buyer.dob'], [/\b(ssn|social security)\b/, 'co_buyer.ssn'],
  [/\bcounty\b/, 'co_buyer.county'], [/\bcity\W+(state|st)\W.*\bzip\b/, 'co_buyer.city_state_zip'], [/\b(street|address)\b/, 'co_buyer.address_full'],
  [/\bcity\b/, 'co_buyer.city'], [/\bstate\b/, 'co_buyer.state'], [/\b(zip|postal)\b/, 'co_buyer.zip']];
const PERSONAL = [[DL_STATE, 'customer.dl_state'], [DL_NUMBER, 'customer.dl_number'], [/\b(d ?o ?b|date of birth|birth ?date)\b/, 'customer.dob'], [/\b(ssn|social security)\b/, 'customer.ssn']];
export function withPersonalSources(fields) {
  return (fields || []).map((f) => {
    if (f.source || ['signature', 'initials', 'checkbox', 'radio', 'replace'].includes(f.field_type)) return f;
    const l = String(f.label || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ');
    const hit = (CO.test(l) ? CO_PERSONAL : PERSONAL).find(([re]) => re.test(l));
    return hit?.[1] ? { ...f, source: hit[1], fill_policy: 'automatic' } : f;
  });
}

export async function collectValues({ dealerId, customerId, leadId, tradeInIds = [], user, canSeeFinance, tz }) {
  const customer = await Customer.findOne({ _id: customerId, dealer_id: dealerId }).select('+ssn_enc +co_buyer_ssn_enc').lean();
  if (!customer) throw Object.assign(new Error('Customer not found'), { status: 404 });
  const lead = leadId ? await Lead.findOne({ _id: oidOrNull(leadId), dealer_id: dealerId }).lean() : null;
  if (leadId && !lead) throw Object.assign(new Error('That lead is not one of this dealership\'s'), { status: 404 });
  const ids = tradeInIds.map(oidOrNull).filter(Boolean);
  const tradeDocs = ids.length ? await TradeIn.find({ _id: { $in: ids }, dealer_id: dealerId }).lean() : [];
  if (tradeDocs.length !== ids.length) throw Object.assign(new Error('A trade-in picked is not this dealership\'s'), { status: 404 });
  const trades = ids.map((id) => tradeDocs.find((t) => String(t._id) === String(id)));
  const desk = lead ? await DeskLogEntry.findOne({ lead_id: lead._id }).sort({ checked_in_at: -1 }).lean() : null;
  const dealer = await User.findById(dealerId).select('name email dealer_account_information').lean();
  const info = dealer?.dealer_account_information || {};
  const staffIds = [lead?.assigned_to || desk?.salesperson_id, lead?.manager || desk?.sales_manager_id].map(oidOrNull).filter(Boolean);
  const staff = new Map((await User.find({ _id: { $in: staffIds } }).select('name').lean()).map((u) => [String(u._id), u.name]));
  const day = (d) => (d ? moment(d).tz(tz).format('MM/DD/YYYY') : '');

  const name = text(customer.name) || text(lead?.name);
  const parts = namePartsOf(customer.name || customer.first_name || customer.last_name ? customer : { name });
  const first = text(parts.first_name);
  const middle = text(parts.middle_name);
  const last = text([parts.last_name, parts.suffix].filter(Boolean).join(' '));
  const address = primaryAddress(customer) || {};
  const street = [text(address.line1), text(address.line2)].filter(Boolean).join(', ');
  const wanted = lead?.vehicles_of_interest?.length ? lead.vehicles_of_interest[lead.vehicles_of_interest.length - 1] : {};
  const desked = desk?.vehicle && (desk.vehicle.vin || desk.vehicle.make || desk.vehicle.model) ? desk.vehicle : null;
  const v = desked || { year: lead?.vehicle_year || wanted.year, make: lead?.vehicle_make || wanted.make, model: lead?.vehicle_model || wanted.model,
    trim: lead?.vehicle_trim || wanted.trim, vin: lead?.vin || wanted.vin, color: lead?.vehicle_color };
  const vehicle = { year: text(v.year), make: text(v.make), model: text(v.model), trim: text(v.trim), vin: text(v.vin).toUpperCase(),
    stock_number: text(desk?.stock_number || (desked ? '' : wanted.stock)) };
  const car = vehicle.vin ? await Vehicle.findOne({ dealerId, vin: { $in: [vehicle.vin, vehicle.vin.toLowerCase()] } }).lean()
    : vehicle.stock_number ? await Vehicle.findOne({ dealerId, $or: [{ stockNumber: vehicle.stock_number }, { stock_number: vehicle.stock_number }, { stock: vehicle.stock_number }] }).lean() : null;
  if (car) {
    if (!vehicle.stock_number) vehicle.stock_number = text(car.stockNumber || car.stock_number || car.stock);
    if (!vehicle.vin) vehicle.vin = text(car.vin).toUpperCase();
    for (const k of ['year', 'make', 'model', 'trim']) if (!vehicle[k]) vehicle[k] = text(car[k]);
  }
  const deal = vehicle.vin ? await Deal.findOne({ dealer_id: dealerId, vin: vehicle.vin, source: { $ne: 'crm' } }).sort({ createdAt: -1 }).lean() : null;
  const labelled = (label) => text((customer.phones || []).find((x) => x.label === label && text(x.value))?.value);
  const details = customer.details || {};

  const values = {
    'customer.full_name': name, 'customer.first_name': first, 'customer.middle_name': middle, 'customer.last_name': last,
    'customer.phone': phoneText(primary(customer.phones) || lead?.phone), 'customer.email': primary(customer.emails) || text(lead?.email),
    'customer.address_line': street, 'customer.city': text(address.city), 'customer.state': text(address.state),
    'customer.zip': text(address.zip),
    'customer.address_full': [street, cityStateZip(address.city, address.state, address.zip)].filter(Boolean).join(', '),
    'customer.city_state_zip': cityStateZip(address.city, address.state, address.zip),
    'customer.county': text(address.county), 'customer.home_phone': phoneText(labelled('home')), 'customer.work_phone': phoneText(labelled('work')),
    'customer.dob': dobText(details.birthday),
    'customer.ssn': canSeeFinance ? ssnText(decryptField(customer.ssn_enc)) : '',
    'co_buyer.name': text(details.co_buyer_name), 'co_buyer.phone': phoneText(details.co_buyer_phone),
    'co_buyer.email': text(details.co_buyer_email),
    'co_buyer.address_line': text(details.co_buyer_address), 'co_buyer.city': text(details.co_buyer_city),
    'co_buyer.state': text(details.co_buyer_state), 'co_buyer.zip': text(details.co_buyer_zip),
    'co_buyer.city_state_zip': cityStateZip(details.co_buyer_city, details.co_buyer_state, details.co_buyer_zip),
    'co_buyer.address_full': [text(details.co_buyer_address), cityStateZip(details.co_buyer_city, details.co_buyer_state, details.co_buyer_zip)].filter(Boolean).join(', '),
    'co_buyer.dl_number': text(details.co_buyer_dl_number), 'co_buyer.dl_state': text(details.co_buyer_dl_state),
    'customer.dl_number': text(details.dl_number), 'customer.dl_state': text(details.dl_state),
    'co_buyer.county': text(details.co_buyer_county), 'co_buyer.dob': dobText(details.co_buyer_birthday),
    'co_buyer.ssn': canSeeFinance ? ssnText(decryptField(customer.co_buyer_ssn_enc)) : '',
    'vehicle.color': text(v.color || v.exterior_color || car?.exteriorColor || car?.exterior_color || car?.color),
    'vehicle.mileage': Number.isFinite(Number(car?.mileage)) && text(car?.mileage) ? Number(car.mileage).toLocaleString('en-US') : text(car?.mileage),
    'vehicle.condition': /^new$/i.test(text(car?.condition || car?.type)) ? 'New' : /used|pre/i.test(text(car?.condition || car?.type)) ? 'Used' : '',
    'deal.number': text(deal?.deal_number),
    'vehicle.year': vehicle.year, 'vehicle.make': vehicle.make, 'vehicle.model': vehicle.model, 'vehicle.trim': vehicle.trim,
    'vehicle.make_model': [vehicle.make, vehicle.model].filter(Boolean).join(' '), 'vehicle.vin': vehicle.vin, 'vehicle.stock_number': vehicle.stock_number,
    'vehicle.description': [vehicle.year, vehicle.make, vehicle.model, vehicle.trim].filter(Boolean).join(' '),
    'date.today': day(new Date()),
    'date.appointment': day(lead?.booking?.booking_at || lead?.booking?.booking_date),
    'date.visit': day(desk?.checked_in_at), 'date.lead': day(lead?.createdAt),
    'staff.salesperson': text(staff.get(String(lead?.assigned_to || desk?.salesperson_id || ''))),
    'staff.sales_manager': text(staff.get(String(lead?.manager || desk?.sales_manager_id || ''))),
    'staff.prepared_by': text(user?.name),
    'dealer.name': text(info.store_name) || text(dealer?.name), 'dealer.address': text(info.store_address),
    'dealer.city': text(info.store_city), 'dealer.state': text(info.store_state), 'dealer.zip': text(info.store_postal),
    'dealer.phone': phoneText(info.store_contact_number || info.dealer_phone), 'dealer.email': text(info.store_contact_mail),
    'dealer.website': text(info.store_website),
  };
  const tradeValues = (t) => ({
    year: text(t.year), make: text(t.make), model: text(t.model), trim: text(t.trim), vin: text(t.vin).toUpperCase(),
    miles: t.miles == null ? '' : Number(t.miles).toLocaleString('en-US'), color: text(t.exterior_color),
    description: [t.year, t.make, t.model, t.trim].map(text).filter(Boolean).join(' '),
    make_model: [t.make, t.model].map(text).filter(Boolean).join(' '),
    offer: money(t.trade_offer_amount), acv: money(t.trade_acv_amount),
    payoff: canSeeFinance ? money(t.payoff_amount) : '', lienholder: canSeeFinance ? text(t.lienholder) : '',
  });
  const tradeMaps = trades.map((t) => Object.fromEntries(Object.entries(tradeValues(t)).map(([k, val]) => [`trade.${k}`, val])));
  for (const [k] of TRADE_FIELDS) values[`trade.${k}`] = tradeMaps[0]?.[`trade.${k}`] || '';
  return { values, lead, trades: tradeMaps };
}

export const cityStateZip = (city, state, zip) => [text(city), [text(state), text(zip)].filter(Boolean).join(' ')].filter(Boolean).join(', ');

const SAMPLE = {
  'customer.full_name': 'Christopher A. Montgomery-Wells', 'customer.first_name': 'Christopher', 'customer.middle_name': 'Alexander',
  'customer.last_name': 'Montgomery-Wells', 'customer.phone': '(201) 555-0142', 'customer.email': 'christopher.montgomery@example.com',
  'customer.address_line': '12345 Northwest Riverside Blvd, Apt 210', 'customer.city': 'Harrisburg', 'customer.state': 'PA',
  'customer.zip': '17101', 'customer.address_full': '12345 Northwest Riverside Blvd, Apt 210, Harrisburg, PA 17101',
  'customer.city_state_zip': 'Harrisburg, PA 17101',
  'customer.county': 'Dauphin', 'customer.home_phone': '(717) 555-0187', 'customer.work_phone': '(717) 555-0123',
  'customer.dob': '01/31/1980', 'customer.ssn': '123-45-6789',
  'co_buyer.name': 'Alexandra Montgomery-Wells', 'co_buyer.phone': '(201) 555-0199', 'co_buyer.email': 'alexandra.mw@example.com',
  'co_buyer.address_line': '88 Maple Avenue', 'co_buyer.city': 'Camp Hill', 'co_buyer.state': 'PA', 'co_buyer.zip': '17011',
  'co_buyer.city_state_zip': 'Camp Hill, PA 17011', 'co_buyer.address_full': '88 Maple Avenue, Camp Hill, PA 17011', 'co_buyer.county': 'Cumberland',
  'co_buyer.dob': '06/15/1982', 'co_buyer.ssn': '987-65-4321', 'co_buyer.dl_number': 'D1234-56789-01234', 'co_buyer.dl_state': 'PA',
  'customer.dl_number': '99 123 456', 'customer.dl_state': 'PA',
  'vehicle.year': '2021', 'vehicle.make': 'Mercedes-Benz', 'vehicle.model': 'GLE', 'vehicle.trim': 'GLE 350 4MATIC SUV',
  'vehicle.vin': '4JGFB4JB0MA526112', 'vehicle.stock_number': 'P12345A', 'vehicle.description': '2021 Mercedes-Benz GLE GLE 350 4MATIC SUV',
  'vehicle.color': 'Polar White', 'vehicle.make_model': 'Mercedes-Benz GLE', 'vehicle.mileage': '34,512', 'vehicle.condition': 'Used',
  'deal.number': '104562', 'trade.year': '2017', 'trade.make': 'Toyota', 'trade.model': 'Highlander', 'trade.make_model': 'Toyota Highlander',
  'trade.trim': 'XLE V6 AWD', 'trade.vin': '5TDJZRFH4HS123456', 'trade.miles': '98,240', 'trade.color': 'Celestial Silver Metallic',
  'trade.description': '2017 Toyota Highlander XLE V6 AWD', 'trade.offer': '$18,500.00', 'trade.acv': '$17,250.00',
  'trade.payoff': '$9,875.42', 'trade.lienholder': 'Toyota Financial Services',
  'staff.salesperson': 'Jordan Smith', 'staff.sales_manager': 'Taylor Brooks', 'staff.prepared_by': 'Jordan Smith',
  'dealer.name': 'Autopulse Demo Motors', 'dealer.address': '4500 Jonestown Road', 'dealer.city': 'Harrisburg', 'dealer.state': 'PA',
  'dealer.zip': '17109', 'dealer.phone': '(717) 555-0100', 'dealer.email': 'sales@example.com', 'dealer.website': 'www.example.com',
};

const SHORT = { 'customer.full_name': 'Al Ng', 'customer.first_name': 'Al', 'customer.last_name': 'Ng', 'customer.address_line': '1 A St',
  'customer.city': 'Ely', 'customer.city_state_zip': 'Ely, NV 89301', 'vehicle.make': 'Kia', 'vehicle.model': 'K5', 'vehicle.trim': 'LX', 'vehicle.color': 'Red', 'trade.make': 'VW', 'trade.model': 'Up' };
const ACCENTED = { 'customer.full_name': 'José Peña-Núñez Müller', 'customer.first_name': 'José', 'customer.last_name': 'Peña-Núñez Müller',
  'customer.address_line': '1200 Calle Señora Lucía, Apt 3B', 'customer.city': 'San José', 'customer.city_state_zip': 'San José, CA 95112', 'co_buyer.name': 'Zoë Nguyễn Peña',
  'customer.email': 'jose.pena@example.com', 'staff.salesperson': 'Renée Dubé' };
const EMPTY = ['customer.middle_name', 'customer.home_phone', 'customer.work_phone', 'co_buyer.name', 'co_buyer.phone', 'co_buyer.email',
  'co_buyer.address_line', 'co_buyer.city', 'co_buyer.state', 'co_buyer.zip', 'co_buyer.city_state_zip', 'co_buyer.address_full', 'co_buyer.county', 'co_buyer.dob', 'co_buyer.ssn', 'co_buyer.dl_number', 'co_buyer.dl_state', 'customer.dl_number', 'customer.dl_state',
  'vehicle.stock_number', 'trade.payoff', 'trade.lienholder', 'customer.county'];

export function sampleSets(tz) {
  const long = sampleValues(tz);
  return [
    { name: 'long', values: long },
    { name: 'short', values: { ...long, ...SHORT } },
    { name: 'accented', values: { ...long, ...ACCENTED } },
    { name: 'empty', values: { ...long, ...Object.fromEntries(EMPTY.map((k) => [k, ''])) } },
  ];
}

export function sampleValues(tz = 'America/New_York') {
  const day = moment().tz(tz).format('MM/DD/YYYY');
  const out = { ...SAMPLE };
  for (const s of SOURCES) if (s.key.startsWith('date.')) out[s.key] = day;
  return out;
}
