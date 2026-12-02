import moment from 'moment-timezone';
import mongoose from 'mongoose';
import User from '../models/User.js';
import { AWAY_KINDS } from './jobRoles.js';
import { markBack } from './teamAccess.js';
import { notify, roleHolders } from './notify.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_TZ = 'America/New_York';

export async function dealerZone(dealerId) {
  const d = await User.findById(dealerId).select('dealer_account_information.time_zone').lean();
  const tz = d?.dealer_account_information?.time_zone;
  return tz && moment.tz.zone(tz) ? tz : DEFAULT_TZ;
}

export function today(tz, now = new Date()) {
  return moment(now).tz(tz).format('YYYY-MM-DD');
}

export function dayStart(day, tz) {
  return moment.tz(day, 'YYYY-MM-DD', true, tz).startOf('day').toDate();
}

export function dayEnd(day, tz) {
  return moment.tz(day, 'YYYY-MM-DD', true, tz).endOf('day').toDate();
}

export function dayLabel(day) {
  return day ? moment(day, 'YYYY-MM-DD').format('MMM D, YYYY') : '';
}

export function rangeLabel(entry) {
  if (!entry.to_day) return `from ${dayLabel(entry.from_day)}, return unknown`;
  if (entry.to_day === entry.from_day) return dayLabel(entry.from_day);
  return `${dayLabel(entry.from_day)} – ${dayLabel(entry.to_day)}`;
}

export function liveEntries(user) {
  return (user?.time_off || []).filter((e) => !e.cancelled_at && !e.ended_at);
}

export function coversNow(entry, now = new Date()) {
  return entry.from <= now && (!entry.to || now <= entry.to);
}

export function checkRange({ kind, from_day: fromDay, to_day: toDay }, tz, now = new Date()) {
  if (!AWAY_KINDS[kind]) return 'Pick Sick, Vacation or Other';
  if (!DAY.test(String(fromDay || '')) || !moment(fromDay, 'YYYY-MM-DD', true).isValid()) return 'Pick the first day off';
  if (toDay && (!DAY.test(String(toDay)) || !moment(toDay, 'YYYY-MM-DD', true).isValid())) return 'Pick a valid last day';
  if (fromDay < today(tz, now)) return 'The first day off cannot be in the past';
  if (toDay && toDay < fromDay) return 'The last day off must be on or after the first day';
  if (moment(fromDay).diff(moment(today(tz, now)), 'days') > 366) return 'Time off can be planned up to a year ahead';
  return null;
}

export function overlaps(user, fromDay, toDay, skipId = null) {
  const end = toDay || '9999-12-31';
  return liveEntries(user).some((e) => String(e._id) !== String(skipId) && e.from_day <= end && (e.to_day || '9999-12-31') >= fromDay);
}

async function tell(dealerId, person, text, byName, skip = []) {
  const ids = await roleHolders(dealerId, person.departments?.[0] || 'sales', ['manager', 'gm', 'bdc']);
  await notify({ dealerId, kind: 'away', lead: { name: person.name }, byName, skip: [String(person._id), ...skip], userIds: ids, text });
}

export async function planTimeOff({ dealerId, person, input, by, tz }) {
  const zone = tz || await dealerZone(dealerId);
  const problem = checkRange(input, zone);
  if (problem) return { error: problem };
  if (overlaps(person, input.from_day, input.to_day || null)) return { error: `${person.name} already has time off on those days` };
  const entry = { _id: new mongoose.Types.ObjectId(), kind: input.kind, from_day: input.from_day, to_day: input.to_day || null,
    from: dayStart(input.from_day, zone), to: input.to_day ? dayEnd(input.to_day, zone) : null,
    note: String(input.note || '').slice(0, 300) || undefined, set_by: by?._id, set_by_name: by?.name || null, at: new Date() };
  await User.updateOne({ _id: person._id }, { $push: { time_off: entry } });
  const self = String(by?._id) === String(person._id);
  const startsNow = coversNow(entry);
  await tell(dealerId, person, `${person.name} ${startsNow ? 'is' : 'will be'} off (${AWAY_KINDS[entry.kind].replace('Away – ', '')}): ${rangeLabel(entry)}.${self ? ' Planned by them.' : ''} Their tasks and customers asking for them go to BDC.`,
    by?.name || null, by?._id ? [String(by._id)] : []);
  if (startsNow) await syncPerson(dealerId, person._id, zone, { quiet: true });
  return { entry };
}

export async function cancelTimeOff({ dealerId, person, entryId, by }) {
  const u = await User.findById(person._id).select('name departments time_off away');
  const entry = (u?.time_off || []).find((e) => String(e._id) === String(entryId));
  if (!entry || entry.cancelled_at || entry.ended_at) return { error: 'That time off is not there any more' };
  const running = coversNow(entry);
  if (running) entry.ended_at = new Date(); else entry.cancelled_at = new Date();
  entry.cancelled_by_name = by?.name || null;
  await u.save();
  if (running && String(u.away?.time_off_id) === String(entry._id)) await markBack(u._id, 'manager', by?.name || null);
  await tell(dealerId, u, `${u.name}'s time off (${rangeLabel(entry)}) was ${running ? 'ended early' : 'cancelled'}.`, by?.name || null, by?._id ? [String(by._id)] : []);
  return { ok: true };
}

export async function endCurrent(userId, how, byName) {
  const u = await User.findById(userId).select('time_off away');
  if (u?.away?.time_off_id) {
    const entry = (u.time_off || []).find((e) => String(e._id) === String(u.away.time_off_id));
    if (entry && !entry.ended_at) { entry.ended_at = new Date(); await u.save(); }
  }
  return markBack(userId, how, byName);
}

export async function syncPerson(dealerId, userId, tz, { quiet = false, now = new Date() } = {}) {
  const u = await User.findById(userId).select('name departments time_off away');
  if (!u) return null;
  const live = liveEntries(u);
  for (const e of live) {
    if (e.to && now > e.to) e.ended_at = e.to;
  }
  const current = live.find((e) => !e.ended_at && coversNow(e, now));
  const wasTimeOff = u.away?.time_off_id ? String(u.away.time_off_id) : null;
  let changed = false;
  if (current && wasTimeOff !== String(current._id)) {
    if (!current.started_at) current.started_at = now;
    u.away = { kind: current.kind, since: current.from, return_at: current.to ? new Date(current.to.getTime() + 1) : null,
      note: current.note, set_by: current.set_by, set_by_name: current.set_by_name, time_off_id: current._id };
    changed = true;
    await u.save();
    if (!quiet) await tell(dealerId, u, `${u.name} is off today (${AWAY_KINDS[current.kind].replace('Away – ', '')}): ${rangeLabel(current)}. Their tasks and customers asking for them go to BDC.`, null);
  } else if (u.isModified('time_off')) {
    await u.save();
  }
  if (!current && wasTimeOff) {
    await markBack(u._id, 'scheduled', null);
    changed = true;
  }
  return changed;
}

const lastSync = new Map();
export async function syncDealerTimeOff(dealerId, { force = false } = {}) {
  const key = String(dealerId);
  const at = lastSync.get(key) || 0;
  if (!force && Date.now() - at < 60000) return 0;
  lastSync.set(key, Date.now());
  try {
    const tz = await dealerZone(dealerId);
    const people = await User.find({ parent_id: dealerId, type: 'dealer', $or: [{ 'away.time_off_id': { $exists: true } },
      { time_off: { $elemMatch: { cancelled_at: null, ended_at: null } } }] }).select('_id').lean();
    let n = 0;
    for (const p of people) if (await syncPerson(dealerId, p._id, tz)) n += 1;
    return n;
  } catch (error) {
    console.error('[time-off] sync failed', error?.message);
    return 0;
  }
}
