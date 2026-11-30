#!/usr/bin/env node
// Leads whose trade-in was taken as the car the customer wants (Betsy, 30 Nov 2026: her website trade-in lead's
// 2024 BMW i4, <vehicle interest="trade-in">, became the lead's vehicle and the AI offered her a 3 Series instead).
//
// Reads each saved lead email (rawadfpayloads.raw_xml) that has a trade-in / sell vehicle, reads it the way new leads
// are read now (app/lib/adfLeadParser.js), finds the lead that email made (leads.sourcemail, else emails.lead_id), and
// when the lead's vehicle is that trade-in, with --apply:
//   - the lead's vehicle becomes the car the customer wants (none when the lead names only a trade);
//   - the trade-in becomes the customer's TradeIn record (same source keys as app/lib/adfTradeRecords.js);
//   - the AI's saved "vehicle of interest" for that lead is closed (qualification_facts valid_to; history kept).
// The old vehicle is kept on the lead (data.adf_trade_repair). Nothing is deleted and no message is sent.
// Without --apply it only reports.
//
// Usage:
//   MONGODB_URI=... node scripts/repair-adf-trade-vehicles.js [--apply] [--dealer <id>] [--uri <uri>] [--allow-remote]
import mongoose from 'mongoose';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parseAdfLeadEmail } from '../app/lib/adfLeadParser.js';
import { detectTradeCandidates } from '../app/lib/adfTradeCandidates.js';
import { isLocalUri } from './normalize-legacy-statuses.js';

const oid = (id) => (mongoose.isValidObjectId(String(id)) ? new mongoose.Types.ObjectId(String(id)) : id);
const ids = (id) => [String(id), ...(mongoose.isValidObjectId(String(id)) ? [new mongoose.Types.ObjectId(String(id))] : [])];
const low = (v) => String(v ?? '').trim().toLowerCase();
const compact = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v !== undefined && v !== null && v !== ''));
const label = (v) => [v?.year, v?.make, v?.model].filter(Boolean).join(' ');

/** True when the lead's saved vehicle is one of the lead email's trade-in vehicles. */
export function leadVehicleIsTrade(lead, trades) {
  const vin = low(lead.vin || lead.data?.vehicle?.vin);
  const ymm = [lead.vehicle_year, lead.vehicle_make, lead.vehicle_model].map(low);
  return trades.some((t) => (vin && t.vin && vin === low(t.vin))
    || (ymm[1] && ymm[2] && low(t.make) === ymm[1] && low(t.model) === ymm[2] && (!t.year || low(t.year) === ymm[0])));
}

export async function repairAdfTradeVehicles(db, { apply = false, dealerId = null, log = () => {}, now = new Date() } = {}) {
  const payloads = db.collection('rawadfpayloads');
  const leads = db.collection('leads');
  const emails = db.collection('emails');
  const trades = db.collection('tradeins');
  const facts = db.collection('qualification_facts');
  const out = { emails: 0, no_lead: 0, already_right: 0, repaired: 0, would_repair: 0, trade_records: 0, facts_closed: 0,
    leads: [] };
  const seen = new Set();
  const scope = { raw_xml: /interest\s*=\s*["']\s*(trade|sell)/i, ...(dealerId ? { dealer_id: { $in: ids(dealerId) } } : {}) };
  for await (const p of payloads.find(scope).sort({ _id: 1 })) {
    const key = `${p.dealer_id}|${p.message_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let parsed;
    try { parsed = parseAdfLeadEmail(p.raw_xml); } catch { continue; }
    if (!parsed?.tradeIns?.length) continue;
    out.emails += 1;
    const dealer = { dealer_id: { $in: ids(p.dealer_id) } };
    let lead = await leads.findOne({ ...dealer, sourcemail: p.message_id });
    if (!lead) {
      const email = await emails.findOne({ ...dealer, message_id: p.message_id, lead_id: { $ne: null } });
      if (email?.lead_id) lead = await leads.findOne({ _id: oid(email.lead_id), ...dealer });
    }
    if (!lead) { out.no_lead += 1; continue; }
    if (!leadVehicleIsTrade(lead, parsed.tradeIns)) { out.already_right += 1; continue; }
    const wanted = compact(parsed.vehicle);
    const line = `${lead._id} dealer ${lead.dealer_id} ${lead.createdAt?.toISOString?.() || ''}: vehicle "${label({
      year: lead.vehicle_year, make: lead.vehicle_make, model: lead.vehicle_model })}" is the trade-in -> `
      + `vehicle "${label(wanted) || '(none)'}", trade-in record "${parsed.tradeIns.map(label).join(', ')}"`;
    out.leads.push(line);
    log(`  ${line}`);
    if (!apply) { out.would_repair += 1; continue; }

    const vehicleSet = {};
    const vehicleUnset = {};
    for (const [field, value] of [['vehicle_year', wanted.year], ['vehicle_make', wanted.make],
      ['vehicle_model', wanted.model], ['vin', wanted.vin]]) {
      if (value) vehicleSet[field] = value; else vehicleUnset[field] = '';
    }
    await leads.updateOne({ _id: lead._id }, {
      $set: { ...vehicleSet, 'data.vehicle': wanted, 'data.trade_ins': parsed.tradeIns.map(compact),
        'data.adf_trade_repair': { at: now, from: { vehicle_year: lead.vehicle_year, vehicle_make: lead.vehicle_make,
          vehicle_model: lead.vehicle_model, vin: lead.vin } } },
      ...(Object.keys(vehicleUnset).length ? { $unset: vehicleUnset } : {}),
    });

    if (lead.customer_id) {
      let candidates = [];
      try { candidates = detectTradeCandidates(p.raw_xml); } catch { candidates = []; }
      for (const [index, trade] of parsed.tradeIns.entries()) {
        const match = candidates.find((c) => (trade.vin && low(c.fields?.vin) === low(trade.vin))
          || (low(c.fields?.year) === low(trade.year) && low(c.fields?.make) === low(trade.make)
            && low(c.fields?.model) === low(trade.model)));
        const source = { dealer_id: String(lead.dealer_id), raw_adf_payload_id: p._id,
          source_candidate_key: match?.key || createHash('sha256').update(`adf-trade:${p.message_id}:${index}`).digest('hex') };
        if (await trades.findOne(source)) continue;
        const fields = compact(trade);
        if (fields.vin) fields.vin = String(fields.vin).toUpperCase();
        await trades.insertOne({ ...fields, ...source, source_message_id: p.message_id, lead_id: lead._id,
          customer_id: lead.customer_id, status: 'open', condition: fields.condition ?? null, notes: fields.notes ?? null,
          createdAt: now, updatedAt: now });
        out.trade_records += 1;
      }
    }

    // The AI's "vehicle of interest" for this lead (lead-scope facts), saved from the wrong vehicle: closed, kept.
    const paths = ['interest.model', ...(label(wanted) ? [] : ['interest.new_or_used'])];
    const closed = await facts.updateMany({ lead_id: String(lead._id), path: { $in: paths }, valid_to: null },
      { $set: { valid_to: now, replaced_by: 'adf_trade_repair' } });
    out.facts_closed += closed.modifiedCount;
    out.repaired += 1;
  }
  log(`${apply ? 'APPLY' : 'DRY RUN'}${dealerId ? ` (dealer ${dealerId})` : ''}: ${out.emails} lead email(s) with a `
    + `trade-in vehicle; ${apply ? `${out.repaired} lead(s) repaired, ${out.trade_records} trade-in record(s) made, `
      + `${out.facts_closed} AI vehicle fact(s) closed` : `${out.would_repair} lead(s) would be repaired`}; `
    + `${out.already_right} already right; ${out.no_lead} with no lead.`);
  return out;
}

function argValue(args, name) {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : null;
}

async function main() {
  const args = process.argv.slice(2);
  const known = new Set(['--apply', '--allow-remote', '--uri', '--dealer']);
  const bad = args.filter((a, i) => a.startsWith('--') && !known.has(a)
    || (!a.startsWith('--') && !['--uri', '--dealer'].includes(args[i - 1])));
  const uri = argValue(args, '--uri') || process.env.MONGODB_URI;
  if (bad.length || !uri) {
    console.error('Usage: MONGODB_URI=... node scripts/repair-adf-trade-vehicles.js [--apply] [--dealer <id>] '
      + '[--uri <uri>] [--allow-remote]');
    process.exitCode = 1;
    return;
  }
  if (!isLocalUri(uri) && !args.includes('--allow-remote')) {
    console.error('Refusing a non-local database. Add --allow-remote if you really mean it.');
    process.exitCode = 1;
    return;
  }
  const connection = mongoose.createConnection(uri, { autoIndex: false, autoCreate: false,
    serverSelectionTimeoutMS: 10000 });
  try {
    await connection.asPromise();
    await repairAdfTradeVehicles(connection.db, { apply: args.includes('--apply'), dealerId: argValue(args, '--dealer'),
      log: (line) => console.log(line) });
  } catch (error) {
    console.error('repair-adf-trade-vehicles failed:', error?.message);
    process.exitCode = 1;
  } finally {
    await connection.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
