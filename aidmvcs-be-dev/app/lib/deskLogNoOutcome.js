import moment from 'moment-timezone';
import DeskLogEntry from '../models/DeskLogEntry.js';
import Lead from '../models/Lead.js';
import Notification from '../models/Notification.js';
import User from '../models/User.js';
import { roleHolders } from './notify.js';

export const KIND = 'desk_no_outcome';
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function closingToday(info, tz, now) {
  const local = moment(now).tz(tz);
  const day = info?.weekly_availability?.[DAYS[local.day()]];
  if (!day?.active || !day.end) return null;
  const close = moment.tz(`${local.format('YYYY-MM-DD')} ${day.end}`, ['YYYY-MM-DD h:mm A', 'YYYY-MM-DD H:mm'], tz);
  return close.isValid() ? close : null;
}

export async function deskLogNoOutcomeCheck({ now = new Date() } = {}) {
  const dealers = await User.find({ 'dealer_account_information.store_name': { $exists: true }, account_status: { $ne: 'deactivated' } })
    .select('dealer_account_information.time_zone dealer_account_information.weekly_availability').lean();
  let sent = 0;
  for (const dealer of dealers) {
    const info = dealer.dealer_account_information || {};
    const tz = info.time_zone || 'America/New_York';
    const close = closingToday(info, tz, now);
    const local = moment(now).tz(tz);
    if (close ? local.isBefore(close) : local.hour() < 21) continue;
    const dealerId = String(dealer._id);
    const day = local.format('YYYY-MM-DD');
    if (await Notification.exists({ dealer_id: dealerId, kind: KIND, key: { $regex: `^${day}:` } })) continue;
    const visits = await DeskLogEntry.find({ dealer_id: dealerId, is_deleted: { $ne: true }, outcome: { $in: [null, ''] },
      checked_in_at: { $gte: local.clone().startOf('day').toDate(), $lte: local.clone().endOf('day').toDate() } })
      .select('lead_id department').lean();
    if (!visits.length) continue;
    const leads = new Map((await Lead.find({ _id: { $in: visits.map((v) => v.lead_id) } }).select('name first_name last_name').lean())
      .map((l) => [String(l._id), l.name || [l.first_name, l.last_name].filter(Boolean).join(' ')]));
    const href = `/dealer/desk-log?day=${day}&view=no_outcome`;
    const byDept = new Map();
    for (const v of visits) {
      const dept = v.department === 'service' ? 'service' : 'sales';
      if (!byDept.has(dept)) byDept.set(dept, await roleHolders(dealerId, dept, ['manager', 'gm']));
      const name = leads.get(String(v.lead_id)) || 'A customer';
      const docs = byDept.get(dept).map((id) => ({ dealer_id: dealerId, user_id: id, kind: KIND, key: `${day}:${v._id}`, lead_id: v.lead_id,
        name, text: `Checked in today on the Desk Log with no outcome recorded (Sold Pending, Sold Delivered or Unsold).`, href, at: now }));
      if (docs.length) { await Notification.insertMany(docs); sent += docs.length; }
    }
  }
  return { sent };
}
