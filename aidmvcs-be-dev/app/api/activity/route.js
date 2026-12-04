import mongoose from 'mongoose';
import ActivityLog from '@models/ActivityLog';
import Email from '@models/Email';
import Lead from '@models/Lead';
import User from '@models/User';
import dbConnect from '@lib/mongodb';
import { denied, requireUser } from '@lib/apiGuard';
import { loadCaller } from '@lib/teamAccess';
import { PAGE_PERMISSIONS } from '@lib/jobRoles';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TYPE_OF = (a) => (a === 'lead_reassigned' ? 'reassign' : a === 'status_changed' ? 'status' : a === 'showroom_check_in' || a === 'desk_log_check_in_deleted' ? 'checkin' : 'other');

export async function GET(req) {
  await dbConnect();
  const signedIn = await requireUser(req);
  if (signedIn.response) return signedIn.response;
  const user = signedIn.user;
  if (user.type !== 'dealer') return denied(403);
  const caller = await loadCaller(user);
  if (!caller?.isTop && !caller?.names?.includes(PAGE_PERMISSIONS.activity)) return denied(403, 'You do not have access to the Activity page');
  const dealerId = String(user.parent_id || user._id);
  const url = new URL(req.url);
  const now = new Date();
  const start = url.searchParams.get('from') ? new Date(url.searchParams.get('from')) : new Date(now.getTime() - 24 * 3600000);
  const end = url.searchParams.get('to') ? new Date(url.searchParams.get('to')) : now;
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return Response.json({ message: 'Bad date' }, { status: 400 });

  const staff = await User.find({ parent_id: dealerId, type: 'dealer' }).select('name departments away_history').lean();
  const deptFilter = url.searchParams.get('department');
  const myDepts = caller.isTop ? null : caller.departments;
  const inDept = (s) => {
    const d = s.departments || [];
    if (myDepts && myDepts.length && !d.some((x) => myDepts.includes(x))) return false;
    if (deptFilter && !d.includes(deptFilter)) return false;
    return true;
  };
  let people = staff.filter(inDept);
  const actor = url.searchParams.get('actor');
  if (actor && mongoose.isValidObjectId(actor)) people = people.filter((s) => String(s._id) === actor);
  const ids = people.map((s) => s._id);
  const includeOwner = caller.isTop && !deptFilter && (!actor || actor === dealerId);
  const actorIds = includeOwner ? [...ids, new mongoose.Types.ObjectId(dealerId)] : ids;
  const type = url.searchParams.get('type') || '';

  const rows = [];
  if (!type || ['reassign', 'status', 'checkin', 'other'].includes(type)) {
    const who = includeOwner ? { $or: [{ actor_id: { $in: actorIds } }, { action: 'connect_switched' }] } : { actor_id: { $in: actorIds } };
    const logs = await ActivityLog.find({ dealer_id: dealerId, actor_type: 'staff', ...who, at: { $gte: start, $lte: end } })
      .sort({ at: -1 }).limit(500).lean();
    for (const l of logs) {
      const t = TYPE_OF(l.action);
      if (type && t !== type) continue;
      rows.push({ key: `a:${l._id}`, type: t, at: l.at, actor: l.actor_name, lead_id: l.lead_id, action: l.action, from: l.from, to: l.to, detail: l.detail });
    }
  }
  if (!type || ['text', 'email', 'note'].includes(type)) {
    const comm = type === 'text' ? ['sms'] : type === 'email' ? ['email'] : type === 'note' ? ['note'] : ['sms', 'email', 'note'];
    const mails = await Email.find({ dealer_id: dealerId, message_by: { $in: actorIds }, communication_type: { $in: comm },
      timestamp: { $gte: start, $lte: end } }).sort({ timestamp: -1 }).limit(500).select('message_by communication_type is_note lead_id timestamp status').lean();
    const nameOf = new Map([...staff.map((s) => [String(s._id), s.name]), [dealerId, 'Dealership account']]);
    for (const m of mails) {
      const t = m.communication_type === 'note' || m.is_note ? 'note' : m.communication_type === 'sms' ? 'text' : 'email';
      if (type && t !== type) continue;
      rows.push({ key: `m:${m._id}`, type: t, at: m.timestamp, actor: nameOf.get(String(m.message_by)) || 'Staff', lead_id: m.lead_id,
        action: t === 'note' ? 'note_added' : `${t}_sent`, detail: m.status === 'failed' ? 'Failed to send' : null });
    }
  }
  if (!type || type === 'away') {
    for (const s of people) {
      for (const h of s.away_history || []) {
        if (h.since && h.since >= start && h.since <= end) rows.push({ key: `w:${s._id}:${h.since}`, type: 'away', at: h.since, actor: s.name, action: 'went_away', detail: h.kind });
        if (h.back_at && h.back_at >= start && h.back_at <= end) rows.push({ key: `b:${s._id}:${h.back_at}`, type: 'away', at: h.back_at, actor: s.name, action: 'came_back',
          detail: h.back_how === 'action' ? 'by doing some work' : h.back_how === 'popup' ? 'said they are back' : `set by ${h.by_name || 'a manager'}` });
      }
    }
  }
  rows.sort((a, b) => new Date(b.at) - new Date(a.at));
  const shown = rows.slice(0, 500);
  const leadIds = [...new Set(shown.map((r) => r.lead_id).filter(Boolean).map(String))];
  const leads = await Lead.find({ _id: { $in: leadIds } }).select('name first_name last_name').lean();
  const leadName = new Map(leads.map((l) => [String(l._id), l.name || [l.first_name, l.last_name].filter(Boolean).join(' ') || null]));
  const counts = shown.reduce((c, r) => ({ ...c, [r.type]: (c[r.type] || 0) + 1 }), {});
  return Response.json({
    from: start, to: end, counts, total: rows.length,
    people: people.map((s) => ({ _id: s._id, name: s.name })),
    rows: shown.map((r) => ({ ...r, lead_name: r.lead_id ? leadName.get(String(r.lead_id)) || null : null })),
  });
}
