import mongoose from 'mongoose';
import dbConnect from '@lib/mongodb';
import FormTemplate from '@models/FormTemplate';
import FormExport from '@models/FormExport';
import Lead from '@models/Lead';
import TradeIn from '@models/TradeIn';
import { actorOf, canSeeFinance, canUseTemplate, fail, formsAccess } from '@lib/forms/access';
import { collectValues, withPersonalSources } from '@lib/forms/sources';
import { HAND_ONLY, fillForm } from '@lib/forms/fill';
import { sourceLabel, ticks } from '@lib/forms/sources';
import { readFile } from '@lib/forms/storage';
import { labelKey, saveDetails, savedDetails, typedByLabel, withSaved } from '@lib/forms/details';
import { customerFamily } from '@lib/customerFamily';
import { getDealerTimezone } from '@lib/reporting/time';

export const runtime = 'nodejs';
const oid = (v) => (v && mongoose.isValidObjectId(String(v)) ? new mongoose.Types.ObjectId(String(v)) : null);

export async function POST(req) {
  await dbConnect();
  let body;
  try { body = await req.json(); } catch { return fail('The request body must be JSON', 400); }
  const access = await formsAccess(req, body?.dealer_id);
  if (access.response) return access.response;
  const { user, dealerId } = access;
  const t = oid(body.template_id) ? await FormTemplate.findOne({ _id: oid(body.template_id), dealer_id: dealerId, deleted_at: null }).lean() : null;
  if (!t || t.active === false) return fail('Form not found', 404);
  if (!canUseTemplate(user, t)) return fail('Your role cannot use this form', 403);
  const v = (t.versions || []).find((x) => x.version === t.current_version);
  if (!v?.source_file_id || !Array.isArray(v.fields)) return fail('This form needs to be uploaded again in the Forms Library', 409);
  const fields = withPersonalSources(v.fields);

  const customerId = oid(body.customer_id);
  if (!customerId) return fail('customer_id is required', 400);
  const family = await customerFamily(customerId, dealerId);
  const lead = oid(body.lead_id) ? await Lead.findOne({ _id: oid(body.lead_id), dealer_id: dealerId }).select('customer_id').lean() : null;
  if (body.lead_id && (!lead || !family.map(String).includes(String(lead.customer_id)))) return fail('That lead is not this customer\'s', 400);
  const trades = await TradeIn.find({ dealer_id: dealerId, customer_id: { $in: family },
    ...(lead ? { lead_id: lead._id } : {}) }).sort({ createdAt: -1 }).limit(5).select('_id').lean();
  let values;
  const finance = await canSeeFinance(user);
  try {
    ({ values } = await collectValues({ dealerId, customerId, leadId: lead?._id || null, tradeInIds: trades.map((x) => x._id),
      user, canSeeFinance: finance, tz: await getDealerTimezone(dealerId) }));
  } catch (e) { return fail(e.message, e.status || 500); }
  const saved = await savedDetails(dealerId, customerId, lead?._id);
  values = withSaved(values, saved, finance);
  const remembered = typedByLabel(fields, saved, HAND_ONLY);

  if (body.check) {
    return Response.json({ fields: fields.map((f, i) => [f, i]).filter(([f]) => f.field_type !== 'replace').map(([f, i]) => {
      const auto = Boolean(f.source) && f.fill_policy !== 'person';
      return { id: f.id, n: i + 1, label: f.label || `Blank ${i + 1}`, page: f.page, field_type: f.field_type || 'text',
        hand: HAND_ONLY.includes(f.field_type) && !(auto && f.option), auto, fills_with: auto ? sourceLabel(f.source) : null,
        option: f.option || null, ticked: auto && f.option ? ticks(f, values) : null,
        value: auto ? (f.option ? (ticks(f, values) ? 'X' : '') : String(values[f.source] ?? '')) : (remembered[f.id] || ''),
        remembered: Boolean(!auto && remembered[f.id]) };
    }) });
  }
  const typed = body.overrides && typeof body.overrides === 'object' && !Array.isArray(body.overrides)
    ? Object.fromEntries(Object.entries(body.overrides).filter(([k]) => fields.some((f) => f.id === k))
      .map(([k, val]) => [k, String(val ?? '').slice(0, 300)])) : {};
  const overrides = { ...remembered, ...typed };
  if (body.remember) {
    const keep = Object.fromEntries(fields.filter((f) => Object.hasOwn(typed, f.id) && !HAND_ONLY.includes(f.field_type) && f.field_type !== 'replace')
      .map((f) => [f.source && f.fill_policy !== 'person' ? f.source : labelKey(f.label), typed[f.id]]).filter(([k]) => k));
    if (Object.keys(keep).length) await saveDetails({ dealerId, customerId, leadId: lead?._id, values: keep, finance, actor: actorOf(user) });
  }
  const { pdf, filled, empty, unprintable } = await fillForm(await readFile(v.source_file_id), fields, values, { overrides });
  const actor = actorOf(user);
  await FormExport.create({ dealer_id: dealerId, template_id: t._id, template_name: t.name, template_version: v.version,
    customer_id: customerId, lead_id: lead?._id || null, filled, typed: Object.keys(typed).length, by: actor.by, by_name: actor.by_name });
  const name = `${t.name} - ${String(values['customer.full_name'] || 'customer').replace(/[^\w .-]+/g, '')}.pdf`;
  return new Response(pdf, { headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'no-store',
    'Content-Disposition': `attachment; filename="${encodeURIComponent(name)}"`, 'X-Filled': String(filled),
    'X-Empty': encodeURIComponent([...new Set(empty)].join(', ')),
    'X-Unprintable': encodeURIComponent([...new Set(unprintable)].join(', ')) } });
}
