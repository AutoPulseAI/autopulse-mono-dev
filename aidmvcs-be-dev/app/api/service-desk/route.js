// GET /api/service-desk - the Service workspace (29 Nov 2026, local mockup for Betsy / Bibi).
//   ?dealer_id &start_date &end_date (dealer-local YYYY-MM-DD; default: last 30 days)
//   &list=appointments  -> { rows }  the CRM's service bookings + the DMS's service appointments (Service Appointments)
//   &list=reminders | recalls | at_risk | active | inactive  -> { rows }  (Service Appointments' "Show")
//   &list=drive  -> { rows }  service check-ins
// The numbers come from the same KPI code as the Reports page (app/lib/reporting/kpis), so they match it.
// Access: signed in with access to that dealer, and the 'service_workspace' feature visible to the caller - else 404.
import moment from 'moment-timezone';
import dbConnect from '@lib/mongodb';
import { requireDealerAccess } from '@lib/apiGuard.js';
import { isFeatureVisible } from '@lib/reporting/featureFlags.js';
import { isSuperAdmin } from '@lib/reporting/reportAccess.js';
import { REPORTS, parseFilterSpec } from '@lib/reporting/filters.js';
import { getDealerTimezone, isValidLocalDate } from '@lib/reporting/time.js';
import { evaluateKpi } from '@lib/reporting/registry.js';
import { collection, dealerForms, staffNames, windowFor } from '@lib/reporting/kpis/common.js';
import { dmsRecordsInRange } from '@lib/reporting/dealGross.js';
import DeskLogEntry from '@models/DeskLogEntry.js';
import Booking from '@models/Booking.js';
import Lead from '@models/Lead.js';
import Customer from '@models/Customer.js';

export const dynamic = 'force-dynamic';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const LISTS = {
  reminders: 'service.reminders_sent', at_risk: 'service.at_risk', active: 'service.active_customers',
  inactive: 'service.inactive_customers',
};
// Customer names for rows that carry only a customer_id (the AI's service events).
async function withNames(rows) {
  const ids = [...new Set(rows.map((r) => r.customer_id).filter((id) => /^[0-9a-f]{24}$/i.test(String(id || ''))))];
  if (!ids.length) return rows;
  const names = new Map((await Customer.find({ _id: { $in: ids } }).select('name').lean()).map((c) => [String(c._id), c.name || '']));
  return rows.map((r) => ({ ...r, customer: r.customer || names.get(String(r.customer_id)) || '' }));
}

const EVENT_LABEL = { MAINTENANCE_DUE: 'Maintenance due', RECALL_DETECTED: 'Recall', RECALL_REVIEW: 'Recall to check (staff)' };

function argsFor(dealerId, tz, from, to, extra = {}) {
  const parsed = parseFilterSpec({ from, to, ...extra }, { report: REPORTS.KPI_REPORTS, tz });
  return { dealerId: String(dealerId), from: parsed.spec.from, to: parsed.spec.to, tz, spec: parsed.spec };
}

async function kpi(id, args, ctx) {
  try {
    const ev = await evaluateKpi(id, args, ctx);
    return { count: ev.state === 'live' ? ev.count : null, state: ev.state, reason: ev.reason || null, rows: ev.rows || [] };
  } catch (error) {
    console.error(`[service-desk] ${id} failed:`, error?.message);
    return { count: null, state: 'error', reason: 'This number could not be computed.', rows: [] };
  }
}

// Service visits on the Service Drive (Desk Log entries with department service) in [start, end].
async function serviceVisits(dealerId, start, end) {
  const entries = await DeskLogEntry.find({ dealer_id: String(dealerId), department: 'service',
    checked_in_at: { $gte: start, $lte: end } }).sort({ checked_in_at: -1 }).limit(500).lean();
  const leads = new Map((await Lead.find({ _id: { $in: entries.map((e) => e.lead_id) } })
    .select('name phone customer_id vehicle_year vehicle_make vehicle_model').lean()).map((l) => [String(l._id), l]));
  const names = await staffNames(entries.map((e) => e.service?.advisor_id).filter(Boolean).map(String), {});
  return entries.map((e) => {
    const l = leads.get(String(e.lead_id)) || {};
    const car = [e.vehicle?.year, e.vehicle?.make, e.vehicle?.model].filter(Boolean).join(' ')
      || [l.vehicle_year, l.vehicle_make, l.vehicle_model].filter(Boolean).join(' ');
    return { id: String(e._id), lead_id: String(e.lead_id), customer_id: l.customer_id ? String(l.customer_id) : null,
      customer: l.name || '', phone: l.phone || '', at: e.checked_in_at, vehicle: car,
      advisor: e.service?.advisor_id ? names.get(String(e.service.advisor_id)) || null : null,
      reason: e.service?.reason || null, transport: e.service?.transport || null, ro_number: e.service?.ro_number || null,
      mileage: e.service?.mileage ?? null, note: (e.notes || []).at(-1)?.text || null };
  });
}

export async function GET(req) {
  const p = new URL(req.url).searchParams;
  const dealerId = p.get('dealer_id');
  await dbConnect();
  const guard = await requireDealerAccess(req, dealerId);
  if (guard.response) return guard.response;
  const caller = { user: guard.user, superAdmin: await isSuperAdmin(req, guard.user), dealerId };
  if (!isFeatureVisible('service_workspace', caller)) return json({ message: 'Not found' }, 404);
  try {
    const tz = await getDealerTimezone(dealerId);
    const today = moment.tz(tz).format('YYYY-MM-DD');
    const from = p.get('start_date') || moment.tz(tz).subtract(29, 'days').format('YYYY-MM-DD');
    const to = p.get('end_date') || today;
    if (!isValidLocalDate(from) || !isValidLocalDate(to) || from > to) {
      return json({ message: 'start_date / end_date must be YYYY-MM-DD, start first' }, 400);
    }
    const args = argsFor(dealerId, tz, from, to);
    const ctx = {};

    // Due & Reminders lists.
    const list = p.get('list');
    if (list === 'drive') {
      const w = await windowFor(args);
      return json({ tz, rows: await serviceVisits(dealerId, w.start, w.end) });
    }
    // One appointment list (29 Nov 2026): the CRM's service bookings and the DMS's service appointments (DealerVault
    // SV_APPT file) together, by appointment date. A DMS appointment with an RO Number has become a repair order.
    if (list === 'appointments') {
      const w = await windowFor(args);
      const bookings = await Booking.find({ dealer_id: { $in: dealerForms(dealerId) }, appointment_type: 'service',
        bookingDate: { $gte: w.start, $lte: w.end } }).sort({ bookingDate: 1 }).limit(1000).lean();
      const leadOf = new Map((await Lead.find({ _id: { $in: bookings.map((b) => b.lead_id).filter((id) => /^[0-9a-f]{24}$/i.test(String(id))) } })
        .select('customer_id vehicle_year vehicle_make vehicle_model').lean()).map((l) => [String(l._id), l]));
      const dms = await dmsRecordsInRange('serviceappointments', dealerId, w, ['Appointment Date'], { 'Full Name': 1,
        'Appointment Time': 1, Year: 1, Make: 1, Model: 1, 'Service Advisor Name': 1, Complaint: 1, 'Waiting Flag': 1,
        'Loaner Flag': 1, ro_number: 1, 'RO Number': 1, customer_id: 1, appointment_number: 1 });
      const flag = (v) => /^(y|yes|true|1)$/i.test(String(v || '').trim());
      const rows = [
        ...bookings.map((b) => { const l = leadOf.get(String(b.lead_id)) || {}; return { id: `crm-${b._id}`, from: 'CRM',
          day: moment(b.bookingDate).tz(tz).format('YYYY-MM-DD'), time: b.bookingTime || '', customer: b.customerName || '',
          phone: b.phone || '', lead_id: b.lead_id || null, customer_id: l.customer_id ? String(l.customer_id) : null,
          vehicle: [l.vehicle_year, l.vehicle_make, l.vehicle_model].filter(Boolean).join(' '), advisor: null,
          concern: b.notes || '', status: b.booking_status || 'pending', showed: b.showed ?? null, ro_number: null }; }),
        ...dms.map((a) => ({ id: `dms-${a._id}`, from: 'DMS', day: moment(a._at).tz(tz).format('YYYY-MM-DD'),
          time: a['Appointment Time'] || '', customer: a['Full Name'] || '', phone: '', lead_id: null,
          customer_id: a.customer_id ? String(a.customer_id) : null, vehicle: [a.Year, a.Make, a.Model].filter(Boolean).join(' '),
          advisor: a['Service Advisor Name'] || null, concern: a.Complaint || '',
          status: flag(a['Waiting Flag']) ? 'Waiting' : flag(a['Loaner Flag']) ? 'Loaner' : '',
          showed: null, ro_number: a['RO Number'] || a.ro_number || null })),
      ].sort((x, y) => (x.day + x.time).localeCompare(y.day + y.time));
      return json({ tz, rows });
    }
    if (list === 'recalls') {
      const w = await windowFor(args);
      const docs = await collection('ai_service_events').find({ dealer_id: { $in: dealerForms(dealerId) },
        type: { $in: ['RECALL_DETECTED', 'RECALL_REVIEW'] }, created_at: { $gte: w.start, $lte: w.end } })
        .sort({ created_at: -1 }).limit(500).toArray();
      return json({ tz, rows: await withNames(docs.map((d) => ({ id: String(d._id), type: EVENT_LABEL[d.type] || d.type, vin: d.vin || '',
        vehicle: [d.vehicle?.year, d.vehicle?.make, d.vehicle?.model].filter(Boolean).join(' '),
        customer_id: d.customer_id ? String(d.customer_id) : '', lead_id: d.lead_id ? String(d.lead_id) : '',
        summary: d.summary || '', status: d.status || '', at: d.created_at }))) });
    }
    if (!LISTS[list]) return json({ message: `list must be one of: appointments, drive, recalls, ${Object.keys(LISTS).join(', ')}` }, 400);
    const r = await kpi(LISTS[list], args, ctx);
    const rows = list === 'reminders' ? await withNames(r.rows.map((x) => ({ ...x, type: EVENT_LABEL[x.type] || x.type }))) : r.rows;
    return json({ tz, state: r.state, reason: r.reason, rows });
  } catch (error) {
    console.error('service-desk GET failed:', error?.message);
    return json({ message: 'Could not load the service list' }, 500);
  }
}
