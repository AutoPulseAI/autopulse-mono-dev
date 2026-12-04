import Role from '@models/Role';
import User from '@models/User';
import { teamCaller } from './_shared';
import { READ_ONLY_LEADS, TOGGLES, awayLabel, leadScopeLevel, permissionsWithLegacyPages } from '@lib/jobRoles';
import { canActAs, canEditRole, canManagePerson, ensureDealerJobRoles, roleShape } from '@lib/teamAccess';
import { liveEntries, rangeLabel, syncDealerTimeOff } from '@lib/timeOff';

export const runtime = 'nodejs';

export async function GET(req) {
  const t = await teamCaller(req);
  if (t.response) return t.response;
  const { caller, dealerId } = t;
  await ensureDealerJobRoles(dealerId);
  await syncDealerTimeOff(dealerId, { force: true });
  const roles = await Role.find({ entity: 'dealer', entity_id: dealerId, is_deleted: { $ne: true } })
    .populate('permissions', 'permission_name').populate('base_role', 'name level department job_role lead_scope').lean();
  const shared = roles.filter((r) => !r.personal_for);
  const staff = await User.find({ parent_id: dealerId, type: 'dealer', is_deleted: { $ne: true } })
    .select('name email phone desk_phone desk_extension role departments work_schedule away time_off reports_to login_disabled createdAt')
    .populate({ path: 'role', select: 'name level department job_role lead_scope permissions base_role personal_for',
      populate: [{ path: 'permissions', select: 'permission_name' }, { path: 'base_role', select: 'name level department job_role lead_scope' }] })
    .sort({ name: 1 }).lean();
  const nameOf = new Map(staff.map((s) => [String(s._id), s.name]));
  const people = staff.map((s) => {
    const shape = roleShape(s.role);
    const names = permissionsWithLegacyPages((s.role?.permissions || []).map((p) => p.permission_name), shape);
    const departments = s.departments?.length ? s.departments : (shape.department ? [shape.department] : []);
    return {
      _id: s._id, name: s.name, email: s.email, phone: s.phone || '', desk_phone: s.desk_phone || '', desk_extension: s.desk_extension || '',
      role_id: shape._id || null, role_name: shape.name || null, job_role: shape.job_role || null, level: shape.level || null,
      own_departments: s.departments || [], departments, work_schedule: s.work_schedule || null,
      away: s.away?.kind ? s.away : null, away_label: awayLabel(s),
      time_off: liveEntries(s).map((e) => ({ _id: e._id, kind: e.kind, from_day: e.from_day, to_day: e.to_day || null, label: rangeLabel(e),
        now: Boolean(s.away?.time_off_id && String(s.away.time_off_id) === String(e._id)), set_by_name: e.set_by_name || null })).sort((a, b) => a.from_day.localeCompare(b.from_day)), reports_to: s.reports_to || null,
      reports_to_name: s.reports_to ? nameOf.get(String(s.reports_to)) || null : null,
      login_disabled: s.login_disabled === true, personal: Boolean(s.role?.personal_for), permissions: names,
      can_edit: canManagePerson(caller, { ...s, role: s.role }), can_act_as: canActAs(caller, { ...s, type: 'dealer', parent_id: dealerId, role: s.role }), created_at: s.createdAt,
    };
  });
  const count = (id) => staff.filter((s) => String(roleShape(s.role)._id || '') === String(id)).length;
  const outRoles = shared.map((r) => {
    const permissions = (r.permissions || []).map((p) => p.permission_name);
    return {
      _id: r._id, name: r.name, job_role: r.job_role || null, department: r.department || null, level: r.level || null,
      lead_scope: leadScopeLevel(r) || (permissions.includes('Manage Leads') || permissions.includes(READ_ONLY_LEADS) ? 'all' : permissions.includes('View Assigned Leads') ? 'own' : 'none'),
      view_only: permissions.includes(READ_ONLY_LEADS) && !permissions.includes('Manage Leads'),
      permissions, people: count(r._id), can_edit: canEditRole(caller, r), custom: Boolean(r.custom),
    };
  });
  const dealer = await User.findById(dealerId).select('dealer_account_information.weekly_availability dealer_account_information.time_zone').lean();
  const weekly = dealer?.dealer_account_information?.weekly_availability;
  const dealer_hours = weekly && typeof weekly === 'object' && Object.values(weekly).some((d) => d?.active) ? weekly : null;
  const RANK = { gm: 0, manager: 1, bdc: 2, staff: 3, service_only: 4 };
  const deptRank = (p) => (p.departments.includes('sales') ? 0 : p.departments.includes('service') ? 1 : -1);
  people.sort((a, b) => deptRank(a) - deptRank(b) || (RANK[a.level] ?? 5) - (RANK[b.level] ?? 5) || a.name.localeCompare(b.name));
  const inDept = (d) => people.filter((p) => p.departments.includes(d)).length;
  return Response.json({
    me: { id: String(caller.user._id), top: caller.isTop, level: caller.level, departments: caller.departments,
      permissions: caller.names, can_roles: caller.isTop || caller.level === 'manager' },
    people, roles: outRoles, toggles: TOGGLES, dealer_hours, time_zone: dealer?.dealer_account_information?.time_zone || 'America/New_York',
    counts: { total: people.length, sales: inDept('sales'), service: inDept('service'), parts: inDept('parts'),
      away: people.filter((p) => p.away).length },
  });
}
