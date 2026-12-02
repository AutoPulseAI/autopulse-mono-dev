import dbConnect from '@lib/mongodb';
import User from '@models/User';
import { requireUser, denied } from '@lib/apiGuard';
import { cancelTimeOff, dealerZone, liveEntries, planTimeOff, rangeLabel, syncDealerTimeOff, today } from '@lib/timeOff';

export const runtime = 'nodejs';

async function me(req) {
  await dbConnect();
  const signedIn = await requireUser(req);
  if (signedIn.response) return { response: signedIn.response };
  const user = signedIn.user;
  if (user.type !== 'dealer' || !user.parent_id) return { response: denied(403, 'Time off is for dealership staff') };
  if (user.$locals?.impersonated || user.$locals?.viewAs) {
    if (req.method !== 'GET') return { response: denied(403, 'Login as never changes their time off') };
  }
  return { user, dealerId: String(user.parent_id) };
}

async function list(userId, dealerId) {
  await syncDealerTimeOff(dealerId, { force: true });
  const u = await User.findById(userId).select('time_off away').lean();
  const tz = await dealerZone(dealerId);
  return {
    today: today(tz), time_zone: tz,
    entries: liveEntries(u).map((e) => ({ _id: e._id, kind: e.kind, from_day: e.from_day, to_day: e.to_day || null, label: rangeLabel(e),
      now: Boolean(u.away?.time_off_id && String(u.away.time_off_id) === String(e._id)) })).sort((a, b) => a.from_day.localeCompare(b.from_day)),
  };
}

export async function GET(req) {
  const m = await me(req);
  if (m.response) return m.response;
  return Response.json(await list(m.user._id, m.dealerId));
}

export async function POST(req) {
  const m = await me(req);
  if (m.response) return m.response;
  const body = await req.json().catch(() => ({}));
  const person = await User.findById(m.user._id).select('name departments time_off');
  const r = await planTimeOff({ dealerId: m.dealerId, person, input: body, by: m.user });
  if (r.error) return Response.json({ message: r.error }, { status: 400 });
  return Response.json(await list(m.user._id, m.dealerId), { status: 201 });
}

export async function DELETE(req) {
  const m = await me(req);
  if (m.response) return m.response;
  const body = await req.json().catch(() => ({}));
  const r = await cancelTimeOff({ dealerId: m.dealerId, person: m.user, entryId: body.entry_id, by: m.user });
  if (r.error) return Response.json({ message: r.error }, { status: 400 });
  return Response.json(await list(m.user._id, m.dealerId));
}
