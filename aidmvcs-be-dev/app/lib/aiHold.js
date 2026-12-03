import moment from 'moment-timezone';

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const CLOCK = /^(1[0-2]|0?[1-9]):([0-5]\d)\s*(AM|PM)$/i;

function minutesOf(clock) {
  const m = CLOCK.exec(String(clock || '').trim());
  if (!m) return null;
  return ((Number(m[1]) % 12) + (m[3].toUpperCase() === 'PM' ? 12 : 0)) * 60 + Number(m[2]);
}

export function nextOpening(dealer, now = new Date()) {
  const info = dealer?.dealer_account_information || {};
  const tz = info.time_zone || 'America/New_York';
  const weekly = info.weekly_availability && typeof info.weekly_availability === 'object' ? info.weekly_availability : null;
  const today = moment.tz(now, tz).startOf('day');
  for (let add = 1; add <= 7; add += 1) {
    const day = today.clone().add(add, 'days');
    const hours = weekly?.[DAYS[day.day()]];
    if (weekly && !hours?.active) continue;
    const start = minutesOf(hours?.start) ?? 9 * 60;
    return day.clone().add(start, 'minutes').toDate();
  }
  return today.clone().add(1, 'day').add(9, 'hours').toDate();
}

export function holdActive(lead, now = new Date()) {
  return Boolean(lead?.ai_hold_until) && new Date(lead.ai_hold_until).getTime() > now.getTime();
}
