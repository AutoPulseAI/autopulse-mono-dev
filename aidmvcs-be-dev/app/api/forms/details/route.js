import mongoose from 'mongoose';
import dbConnect from '@lib/mongodb';
import Lead from '@models/Lead';
import TradeIn from '@models/TradeIn';
import { actorOf, canSeeFinance, fail, formsAccess, json } from '@lib/forms/access';
import { collectValues } from '@lib/forms/sources';
import { editableSources, saveDetails, savedDetails } from '@lib/forms/details';
import { customerFamily } from '@lib/customerFamily';
import { getDealerTimezone } from '@lib/reporting/time';

export const runtime = 'nodejs';
const oid = (v) => (v && mongoose.isValidObjectId(String(v)) ? new mongoose.Types.ObjectId(String(v)) : null);

async function scope(req, input) {
  const access = await formsAccess(req, input.dealer_id);
  if (access.response) return access;
  const customerId = oid(input.customer_id);
  if (!customerId) return { response: fail('customer_id is required', 400) };
  const family = await customerFamily(customerId, access.dealerId);
  const lead = oid(input.lead_id) ? await Lead.findOne({ _id: oid(input.lead_id), dealer_id: access.dealerId }).select('customer_id').lean() : null;
  if (input.lead_id && (!lead || !family.map(String).includes(String(lead.customer_id)))) return { response: fail('That lead is not this customer\'s', 400) };
  return { ...access, customerId, family, lead, finance: await canSeeFinance(access.user) };
}

async function payload(s) {
  const trades = await TradeIn.find({ dealer_id: s.dealerId, customer_id: { $in: s.family }, ...(s.lead ? { lead_id: s.lead._id } : {}) })
    .sort({ createdAt: -1 }).limit(5).select('_id').lean();
  const { values } = await collectValues({ dealerId: s.dealerId, customerId: s.customerId, leadId: s.lead?._id || null,
    tradeInIds: trades.map((x) => x._id), user: s.user, canSeeFinance: s.finance, tz: await getDealerTimezone(s.dealerId) });
  const saved = await savedDetails(s.dealerId, s.customerId, s.lead?._id);
  return { fields: editableSources(s.finance).map((x) => ({ key: x.key, group: x.group, label: x.label,
    crm: String(values[x.key] ?? ''), saved: String(saved[x.key] ?? '') })) };
}

export async function GET(req) {
  await dbConnect();
  const q = Object.fromEntries(new URL(req.url).searchParams);
  const s = await scope(req, q);
  if (s.response) return s.response;
  try { return json(await payload(s)); } catch (e) { return fail(e.message, e.status || 500); }
}

export async function PUT(req) {
  await dbConnect();
  let body;
  try { body = await req.json(); } catch { return fail('The request body must be JSON', 400); }
  const s = await scope(req, body || {});
  if (s.response) return s.response;
  if (!body.values || typeof body.values !== 'object' || Array.isArray(body.values)) return fail('values is required', 400);
  await saveDetails({ dealerId: s.dealerId, customerId: s.customerId, leadId: s.lead?._id, values: body.values, finance: s.finance, actor: actorOf(s.user) });
  try { return json(await payload(s)); } catch (e) { return fail(e.message, e.status || 500); }
}
