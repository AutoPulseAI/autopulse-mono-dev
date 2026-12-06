// Lead source report (SOW 8 Deliverable F, gap G-040; KPI dictionary A-F 3.7). The funnel per source (leads ->
// replied -> appointments -> shown -> CRM sold) uses the same KPIs as the other tabs, grouped by the lead's provider
// (app/lib/reporting/normalize.js normalizeProvider: CarGurus variants roll up to "CarGurus", campaign_<name> to
// "Campaign"). Spend-based numbers (CPL, cost per appointment / sale, ROI) need spend data and show that instead.
import {
  BOOKING_COLUMNS, BOOKING_FILTERS, KIND, LEAD_COLUMNS, LEAD_FILTERS, REPLY_FILTERS, STATE, collection, dealerForms,
  firstStatusChangeLeads, leadRowsForIds, leadsReceived, localDateTime, localDay, notYet, replies, windowFor,
} from './common.js';
import { matchedDealGross } from '../dealGross.js';
import { statusRegexFor } from '../normalize.js';
import Vehicle from '../../../models/Vehicle.js';
import { NO_SHOW_TEXT, SHOWN_BASIS, SHOWN_TEXT, shared } from './executive.js';

const D = 'lead_source';
const BY = ['lead_source'];

const clickKpi = (id, label, coll, numerator) => ({
  id, label, dashboard: D, grain: 'click', kind: KIND.COUNT, dateBasis: `${coll}.clickedAt`,
  numerator, denominator: null, inclusions: 'Clicks on AutoPulse short links.', exclusions: 'Clicks flagged as bots '
    + '(isBot).', source: [coll], filters: [],
  columns: [['click_id', 'Click ID'], ['clicked_at', 'When'], ['link', 'Link'], ['vin', 'VIN']],
  evaluate: async (args) => {
    const w = await windowFor(args);
    const docs = await collection(coll).find({ dealer_id: { $in: dealerForms(args.dealerId) },
      isBot: { $ne: true }, clickedAt: { $gte: w.start, $lte: w.end } },
    { projection: { clickedAt: 1, shortCode: 1, originalUrl: 1, vin: 1 } }).sort({ clickedAt: 1, _id: 1 }).toArray();
    return { rows: docs.map((d) => ({ id: String(d._id), click_id: String(d._id),
      clicked_at: localDateTime(d.clickedAt, w.tz), link: d.originalUrl || d.shortCode || '', vin: d.vin || '',
      _day: localDay(d.clickedAt, w.tz), _g: {} })) };
  },
});

// Inventory report (Betsy, 25 Nov 2026: "I have an aged unit, I want to see how many leads I got on this aged unit").
// The cars in stock now (the latest feed still has them), each with its days in stock: the feed's Age when it sends
// one, else the days since the car first came in the feed.
export async function carsInStock(dealerId, now = new Date()) {
  const cars = await Vehicle.collection.find({ dealerId: String(dealerId), removedAt: null },
    { projection: { vin: 1, stockNumber: 1, stocknumber: 1, stock_number: 1, year: 1, make: 1, model: 1, age: 1,
      createdAt: 1 } }).toArray();
  const byVin = new Map();
  for (const c of cars) {
    const vin = String(c.vin || '').trim().toUpperCase();
    if (!vin) continue;
    const stock = String(c.stockNumber || c.stocknumber || c.stock_number || '').trim();
    // The import stores the feed's Age as the in-stock date when it reads as a date (lib/import.js), else a number
    // of days; with neither, the day the car first came in the feed.
    const daysSince = (d) => Math.max(0, Math.floor((now - d) / 86400000));
    const ageDate = c.age instanceof Date ? c.age : null;
    const feedAge = typeof c.age === 'number' ? c.age : Number.NaN;
    const days = ageDate && !Number.isNaN(ageDate.getTime()) ? daysSince(ageDate)
      : Number.isFinite(feedAge) && feedAge >= 0 && feedAge < 5000 ? Math.round(feedAge)
        : c.createdAt ? daysSince(new Date(c.createdAt)) : null;
    const car = [c.year, c.make, c.model].filter(Boolean).join(' ');
    byVin.set(vin, { vin, stock, car, days,
      label: [stock ? `#${stock}` : vin, car, days == null ? null : `${days} days in stock`].filter(Boolean).join(' · ') });
  }
  return byVin;
}

const spend = (id, label, numerator, denominator) => notYet(STATE.NEEDS_DATA, {
  id, label, dashboard: D, grain: 'source', dateBasis: 'month of spend', numerator, denominator,
  exclusions: 'n/a', source: ['source_spend (does not exist)'],
  reason: 'Needs spend data: there is no spend per source anywhere yet (a monthly spend entry per source).',
});

export const LEAD_SOURCE_KPIS = [
  {
    id: 'source.leads', label: 'Leads', dashboard: D, grain: 'lead', kind: KIND.COUNT, dateBasis: 'Lead.createdAt',
    numerator: 'Leads received in the range, by provider.', denominator: null, inclusions: 'Every lead.',
    exclusions: 'None. Leads with no lead source are "Unknown".', source: ['leads'], filters: LEAD_FILTERS,
    breakdowns: BY, columns: LEAD_COLUMNS,
    evaluate: async (args, ctx) => ({ rows: await shared.leadsReceivedRows(args, ctx) }),
  },
  {
    id: 'source.replied_leads', label: 'Replied', dashboard: D, grain: 'lead', kind: KIND.COUNT,
    dateBasis: 'emails.timestamp of the reply', numerator: 'Leads (any lead date) whose customer sent a qualifying '
      + 'reply in the range, by the lead\'s provider (replyCohorts rows, distinct lead).', denominator: null,
    inclusions: 'As Customers replied.', exclusions: 'Replies with no lead link, a deleted lead or another '
      + 'dealer\'s lead (only the dealer\'s own leads are listed).', source: ['emails', 'leads'],
    filters: REPLY_FILTERS, breakdowns: BY, columns: LEAD_COLUMNS,
    evaluate: async (args, ctx) => {
      const report = await replies(args, ctx);
      const ids = [...new Set(report.rows.filter((r) => r.on_dealer_lead).map((r) => r.lead_id))];
      return { rows: await leadRowsForIds(ids, args, ctx) };
    },
  },
  {
    id: 'source.appointments', label: 'Appointments set', dashboard: D, grain: 'booking', kind: KIND.COUNT,
    dateBasis: 'Booking.createdAt', numerator: 'Bookings set in the range, by the lead\'s provider.',
    denominator: null, inclusions: 'Any status.', exclusions: 'Duplicate bookings.', source: ['bookings', 'leads'],
    filters: BOOKING_FILTERS, breakdowns: BY, columns: BOOKING_COLUMNS,
    evaluate: async (args, ctx) => ({ rows: await shared.apptSetRows(args, ctx) }),
  },
  {
    id: 'source.shown', label: 'Shown (recorded)', dashboard: D, grain: 'booking', kind: KIND.COUNT,
    dateBasis: 'Booking.bookingDate', numerator: `${SHOWN_TEXT} By the lead's provider.`, denominator: null,
    inclusions: 'As exec.shown.', basedOn: SHOWN_BASIS,
    exclusions: 'Cancelled; duplicates.', source: ['bookings', 'leads'], filters: BOOKING_FILTERS, breakdowns: BY,
    columns: BOOKING_COLUMNS, evaluate: async (args, ctx) => ({ rows: await shared.shownRows(args, ctx) }),
  },
  // Appointments missed / upcoming (13 Nov 2026 meeting). Missed = the no-shows: appointments in the range marked a
  // no-show (the user, 17 Nov 2026: "appointments missed are basically those appointments that are no-show"). A past
  // appointment nobody recorded an outcome for is not missed (owner, 10 Nov 2026: not a no-show). Upcoming = "active
  // appointments that are scheduled for the future but within the time frame selected" (Betsy): an appointment on
  // 1 Dec is not upcoming in a 1-13 Nov report; run 1 Nov - 31 Dec to see December's.
  {
    id: 'source.missed', label: 'Appointments missed (no-show)', dashboard: D, grain: 'booking', kind: KIND.COUNT,
    dateBasis: 'Booking.bookingDate', numerator: `${NO_SHOW_TEXT} By the lead's provider.`, denominator: null,
    inclusions: 'As appointments.no_show.', exclusions: 'Cancelled; shown; past with no outcome recorded; duplicates.',
    source: ['bookings', 'leads'], filters: BOOKING_FILTERS, breakdowns: BY, columns: BOOKING_COLUMNS,
    evaluate: async (args, ctx) => ({ rows: await shared.noShowRows(args, ctx) }),
  },
  {
    id: 'source.upcoming', label: 'Upcoming appointments', dashboard: D, grain: 'booking', kind: KIND.COUNT,
    dateBasis: 'Booking.bookingDate', numerator: 'Active appointments scheduled in the range whose date and time have '
      + 'not passed yet (dealer time zone) and with no outcome yet, by the lead\'s provider. Changes as time passes: an '
      + 'upcoming appointment becomes shown or missed.', denominator: null, inclusions: 'Pending / confirmed, in the future.',
    exclusions: 'Cancelled; already shown or marked no-show; outside the range; duplicates.', source: ['bookings', 'leads'],
    filters: BOOKING_FILTERS, breakdowns: BY, columns: BOOKING_COLUMNS,
    evaluate: async (args, ctx) => ({ rows: await shared.upcomingRows(args, ctx) }),
  },
  {
    id: 'source.crm_sold', label: 'CRM sold', dashboard: D, grain: 'lead', kind: KIND.COUNT,
    dateBasis: 'ActivityLog.at of the first sold status change', numerator: 'Leads first set to a sold status in the '
      + 'range, by provider.', denominator: null, inclusions: 'As exec.crm_sold.', exclusions: 'As exec.crm_sold.',
    source: ['activitylogs', 'leads'], filters: LEAD_FILTERS, breakdowns: BY,
    columns: [...LEAD_COLUMNS, ['changed_at', 'Sold on']],
    evaluate: async (args, ctx) => ({ rows: await shared.soldRows(args, ctx) }),
  },
  ...[['source.sold_pending', 'Sold Pending', 'SOLD_PENDING'], ['source.sold_delivered', 'Sold Delivered', 'SOLD_DELIVERED']].map(([id, label, group]) => ({
    id, label, dashboard: D, grain: 'lead', kind: KIND.COUNT,
    dateBasis: `ActivityLog.at of the first change to ${label}`, numerator: `Leads first set to ${label} in the range, by provider.`,
    denominator: null, inclusions: `Any spelling of ${label}.`, exclusions: 'A lead set to it again later is counted once.',
    source: ['activitylogs', 'leads'], filters: LEAD_FILTERS, breakdowns: BY,
    columns: [...LEAD_COLUMNS, ['changed_at', `${label} on`]],
    evaluate: async (args, ctx) => ({ rows: await firstStatusChangeLeads(args, ctx, id, statusRegexFor([group])) }),
  })),
  {
    id: 'source.tracked_campaign_leads', label: 'Leads by campaign (tracking code)', dashboard: D, grain: 'lead',
    kind: KIND.COUNT, dateBasis: 'Lead.createdAt', numerator: 'Leads received in the range that carry one of the '
      + 'dealer\'s campaigns (Lead.campaign: tagged on arrival when the sub-source or lead source is the campaign\'s '
      + 'tracking code, or set by staff), by campaign.', denominator: null,
    inclusions: 'Leads with a campaign.', exclusions: 'Leads with no campaign.',
    source: ['leads', 'leadsourcelists'], filters: LEAD_FILTERS, breakdowns: ['tracked_campaign'], columns: LEAD_COLUMNS,
    evaluate: async (args, ctx) => ({ rows: (await shared.leadsReceivedRows(args, ctx))
      .filter((r) => r._g.tracked_campaign && r._g.tracked_campaign !== 'No campaign') }),
  },
  {
    id: 'source.campaign_leads', label: 'Campaign leads', dashboard: D, grain: 'lead', kind: KIND.COUNT,
    dateBasis: 'Lead.createdAt', numerator: 'Leads received in the range whose lead source is "campaign_<name>" '
      + '(created by a campaign, worker/campaignWorker.js), by campaign name.', denominator: null,
    inclusions: 'Name-based: a renamed campaign shows under its old name.', exclusions: 'Other leads.',
    source: ['leads'], filters: LEAD_FILTERS, breakdowns: ['campaign'], columns: LEAD_COLUMNS,
    evaluate: async (args, ctx) => {
      const leads = await shared.leadsReceivedRows(args, ctx);
      const all = await leadsReceived(args, ctx);
      const campaign = new Map(all.filter((l) => /^campaign_/i.test(String(l.lead_source || '')))
        .map((l) => [String(l._id), String(l.lead_source).replace(/^campaign_/i, '') || '(no name)']));
      return { rows: leads.filter((r) => campaign.has(r.id))
        .map((r) => ({ ...r, _g: { ...r._g, campaign: campaign.get(r.id) } })) };
    },
  },
  {
    id: 'source.leads_by_car', label: 'Leads by car in stock', dashboard: D, grain: 'lead', kind: KIND.COUNT,
    dateBasis: 'Lead.createdAt', numerator: 'Leads received in the range about a car the dealer has in stock now '
      + '(the lead\'s VIN, or a vehicle of interest added to it), by car: stock #, year make model, days in stock.',
    denominator: null, inclusions: 'Cars the latest inventory feed still has.',
    exclusions: 'Leads with no VIN, or about a car no longer in stock.', source: ['leads', 'vehicles'],
    filters: LEAD_FILTERS, breakdowns: ['car'], columns: [...LEAD_COLUMNS, ['stock', 'Stock #'], ['car', 'Car'],
      ['days_in_stock', 'Days in stock']],
    evaluate: async (args, ctx) => {
      const leads = await leadsReceived(args, ctx);
      const stock = await carsInStock(args.dealerId);
      const carOf = new Map();
      for (const l of leads) {
        const vins = [l.vin, ...(l.vehicles_of_interest || []).map((v) => v?.vin)]
          .map((v) => String(v || '').trim().toUpperCase()).filter(Boolean);
        const hit = vins.map((v) => stock.get(v)).find(Boolean);
        if (hit) carOf.set(String(l._id), hit);
      }
      const rows = await shared.leadsReceivedRows(args, ctx);
      return { rows: rows.filter((r) => carOf.has(r.id)).map((r) => {
        const c = carOf.get(r.id);
        return { ...r, stock: c.stock, car: c.car, days_in_stock: c.days ?? '', _g: { ...r._g, car: c.label } };
      }) };
    },
  },
  clickKpi('source.vdp_clicks', 'Vehicle page clicks', 'vehicleclicks', 'Clicks on vehicle (VDP) short links in the '
    + 'range.'),
  clickKpi('source.website_clicks', 'Website clicks', 'dealerwebsiteclicks', 'Clicks on dealer website short links in '
    + 'the range.'),
  spend('source.cost_per_lead', 'Cost per lead', 'Spend per source.', 'Leads per source.'),
  spend('source.cost_per_appointment', 'Cost per appointment', 'Spend per source.', 'Appointments per source.'),
  spend('source.cost_per_sale', 'Cost per sale', 'Spend per source.', 'Sales per source.'),
  spend('source.roi', 'ROI', 'Gross from sales per source minus spend.', 'Spend per source.'),
  {
    // DealerVault deals matched to their lead (dealGross.js: same VIN, phone or email; the latest lead before the deal).
    id: 'source.dms_sales', label: 'DMS sales by source', dashboard: D, grain: 'deal', kind: KIND.COUNT,
    dateBasis: 'Deal "Contract Date" (else "Delivery Date")',
    numerator: 'DMS deals dated in the range and matched to a lead (same VIN, phone or email), by the lead\'s provider.',
    denominator: null, exclusions: 'Deals with no matching lead (no source to give them).', source: ['deals', 'leads'],
    filters: [], breakdowns: ['lead_source'],
    columns: [...LEAD_COLUMNS, ['deal_number', 'Deal #'], ['sold_on', 'Sold'], ['total_gross', 'Total gross']],
    evaluate: async (args, ctx) => {
      const w = await windowFor(args);
      const { matched } = await matchedDealGross(args.dealerId, w);
      const byLead = new Map(matched.map((m) => [m.lead_id, m]));
      const leadRowsById = new Map((await leadRowsForIds(matched.map((m) => m.lead_id), args, ctx)).map((r) => [r.id, r]));
      return { rows: matched.filter((m) => leadRowsById.has(m.lead_id)).map((m) => ({ ...leadRowsById.get(m.lead_id),
        id: `${m.lead_id}:${m.deal_number}`, deal_number: m.deal_number || '', sold_on: localDay(m.date, w.tz),
        total_gross: m.total, _day: localDay(m.date, w.tz) })) };
    },
  },
];
