import moment from 'moment-timezone';
import mongoose from 'mongoose';
import Notification from '../models/Notification.js';
import User from '../models/User.js';
import { roleHolders } from './notify.js';

export const KIND = 'ai_repairs';

export async function repairBell({ now = new Date() } = {}) {
  const db = mongoose.connection.db;
  const since = new Date(now.getTime() - 24 * 3600e3);
  const rows = await db.collection('ai_repairs').aggregate([{ $match: { at: { $gte: since } } },
    { $group: { _id: { dealer: '$dealer_id', kind: '$kind' }, n: { $sum: 1 } } }]).toArray();
  const byDealer = new Map();
  for (const r of rows) {
    const d = byDealer.get(r._id.dealer) || {};
    d[r._id.kind] = r.n;
    byDealer.set(r._id.dealer, d);
  }
  let sent = 0;
  for (const [dealerId, counts] of byDealer) {
    if (!mongoose.isValidObjectId(String(dealerId))) continue;
    const dealer = await User.findById(dealerId).select('dealer_account_information.time_zone').lean();
    const tz = dealer?.dealer_account_information?.time_zone || 'America/New_York';
    const local = moment(now).tz(tz);
    if (local.hour() < 8) continue;
    const day = local.format('YYYY-MM-DD');
    if (await Notification.exists({ dealer_id: String(dealerId), kind: KIND, key: day })) continue;
    const touches = counts.cadence_touch || 0;
    const calls = counts.call_task || 0;
    const ids = [...new Set([...(await roleHolders(String(dealerId), 'sales', ['gm', 'manager']))])];
    if (!ids.length) continue;
    await Notification.insertMany(ids.map((id) => ({ dealer_id: String(dealerId), user_id: id, kind: KIND, key: day, lead_id: null,
      name: 'Follow-up check',
      text: `In the last 24 hours ${touches + calls} lead(s) had no next step and were repaired: ${touches} AI follow-up(s), ${calls} call task(s).`,
      at: now })));
    sent += ids.length;
  }
  return { sent };
}
