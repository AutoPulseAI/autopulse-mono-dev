// The Desk Log's headline cards (Betsy's Desk Log design): Internet Leads, Phone Ups, Walk-Ins, Appointments Set,
// Appointments Showed, Sold Pending, Sold Delivered, Dealership Action Required, Closed Lost - each for today and
// month to date, in the dealer's time. Each card IS a Reports number (app/lib/reporting), counted by it and opening
// its leads on the Leads page (/dealer/leads?report_kpi=..., like every Dashboard and Reports number), so the card
// and the list it opens always agree.
import moment from 'moment-timezone';
import { evaluateKpi } from '../reporting/registry.js';
import { validDepartment } from '../departmentNames.js';
import { dmsRecordsInRange } from '../reporting/dealGross.js';
import { localDayRange } from '../reporting/time.js';

// key -> the Reports number it is, and for the lead types the group of "Leads received" by lead type.
export const CARDS = Object.freeze([
  { key: 'internet', label: 'Internet Leads', kpi: 'exec.leads_received', by: 'up_type', group: 'Internet' },
  { key: 'phone', label: 'Phone Ups', kpi: 'exec.leads_received', by: 'up_type', group: 'Phone' },
  // 18 Nov 2026: also a customer already in the CRM who walked in with no appointment (checked in on the Desk Log).
  { key: 'walk_in', label: 'Walk-Ins', kpi: 'sales.walk_ins' },
  { key: 'appts_set', label: 'Appointments Set', kpi: 'exec.appointments_set' },
  { key: 'appts_showed', label: 'Appointments Showed', kpi: 'exec.shown' },
  { key: 'sold_pending', label: 'Sold Pending', kpi: 'sales.proxy_sold_pending' },
  { key: 'sold_delivered', label: 'Sold Delivered', kpi: 'sales.proxy_sold_delivered' },
  { key: 'action_required', label: 'Dealership Action Required', kpi: 'sales.proxy_action_required' },
  { key: 'closed_lost', label: 'Closed Lost', kpi: 'sales.proxy_closed_lost' },
]);
// The Reports numbers the cards open (the Leads page lets a Desk Log user open these).
export const CARD_KPIS = Object.freeze(new Set(CARDS.map((c) => c.kpi)));

async function countsFor(args) {
  const ctx = {};
  const results = new Map();
  for (const id of CARD_KPIS) results.set(id, await evaluateKpi(id, args, ctx));
  return Object.fromEntries(CARDS.map((c) => {
    const r = results.get(c.kpi);
    const n = c.by ? (r.breakdowns?.[c.by] || []).find((g) => g.key === c.group)?.count : r.count;
    return [c.key, n ?? 0];
  }));
}

/** The Leads page list behind a card: the dealer-local days from..to as instants, as the Reports links send them. */
export function cardLink(card, { from, to, tz, department = null }) {
  const q = new URLSearchParams({ report_kpi: card.kpi });
  // The Desk Log's Department filter (18 Nov 2026): the list behind the card is that department's too.
  if (department) q.set('report_filters', new URLSearchParams({ department }).toString());
  q.set('startDate', moment.tz(from, 'YYYY-MM-DD', tz).startOf('day').toISOString());
  q.set('endDate', moment.tz(to, 'YYYY-MM-DD', tz).endOf('day').toISOString());
  if (card.by) {
    q.set('report_by', card.by);
    q.set('report_group', card.group);
  }
  return `/dealer/leads?${q.toString()}`;
}

/**
 * { today, mtd, day } for the day `day` (dealer-local YYYY-MM-DD, default today) and its month up to that day.
 * department: the Desk Log's Department filter (sales / service / parts; 18 Nov 2026) - every card counts that
 * department's leads only, the same way the Dashboard's department picker does. Empty = every department.
 */
export async function deskLogCards(dealerId, tz, day = null, department = null) {
  const d = day || moment.tz(tz).format('YYYY-MM-DD');
  const dept = validDepartment(department);
  const spec = dept ? { department: dept } : {};
  const monthStart = moment.tz(d, 'YYYY-MM-DD', tz).startOf('month').format('YYYY-MM-DD');
  const [today, mtd] = await Promise.all([
    countsFor({ dealerId, tz, from: d, to: d, spec }),
    countsFor({ dealerId, tz, from: monthStart, to: d, spec }),
  ]);
  const cards = CARDS.map(({ key, label, ...card }) => ({ key, label, today: today[key],
    mtd: mtd[key], today_link: cardLink(card, { from: d, to: d, tz, department: dept }),
    mtd_link: cardLink(card, { from: monthStart, to: d, tz, department: dept }) }));
  if (dept !== 'service') return { day: d, department: dept, cards };
  // The Service Desk Log (29 Nov 2026 mockup): a service visit isn't sold, so Sold Pending / Sold Delivered give way
  // to the dealer's repair orders from the DMS (DealerVault SV file: "Open Date" / "Close Date"), in the same places
  // and colours. The DMS file arrives once a day, so today's number fills in after the next import.
  const ros = await serviceRoCounts(dealerId, tz, d, monthStart);
  return { day: d, department: dept, cards: cards.map((c) => {
    if (c.key === 'sold_pending') return { key: 'ro_opened', label: 'Repair Orders Opened', ...ros.opened };
    if (c.key === 'sold_delivered') return { key: 'ro_closed', label: 'Repair Orders Closed', ...ros.closed };
    return c;
  }) };
}

async function serviceRoCounts(dealerId, tz, day, monthStart) {
  const win = (from, to) => ({ tz, ...localDayRange(from, to, tz) });
  const count = async (field, from, to) => (await dmsRecordsInRange('repairorders', dealerId, win(from, to), [field])).length;
  const link = '/dealer/service';
  return {
    opened: { today: await count('Open Date', day, day), mtd: await count('Open Date', monthStart, day), today_link: link, mtd_link: link },
    closed: { today: await count('Close Date', day, day), mtd: await count('Close Date', monthStart, day), today_link: link, mtd_link: link },
  };
}
