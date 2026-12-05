import Lead from '@models/Lead';
import User from '@models/User';
import AssignmentRule from '@models/AssignmentRule';
import AssignmentGroup from '@models/AssignmentGroup';
import LeadSourceList from '@models/LeadSourceList';
import { assignCaller, bad } from './_shared';
import { METHODS, ensureDefaultRules, settingsFor, staffFor, defaultMembers } from '@lib/leadAssignment';
import { syncDealerTimeOff } from '@lib/timeOff';
import { logActivity } from '@lib/activityLog';
import mongoose from 'mongoose';

export const runtime = 'nodejs';

const CLOSED = ['closed - lost', 'closed lost', 'closed - no longer owns', 'lost', 'dead', 'sold', 'delivered', 'closed - won', 'closed won'];

export async function GET(req) {
  const t = await assignCaller(req);
  if (t.response) return t.response;
  const { dealerId, depts, caller } = t;
  await ensureDefaultRules(dealerId);
  await syncDealerTimeOff(dealerId);
  const [settings, rules, groups, staff, sourceDoc] = await Promise.all([
    settingsFor(dealerId),
    AssignmentRule.find({ dealer_id: dealerId, is_deleted: { $ne: true } }).sort({ order: 1, createdAt: 1 }).lean(),
    AssignmentGroup.find({ dealer_id: dealerId, is_deleted: { $ne: true } }).sort({ name: 1 }).lean(),
    staffFor(dealerId),
    LeadSourceList.findOne({ dealer_id: dealerId }).select('sources').lean(),
  ]);
  const ids = staff.map((s) => new mongoose.Types.ObjectId(s._id));
  const loads = await Lead.aggregate([
    { $match: { dealer_id: dealerId, assigned_to: { $in: ids }, is_deleted: { $ne: true } } },
    { $project: { assigned_to: 1, s: { $toLower: { $ifNull: ['$fe_lead_status', { $ifNull: ['$lead_status', { $ifNull: ['$status', ''] }] }] } } } },
    { $match: { s: { $nin: CLOSED } } },
    { $group: { _id: '$assigned_to', n: { $sum: 1 } } },
  ]);
  const loadOf = new Map(loads.map((l) => [String(l._id), l.n]));
  const users = await User.find({ _id: { $in: ids } }).select('away role').populate('role', 'name base_role').lean();
  const roleName = new Map(users.map((u) => [String(u._id), u.role?.name || null]));
  const awayOf = new Map(users.map((u) => [String(u._id), u.away?.kind ? u.away : null]));
  const fromSources = await Lead.distinct('source', { dealer_id: dealerId, source: { $nin: [null, ''] } });
  const sources = [...new Set([...(sourceDoc?.sources || []), ...fromSources.slice(0, 200)].map((s) => String(s).trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const unassigned = await Lead.countDocuments({ dealer_id: dealerId, $or: [{ assigned_to: null }, { assigned_to: { $exists: false } }], is_deleted: { $ne: true } });
  const known = new Set(staff.map((s) => String(s._id)));
  return Response.json({
    settings, methods: METHODS, sources,
    me: { top: caller.isTop, departments: depts },
    rules: rules.map((r) => ({ ...r, members: (r.members || []).filter((m) => known.has(String(m))), can_edit: depts.includes(r.department) })),
    groups: groups.map((g) => ({ _id: g._id, name: g.name, members: (g.members || []).map(String).filter((m) => known.has(m)), used_by: rules.filter((r) => (r.groups || []).map(String).includes(String(g._id))).map((r) => r.name) })),
    staff: staff.filter((s) => !s.disabled || loadOf.get(s._id)).map((s) => ({ ...s, role_name: roleName.get(s._id), load: loadOf.get(s._id) || 0,
      away_label: awayOf.get(s._id) ? `${awayOf.get(s._id).kind}` : null, return_at: awayOf.get(s._id)?.return_at || null })),
    defaults: { sales: defaultMembers(staff, 'sales'), service: defaultMembers(staff, 'service') },
    counts: { rules: rules.length, active_groups: groups.filter((g) => (g.members || []).length).length, unassigned },
  });
}

export async function PUT(req) {
  const t = await assignCaller(req);
  if (t.response) return t.response;
  const { dealerId, caller, user } = t;
  if (!caller.isTop) return bad('Only the General Manager or the dealership account can switch automatic assigning on or off', 403);
  const body = await req.json().catch(() => ({}));
  if (typeof body.enabled !== 'boolean') return bad('enabled must be true or false');
  await User.updateOne({ _id: dealerId, type: 'dealer' }, { $set: { lead_assignment: { enabled: body.enabled, changed_at: new Date(), changed_by_name: user.name || 'Dealer account' } } });
  await logActivity({ dealer_id: dealerId, actor_type: 'staff', actor_id: user._id, actor_name: user.name || 'Dealer account', action: 'assignment_switched',
    to: body.enabled ? 'On' : 'Off', detail: `Automatic lead assigning turned ${body.enabled ? 'on' : 'off'}` });
  return Response.json({ settings: await settingsFor(dealerId) });
}
