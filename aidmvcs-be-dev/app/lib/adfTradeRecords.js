import { createHash } from 'node:crypto';
import TradeIn from '../models/TradeIn.js';
import RawAdfPayload from '../models/RawAdfPayload.js';
import { detectTradeCandidates } from './adfTradeCandidates.js';

// The trade-in vehicle(s) an ADF lead names in <vehicle interest="trade-in">, saved as the customer's TradeIn records
// when the lead is made (Betsy, 30 Nov 2026: her website trade-in lead's 2024 BMW i4 was taken as the car she wanted).
// The ADF fields are read as they are - no AI. The AI service reads the record (Customer 360 trade_ins), so it knows
// the trade and doesn't ask "what are you driving now?".
//
// Same source keys as the optional trade-enrichment worker (app/worker/adfTradeWorker.js): the raw payload and the
// candidate's key, so the two never make the same trade twice.

const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const matches = (fields, trade) => (trade.vin && same(fields.vin, trade.vin))
  || (same(fields.year, trade.year) && same(fields.make, trade.make) && same(fields.model, trade.model));

const FIELDS = ['vin', 'year', 'make', 'model', 'trim', 'miles', 'exterior_color', 'interior_color', 'condition', 'notes'];

export async function saveAdfTradeIns({ lead, tradeIns, messageId, Trades = TradeIn, Raw = RawAdfPayload,
  logger = console } = {}) {
  const saved = [];
  if (!lead?._id || !lead.customer_id || !lead.dealer_id || !Array.isArray(tradeIns) || !tradeIns.length) return saved;
  const dealerId = String(lead.dealer_id);
  try {
    const raws = messageId ? await Raw.find({ dealer_id: dealerId, message_id: messageId }).lean() : [];
    const candidates = raws.flatMap((raw) => {
      try { return detectTradeCandidates(raw.raw_xml).map((c) => ({ ...c, raw_id: raw._id })); } catch { return []; }
    });
    for (const [index, trade] of tradeIns.entries()) {
      const match = candidates.find((c) => matches(c.fields || {}, trade));
      const rawId = match?.raw_id || raws[0]?._id || null;
      // The TradeIn model needs a VIN unless the trade came from a raw ADF payload.
      if (!rawId && !trade.vin) continue;
      const key = match?.key
        || createHash('sha256').update(`adf-trade:${messageId || lead._id}:${index}`).digest('hex');
      const source = { dealer_id: dealerId, raw_adf_payload_id: rawId, source_candidate_key: key };
      const existing = await Trades.findOne(rawId ? source : { dealer_id: dealerId, lead_id: lead._id,
        source_candidate_key: key }).select('_id').lean();
      if (existing) { saved.push(existing._id); continue; }
      const facts = Object.fromEntries(FIELDS.filter((f) => trade[f] !== undefined && trade[f] !== null && trade[f] !== '')
        .map((f) => [f, trade[f]]));
      try {
        const doc = await new Trades({ ...facts, ...source, source_message_id: messageId || null, lead_id: lead._id,
          customer_id: lead.customer_id, status: 'open' }).save();
        saved.push(doc._id);
      } catch (error) {
        if (error?.code !== 11000) throw error; // the enrichment worker got there first
      }
    }
  } catch (error) {
    // A trade record is never worth losing the lead over: staff still see the raw lead.
    logger.error?.('[adf] trade-in record not saved', { lead_id: String(lead._id), error: error?.message });
  }
  return saved;
}
