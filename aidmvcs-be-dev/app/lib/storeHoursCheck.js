import Notification from '../models/Notification.js';
import User from '../models/User.js';
import { roleHolders } from './notify.js';

export const KIND = 'store_hours';
const EVERY = 30 * 24 * 60 * 60 * 1000;
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

export function validZone(name) {
  if (typeof name !== 'string' || !name.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: name.trim() });
    return true;
  } catch {
    return false;
  }
}

export function hoursMissing(info) {
  const weekly = info?.weekly_availability;
  const anyDay = weekly && typeof weekly === 'object' && DAYS.some((d) => weekly[d]?.active && weekly[d]?.start && weekly[d]?.end);
  const missing = [];
  if (!anyDay) missing.push('store hours');
  if (!validZone(info?.time_zone)) missing.push('time zone');
  return missing;
}

export async function storeHoursCheck({ now = new Date() } = {}) {
  const dealers = await User.find({ 'dealer_account_information.store_name': { $exists: true },
    account_status: { $ne: 'deactivated' }, is_deleted: { $ne: true } })
    .select('dealer_account_information.weekly_availability dealer_account_information.time_zone').lean();
  let told = 0;
  for (const dealer of dealers) {
    const missing = hoursMissing(dealer.dealer_account_information);
    if (!missing.length) continue;
    const dealerId = String(dealer._id);
    const recent = await Notification.exists({ dealer_id: dealerId, kind: KIND, at: { $gte: new Date(now.getTime() - EVERY) } });
    if (recent) continue;
    const ids = [...new Set([...(await roleHolders(dealerId, 'sales', ['manager', 'gm'])), ...(await roleHolders(dealerId, 'service', ['manager', 'gm']))])];
    if (!ids.length) continue;
    const what = missing.join(' and ');
    await Notification.insertMany(ids.map((id) => ({ dealer_id: dealerId, user_id: id, kind: KIND, lead_id: null, name: null,
      text: `Set your ${what} in Dealer Setup. Until then the AI asks customers which day and time suit them and does not offer times.`,
      by_name: null, at: now })));
    told += 1;
  }
  return { told };
}
