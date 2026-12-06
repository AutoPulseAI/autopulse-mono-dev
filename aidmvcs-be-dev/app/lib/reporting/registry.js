// KPI registry (SOW 3 Deliverable A / SOW 8 "Define numerator, denominator, timestamp, status inclusion, source table,
// and exclusion logic for every KPI"; P1 plan item 1). Each KPI has a written definition and one evaluator that
// returns the exact record IDs behind the number, so a card, its drill-down list, a CSV and the daily email can't
// disagree: count = ids.length. The "Definitions" page is rendered from listKpis().
//
// 'existing' KPIs are today's dashboard numbers, computed with the same rules as the code that serves them now
// (that code is not changed). 'new' KPIs come from this folder.
import Booking from '../../models/Booking.js';
import Lead from '../../models/Lead.js';
import { repliedLeadIds } from '../contactedLeads.js';
import { bookingShowed, leadStatuses } from '../appointmentFunnel.js';
import { attributeAppointments } from './appointmentAttribution.js';
import { CUMULATIVE_BUCKETS, PAST_BUCKETS, replyCohorts } from './replyCohorts.js';
import { getDealerTimezone, localDayRange, toLocalDate } from './time.js';
import { DASHBOARDS, KIND, REPORT_KPIS, STATE } from './kpis/index.js';
import { median, pct } from './kpis/common.js';

const TZ_NOTE = 'Dealer-local calendar days (User.dealer_account_information.time_zone, default America/New_York).';

async function windowFor(args) {
  const tz = args.tz || await getDealerTimezone(args.dealerId);
  const from = toLocalDate(args.from, tz);
  const to = toLocalDate(args.to ?? args.from, tz);
  return { tz, from, to, ...localDayRange(from, to, tz) };
}

// One report run per (report, args) inside one runKpis call.
async function cached(ctx, key, fn) {
  if (!ctx.cache) ctx.cache = new Map();
  if (!ctx.cache.has(key)) ctx.cache.set(key, fn());
  return ctx.cache.get(key);
}

const replies = (args, ctx) => cached(ctx, 'reply_cohorts', () => replyCohorts(args));
const attribution = (args, ctx) => cached(ctx, `attr:${args.basis || 'created'}`,
  () => attributeAppointments({ ...args, basis: args.basis || 'created' }));

const unitIds = (report, pred) => report.units.filter(pred).map((u) => u.unit_key);

const KPIS = [
  // ---- existing dashboard numbers ------------------------------------------------------------------------------
  {
    id: 'leads.received', label: 'Leads received', grain: 'lead', status: 'existing', version: 1,
    dateBasis: 'Lead.createdAt (CRM "Lead Date")',
    numerator: 'Leads of the dealer whose createdAt is in the range.', denominator: null,
    exclusions: 'None.', source: ['leads'], usedBy: 'Dashboard "Today\'s Leads" / Total Leads (api/leads/stats)',
    evaluate: async (args) => {
      const w = await windowFor(args);
      const rows = await Lead.find({ dealer_id: String(args.dealerId), createdAt: { $gte: w.start, $lte: w.end } })
        .select('_id').lean();
      return rows.map((r) => String(r._id));
    },
  },
  {
    id: 'replies.leads_replied', label: 'Customer Replied (leads)', grain: 'lead', status: 'existing', version: 1,
    dateBasis: 'emails.timestamp of the customer message',
    numerator: 'Leads of the dealer (any lead date) with at least one inbound customer message in the range.',
    denominator: null,
    exclusions: 'Notes, the portal/ADF lead email (is_lead_email, ADF body), message_id "lead-..." (lead arrival).',
    source: ['emails', 'leads'], usedBy: 'Dashboard "Customer Replied" card (lib/contactedLeads.js repliedLeadIds)',
    evaluate: async (args) => {
      const w = await windowFor(args);
      const ids = (await Lead.find({ dealer_id: String(args.dealerId) }).select('_id').lean()).map((l) => l._id);
      return (await repliedLeadIds(ids, w.start, w.end)).map((r) => String(r._id));
    },
  },
  {
    id: 'appt.made', label: 'Appointments made', grain: 'booking', status: 'existing', version: 1,
    dateBasis: 'Booking.createdAt',
    numerator: 'Bookings of the dealer created in the range (any status).', denominator: null,
    exclusions: 'None (duplicates are counted; see appt.attr.total for the de-duplicated count).',
    source: ['bookings'], usedBy: 'Dashboard "Appointments Made" (lib/appointmentFunnel.js made)',
    evaluate: async (args) => {
      const w = await windowFor(args);
      const rows = await Booking.find({ dealer_id: String(args.dealerId), createdAt: { $gte: w.start, $lte: w.end } })
        .select('_id').lean();
      return rows.map((r) => String(r._id));
    },
  },
  {
    id: 'appt.scheduled', label: 'Appointments for these dates', grain: 'booking', status: 'existing', version: 1,
    dateBasis: 'Booking.bookingDate (dealer-local appointment day)',
    numerator: 'Bookings of the dealer set for a day in the range, not cancelled.', denominator: null,
    exclusions: 'booking_status cancelled.', source: ['bookings'],
    usedBy: 'Dashboard "Appointments for these dates" (lib/appointmentFunnel.js scheduled)',
    evaluate: async (args) => {
      const w = await windowFor(args);
      const rows = await Booking.find({ dealer_id: String(args.dealerId), booking_status: { $ne: 'cancelled' },
        bookingDate: { $gte: w.start, $lte: w.end } }).select('_id').lean();
      return rows.map((r) => String(r._id));
    },
  },
  {
    id: 'appt.shown', label: 'Showed', grain: 'booking', status: 'existing', version: 1,
    dateBasis: 'Booking.bookingDate',
    numerator: 'Scheduled bookings (appt.scheduled) marked showed, or completed, or whose lead is now Visited / '
      + 'Unsold / Sold / Sold Pending / Sold Delivered.',
    denominator: null,
    exclusions: 'Cancelled bookings. Note: the lead-status part reads the lead\'s CURRENT status.',
    source: ['bookings', 'leads'], usedBy: 'Dashboard "Showed" (lib/appointmentFunnel.js showed)',
    evaluate: async (args) => {
      const w = await windowFor(args);
      const scheduled = await Booking.find({ dealer_id: String(args.dealerId), booking_status: { $ne: 'cancelled' },
        bookingDate: { $gte: w.start, $lte: w.end } }).select('_id lead_id showed booking_status booked_after_arrival').lean();
      const status = await leadStatuses(scheduled.map((b) => b.lead_id));
      return scheduled.filter((b) => bookingShowed(b, status.get(String(b.lead_id)))).map((b) => String(b._id));
    },
  },

  // ---- new: customer reply cohorts (SOW 8B) ---------------------------------------------------------------------
  // SOW 8B: "Date ranges count unique customer-day pairs for daily activity and distinct customers for period totals;
  // label each basis clearly." The customer-day numbers say "customer-days"; the distinct one says "(distinct)".
  ...[
    ['replies.customers', 'Customer-days with a reply', 'All (customer, dealer-local day) pairs with a qualifying '
      + 'reply: a customer who replied on 3 days of the range is 3. The age groups add up to this. On one day it '
      + 'equals "Customers replied (distinct)".', () => true],
    ['replies.todays_leads', "Customer-days replied from today's leads", 'Customer-days whose reply lead was '
      + 'received the same local day (age 0).', (u) => u.bucket === 'd0'],
    ['replies.past_leads', 'Customer-days replied from past leads', 'Customer-days whose reply lead is 1+ days old '
      + '(including leads older than 90 days).', (u) => PAST_BUCKETS.includes(u.bucket)],
    ['replies.needs_review', 'Customer-days needing review', 'Customer-days whose reply could not be tied to one lead '
      + 'age (no / unknown / other-dealer lead, lead after reply, or two leads with different ages that day).',
    (u) => u.bucket === 'needs_review'],
    ['replies.age_7_plus', 'Customer-days replied, lead 7+ days old (overlapping)', 'Customer-days with lead age >= 7.',
      (u) => CUMULATIVE_BUCKETS.d7.includes(u.bucket)],
    ['replies.age_15_plus', 'Customer-days replied, lead 15+ days old (overlapping)', 'Customer-days with lead age '
      + '>= 15.', (u) => CUMULATIVE_BUCKETS.d15.includes(u.bucket)],
    ['replies.age_30_plus', 'Customer-days replied, lead 30+ days old (overlapping)', 'Customer-days with lead age '
      + '>= 30.', (u) => CUMULATIVE_BUCKETS.d30.includes(u.bucket)],
    ['replies.age_60_plus', 'Customer-days replied, lead 60+ days old (overlapping)', 'Customer-days with lead age '
      + '>= 60 (60-90 and older than 90).', (u) => CUMULATIVE_BUCKETS.d60.includes(u.bucket)],
    ['replies.age_60_90', 'Customer-days replied, lead 60-90 days old', 'Customer-days with lead age 60..90 (the last '
      + 'part of the AI\'s 91-day follow-up, agentic-upsell agent/cadence.py LAST_DAY = 90).',
    (u) => u.bucket === 'd60_90'],
    ['replies.age_over_90', 'Customer-days replied, lead older than 90 days (came back after follow-ups ended)',
      'Customer-days with lead age >= 91: the AI\'s follow-up (days 0-90) had ended; the customer came back on their '
      + 'own.', (u) => u.bucket === 'd91_plus'],
  ].map(([id, label, numerator, pred]) => ({
    id, label, grain: 'customer_day', status: 'new', version: 2,
    dateBasis: 'emails.timestamp of the reply; lead age from Lead.createdAt, both as dealer-local dates',
    numerator, denominator: null,
    exclusions: 'Staff / AI / automatic outbound messages, notes, the portal/ADF lead email, message_id "lead-...", '
      + 'the non-AI lead arrival row (contactedLeads.js isLeadArrivalRow). Customer = Customer.merged_into ?? '
      + 'Lead.customer_id ?? lead. Groups 0, 1-6, 7-14, 15-29, 30-59, 60-90, older than 90, needs review sum to the '
      + 'customer-days; the 7+/15+/30+/60+ cohorts overlap.',
    source: ['emails', 'leads', 'customers'], usedBy: 'Dealer dashboard reply section; daily email',
    evaluate: async (args, ctx) => unitIds(await replies(args, ctx), pred),
  })),
  {
    id: 'replies.distinct_customers', label: 'Customers replied (distinct)', grain: 'customer', status: 'new',
    version: 1, dateBasis: 'emails.timestamp of the reply (dealer-local days)',
    numerator: 'Distinct customers with at least one qualifying reply in the range, each customer once however many '
      + 'days they replied on (SOW 8B "distinct customers for period totals").', denominator: null,
    exclusions: 'As replies.customers.', source: ['emails', 'leads', 'customers'],
    usedBy: 'Dealer dashboard reply section ("Customers Replied (distinct)")',
    evaluate: async (args, ctx) => [...new Set((await replies(args, ctx)).units.map((u) => u.customer_key))],
  },
  {
    id: 'replies.inbound_messages', label: 'Inbound reply messages (on the dealer\'s leads)', grain: 'message',
    status: 'new', version: 2, dateBasis: 'emails.timestamp',
    numerator: 'Every qualifying inbound customer message in the range whose emails.lead_id is one of the dealer\'s '
      + 'leads (not de-duplicated). Same population as the Dashboard Messages card "received" (contactedLeads.js '
      + 'messageActivity: lead_id in the dealer\'s leads), with more exclusions - so never larger than it.',
    denominator: null, exclusions: 'As replies.customers; messages not on one of the dealer\'s leads are counted in '
      + 'replies.unlinked_messages instead.', source: ['emails', 'leads'],
    usedBy: 'Dealer dashboard reply section; daily email',
    evaluate: async (args, ctx) => (await replies(args, ctx)).rows.filter((r) => r.on_dealer_lead)
      .map((r) => r.email_id),
  },
  {
    id: 'replies.unlinked_messages', label: 'Inbound messages not on one of the dealer\'s leads', grain: 'message',
    status: 'new', version: 1, dateBasis: 'emails.timestamp',
    numerator: 'Qualifying inbound messages of the dealer (emails.dealer_id) in the range with no lead_id, a lead_id '
      + 'that is not a lead, or a lead of another dealer. Their customer-days are in "needs review". The Dashboard '
      + 'cannot see these (it selects messages by the dealer\'s lead ids).', denominator: null,
    exclusions: 'As replies.customers.', source: ['emails', 'leads'], usedBy: 'Dealer dashboard reply section',
    evaluate: async (args, ctx) => (await replies(args, ctx)).rows.filter((r) => !r.on_dealer_lead)
      .map((r) => r.email_id),
  },

  // ---- new: appointment attribution (SOW 8A) -------------------------------------------------------------------
  ...[
    ['appt.attr.total', 'Total appointments', 'Bookings in the range, each ID once, duplicates excluded.', null],
    ['appt.attr.ai', 'AI appointments', 'Booking.created_by = ai.', ['ai']],
    ['appt.attr.ai_assisted', 'AI-assisted appointments', 'created_by = staff and an AI message (sms/email, not a '
      + 'note, sent or delivered) went to the same lead before the booking was created.', ['ai_assisted']],
    ['appt.attr.human_only', 'Human-only appointments', 'created_by = staff with no such AI message.',
      ['human_only']],
    ['appt.attr.unknown', 'Unknown attribution', 'created_by missing or customer (public booking page), or the lead '
      + 'is gone.', ['unknown']],
    ['appt.attr.ai_influenced', 'AI-influenced appointments', 'AI + AI-assisted (a subtotal, not a category).',
      ['ai', 'ai_assisted']],
  ].map(([id, label, numerator, cats]) => ({
    id, label, grain: 'booking', status: 'new', version: 1,
    dateBasis: "Booking.createdAt (basis 'created', default) or Booking.bookingDate, not cancelled ('scheduled')",
    numerator, denominator: null,
    exclusions: 'Duplicate bookings: same lead + day + time, not cancelled - the lowest id counts. n8n / legacy '
      + 'auto replies never count as AI.',
    source: ['bookings', 'emails', 'leads'], usedBy: 'Appointments report; daily email',
    evaluate: async (args, ctx) => (await attribution(args, ctx)).rows
      .filter((r) => !cats || cats.includes(r.category)).map((r) => r.booking_id),
  })),
];

// ---- the Reports page KPIs (app/lib/reporting/kpis/*, one module per tab) ---------------------------------------
// state 'live' = computed now; 'blocked' (waits on other work, e.g. the Desk Log) and 'needs_data' (the data isn't
// recorded yet) are listed with their definitions and the reason, and never return a number.
for (const k of REPORT_KPIS) KPIS.push({ status: 'new', version: 1, state: STATE.LIVE, kind: KIND.COUNT, ...k });

// What the older (non-tab) KPIs' definitions come from.
for (const k of KPIS) {
  if (k.basedOn) continue;
  if (k.status === 'existing') k.basedOn = `Existing ${k.usedBy}.`;
  else if (k.id.startsWith('replies.')) k.basedOn = 'SOW §8B Deliverable F3: customer reply cohorts.';
  else if (k.id.startsWith('appt.attr.')) k.basedOn = 'SOW §8A Deliverable F2: appointment attribution.';
}

const BY_ID = new Map(KPIS.map((k) => [k.id, k]));

function definition(k) {
  const def = { ...k, timezone: TZ_NOTE };
  delete def.evaluate;
  if (!def.state) def.state = STATE.LIVE;
  return def;
}

export { DASHBOARDS, STATE, KIND };

export function listDashboards() {
  return DASHBOARDS.map((d) => ({ ...d }));
}

// The KPIs of one Reports tab, in registry order.
export function kpisForDashboard(dashboard) {
  return KPIS.filter((k) => k.dashboard === dashboard).map(definition);
}

const FILTER_KEYS = ['source', 'lead_source', 'assigned_to', 'actor', 'appointment_type', 'channel'];

// Filters the caller set that this KPI can't apply (shown next to its number; never silently dropped).
export function ignoredFilters(k, spec = {}) {
  return FILTER_KEYS.filter((f) => spec[f] != null && !(Array.isArray(spec[f]) && !spec[f].length)
    && !(k.filters || []).includes(f));
}

function groupCounts(rows, by) {
  const m = new Map();
  for (const r of rows) {
    const key = r._g?.[by] ?? 'Unknown';
    m.set(key, (m.get(key) || 0) + 1);
  }
  return [...m.entries()].map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || String(a.key).localeCompare(String(b.key)));
}

function dayCounts(rows) {
  const m = {};
  for (const r of rows) if (r._day) m[r._day] = (m[r._day] || 0) + 1;
  return m;
}

/**
 * Evaluate a Reports-page KPI with its rows. args: { dealerId, from, to, tz, spec, now }.
 * @returns {Promise<{id, state, reason?, kind, grain, unit, value, count, ids, numerator?, denominator?, rows,
 *   denominatorRows?, breakdowns, trend, ignored_filters}>}
 */
export async function evaluateKpi(id, args, ctx = {}) {
  const k = BY_ID.get(id);
  if (!k) throw new Error(`unknown KPI "${id}"`);
  const base = { id, state: k.state || STATE.LIVE, kind: k.kind || KIND.COUNT, grain: k.grain, unit: k.unit || null,
    ignored_filters: ignoredFilters(k, args.spec || {}) };
  if (base.state !== STATE.LIVE) {
    return { ...base, reason: k.reason, value: null, count: null, ids: null, rows: null, breakdowns: {}, trend: null };
  }
  const out = await k.evaluate({ ...args, spec: args.spec || {} }, ctx);
  const rows = Array.isArray(out) ? out.map((i) => ({ id: String(i), _g: {} })) : out.rows;
  const ids = rows.map((r) => String(r.id));
  if (new Set(ids).size !== ids.length) throw new Error(`${id}: duplicate row ids`);
  const res = { ...base, count: ids.length, ids, rows, breakdowns: {}, trend: k.trend ? dayCounts(rows) : null };
  if (res.kind === KIND.RATE) {
    const den = out.denominatorRows || [];
    const denIds = new Set(den.map((r) => String(r.id)));
    if (!ids.every((i) => denIds.has(i))) throw new Error(`${id}: numerator not inside denominator`);
    res.denominatorRows = den;
    res.numerator = { count: ids.length };
    res.denominator = { count: den.length, ids: den.map((r) => String(r.id)) };
    res.value = pct(ids.length, den.length);
  } else if (res.kind === KIND.MEDIAN) {
    res.value = median(rows.map((r) => Number(r.minutes)));
  } else {
    res.value = ids.length;
  }
  for (const by of k.breakdowns || []) res.breakdowns[by] = groupCounts(rows, by);
  return res;
}

// Whether a KPI's records are tied to leads (its rows carry lead_id, or lead_ids for customer rows): only those
// numbers open the Leads list (/dealer/leads?report_kpi=<id>). Import errors, clicks, campaign totals... are not.
export function isLeadLinked(def) {
  return Boolean(def && def.dashboard && (def.state || STATE.LIVE) === STATE.LIVE
    && (def.columns || []).some(([key]) => key === 'lead_id' || key === 'lead_ids'));
}

// Definitions only (no functions), for the Definitions page and CSV.
export function listKpis() {
  return KPIS.map(definition);
}

export function getKpi(id) {
  const k = BY_ID.get(id);
  return k ? definition(k) : null;
}

/**
 * @param {string} id
 * @param {{dealerId: string, from: string, to?: string, filters?: object, basis?: string, tz?: string}} args
 * @returns {Promise<{id: string, grain: string, ids: string[], count: number}>}
 */
export async function runKpi(id, args, ctx = {}) {
  const k = BY_ID.get(id);
  if (!k) throw new Error(`unknown KPI "${id}"`);
  if (k.dashboard) {
    const r = await evaluateKpi(id, args, ctx);
    const { rows, denominatorRows, ...rest } = r; // eslint-disable-line no-unused-vars
    return rest;
  }
  const ids = await k.evaluate(args, ctx);
  return { id, grain: k.grain, ids, count: ids.length };
}

export async function runKpis(ids, args) {
  const ctx = {};
  const out = {};
  for (const id of ids) out[id] = await runKpi(id, args, ctx);
  return out;
}

