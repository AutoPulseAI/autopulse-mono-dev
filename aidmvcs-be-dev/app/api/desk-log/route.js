// Desk Log (Betsy's Priority 3; SOW v6 Deliverable C).
//   GET  ?dealer_id &start_date &end_date (dealer-local YYYY-MM-DD) [&view &q &department &lead_type &source
//        &salesperson_id &sales_manager_id &bdc_agent_id] [&cards=1] [&page &limit=25|50|100]
//        -> { rows (one page, newest first), total, page, pages, limit, sources, truncated, cards? }
//   POST { dealer_id, lead_id, checked_in_at?, department? (default: the lead's), move_lead_to_service?, stock_number?, vehicle?, trade?, salesperson_id?,
//        sales_manager_id?, bdc_agent_id?, stage?, note? }  -> checks a customer in (one showroom visit); their
//        appointment that day is marked showed and the AI told they came in (app/lib/deskLog/checkIn.js)
//        new_customer: { name, phone?, email?, contact_type, lead_source?, vehicle_year/make/model?, vin? } in place of
//        lead_id: a customer not in the CRM yet - their lead (and customer) is created in the same step
//        (app/lib/deskLog/newCustomer.js)
// Visible while the 'desk_log' feature allows it (app/lib/deskLog/access.js).
import mongoose from 'mongoose';
import moment from 'moment-timezone';
import DeskLogEntry from '@models/DeskLogEntry';
import Lead from '@models/Lead';
import TradeIn from '@models/TradeIn';
import { deskLogAccess, json } from '@lib/deskLog/access';
import { deskLogCards } from '@lib/deskLog/cards';
import { deskLogList, VIEWS } from '@lib/deskLog/list';
import { planChanges } from '@lib/deskLog/deskLog';
import { recordShowroomVisit } from '@lib/deskLog/checkIn';
import { noteOnLead } from '@lib/deskLog/sync';
import { LEAD_FIELD, leadBodyFor, peopleFromLead } from '@lib/deskLog/people';
import { PUT as updateLead } from '../leads/[id]/route.js';
import { checkNewCustomer, createLeadAtCheckIn } from '@lib/deskLog/newCustomer';
import { dealerForms } from '@lib/reporting/kpis/common';
import { getDealerTimezone, isValidLocalDate } from '@lib/reporting/time';

const FILTERS = ['department', 'lead_type', 'source', 'salesperson_id', 'sales_manager_id', 'bdc_agent_id', 'stage',
  'outcome', 'dnd'];

export async function GET(req) {
  const params = new URL(req.url).searchParams;
  const dealerId = params.get('dealer_id');
  const access = await deskLogAccess(req, dealerId);
  if (access.response) return access.response;
  try {
    const tz = await getDealerTimezone(dealerId);
    const today = moment.tz(tz).format('YYYY-MM-DD');
    const from = params.get('start_date') || today;
    const to = params.get('end_date') || from;
    if (!isValidLocalDate(from) || !isValidLocalDate(to) || from > to) {
      return json({ message: 'start_date / end_date must be YYYY-MM-DD, start first' }, 400);
    }
    const view = params.get('view') || 'all';
    if (!VIEWS[view]) return json({ message: `view must be one of ${Object.keys(VIEWS).join(', ')}` }, 400);
    const filters = Object.fromEntries(FILTERS.map((k) => [k, params.get(k) || null]));
    const list = await deskLogList({ dealerId, tz, from, to, view, q: (params.get('q') || '').trim().slice(0, 80),
      filters, page: params.get('page'), limit: params.get('limit') });
    const cards = params.get('cards') === '1' ? await deskLogCards(dealerId, tz, to > today ? today : to, filters.department) : undefined;
    return json({ ...list, cards, tz, views: VIEWS });
  } catch (error) {
    console.error('desk-log GET failed:', error?.message);
    return json({ message: 'Could not load the Desk Log' }, 500);
  }
}

const actorName = (user) => user?.name || user?.email || null;

export async function POST(req) {
  let body;
  try { body = await req.json(); } catch { return json({ message: 'Invalid JSON' }, 400); }
  const dealerId = body?.dealer_id;
  const access = await deskLogAccess(req, dealerId);
  if (access.response) return access.response;
  try {
    const checkedIn = body.checked_in_at ? new Date(body.checked_in_at) : new Date();
    if (Number.isNaN(checkedIn.getTime()) || checkedIn.getTime() > Date.now() + 5 * 60000) {
      return json({ message: 'checked_in_at must be a time, not in the future' }, 400);
    }
    // The visit's own fields are checked before anything is created (a new customer's lead included).
    const early = planChanges({}, Object.fromEntries(['department', 'stock_number', 'vehicle', 'trade', 'salesperson_id',
      'sales_manager_id', 'bdc_agent_id', 'stage', 'note'].filter((k) => body[k] !== undefined).map((k) => [k, body[k]])));
    if (early.errors) return json({ message: early.errors.join('; '), errors: early.errors }, 400);
    let lead;
    if (body.new_customer) {
      const checked = checkNewCustomer(body.new_customer);
      if (checked.errors) return json({ message: checked.errors.join('; '), errors: checked.errors }, 400);
      // A new customer checked in at the service desk is a service lead (Lead.department; missing = sales).
      lead = await createLeadAtCheckIn(String(dealerId), { ...checked.value, department: body.department === 'service' ? 'service' : null },
        { user: access.user });
    } else {
      if (!mongoose.isValidObjectId(String(body.lead_id || ''))) return json({ message: 'Pick the customer' }, 400);
      lead = await Lead.findOne({ _id: body.lead_id, dealer_id: { $in: dealerForms(dealerId) } })
        .select('dealer_id customer_id fe_lead_status assigned_to salesperson manager bdc_agent vehicle_year vehicle_make vehicle_model vin department').lean();
      if (!lead) return json({ message: 'Customer not found' }, 404);
    }
    // Filled from the lead (vehicle of interest, its BDC owner) and its latest open trade-in, unless sent.
    const trade = await TradeIn.findOne({ dealer_id: String(dealerId), status: 'open',
      $or: [{ lead_id: lead._id }, ...(lead.customer_id ? [{ customer_id: lead.customer_id }] : [])] })
      .sort({ updatedAt: -1 }).select('year make model trim vin').lean();
    // The visit's department follows the lead's unless the desk picked one (17 Nov 2026: one source of truth).
    const leadDept = ['service', 'parts'].includes(lead.department) ? 'service' : 'sales';
    const input = {
      department: leadDept,
      vehicle: { year: lead.vehicle_year || null, make: lead.vehicle_make || null, model: lead.vehicle_model || null,
        vin: lead.vin || null },
      trade: trade ? { year: trade.year ?? null, make: trade.make ?? null, model: trade.model ?? null,
        trim: trade.trim ?? null, vin: trade.vin ?? null } : undefined,
      ...Object.fromEntries(Object.entries(peopleFromLead(lead)).filter(([, v]) => v).map(([k, v]) => [k, String(v)])),
      ...Object.fromEntries(['department', 'stock_number', 'vehicle', 'trade', 'salesperson_id', 'sales_manager_id',
        'bdc_agent_id', 'stage', 'note'].filter((k) => body[k] !== undefined).map((k) => [k, body[k]])),
    };
    if (input.vehicle?.year && !Number.isInteger(Number(input.vehicle.year))) input.vehicle.year = null;
    const now = new Date();
    const plan = planChanges({}, input, { now });
    if (plan.errors) return json({ message: plan.errors.join('; '), errors: plan.errors }, 400);
    const by = access.user?._id || null;
    const doc = { dealer_id: String(dealerId), lead_id: lead._id, customer_id: lead.customer_id || null,
      checked_in_at: checkedIn, created_by: by, vehicle: {}, trade: {} };
    for (const [k, v] of Object.entries(plan.set)) {
      const [top, sub] = k.split('.');
      if (sub) doc[top][sub] = v; else doc[top] = v;
    }
    if (doc.stage) doc.stage_at = checkedIn; // a stage picked at check-in started then (the time may be earlier)
    doc.history = [{ field: 'checked_in', from: null, to: checkedIn, at: now, by, by_name: actorName(access.user) },
      ...plan.history.filter((h) => h.field === 'stage').map((h) => ({ ...h, at: now, by, by_name: actorName(access.user) }))];
    if (plan.note) doc.notes = [{ text: plan.note, at: now, by, by_name: actorName(access.user) }];
    const entry = await DeskLogEntry.create(doc);
    const picked = Object.fromEntries(Object.keys(LEAD_FIELD).filter((k) => body[k] !== undefined
      && String(body[k] || '') !== String(lead[LEAD_FIELD[k]] || '')).map((k) => [k, body[k]]));
    if (!('salesperson_id' in picked) && lead.salesperson && String(lead.assigned_to || '') !== String(lead.salesperson)) {
      picked.salesperson_id = String(lead.salesperson);
    }
    if (Object.keys(picked).length) {
      const headers = new Headers({ 'content-type': 'application/json' });
      for (const h of ['authorization', 'cookie']) if (req.headers.get(h)) headers.set(h, req.headers.get(h));
      await updateLead(new Request(new URL(`/api/leads/${lead._id}`, req.url), { method: 'PUT', headers,
        body: JSON.stringify(leadBodyFor(picked)) }), { params: { id: String(lead._id) } }).catch(() => null);
    }
    // A note written at check-in is on the lead's conversation too (18 Nov 2026, lib/deskLog/sync.js).
    if (plan.note) await noteOnLead({ entry, text: plan.note, at: now, by, byName: actorName(access.user) });
    // Checked in at the Service desk and staff ticked "move this lead to Service" (17 Nov 2026).
    let moved = null;
    if (!body.new_customer && entry.department === 'service' && body.move_lead_to_service && leadDept !== 'service') {
      const { moveLeadToDepartment } = await import('@lib/departmentRouting');
      moved = await moveLeadToDepartment({ leadId: lead._id, to: 'service', by: 'system', byName: actorName(access.user),
        why: `checked in at the Service desk by ${actorName(access.user) || 'staff'}` });
    }
    // Connected to the CRM: the day's appointment marked showed, the lead and timeline updated, the AI told.
    const visit = await recordShowroomVisit({ lead, dealerId: String(dealerId), user: access.user, checkedIn,
      department: entry.department || 'sales' });
    await DeskLogEntry.updateOne({ _id: entry._id }, { $set: { before: visit.before } });
    return json({ entry: { id: String(entry._id) }, appointment: visit.appointment, lead_id: String(lead._id),
      created: Boolean(body.new_customer), lead_moved: Boolean(moved?.moved) }, 201);
  } catch (error) {
    console.error('desk-log POST failed:', error?.message);
    return json({ message: 'Could not check the customer in' }, 500);
  }
}
