import User from '../models/User.js';
import Role from '../models/Role.js';
import { assignedOnlyScope } from './ai/assignedScope.js';
import { departmentMatch, leadDepartment } from './departmentNames.js';

const ESCALATED = new Set(['handoff', 'no_staff_response', 'person_requested']);
export const isEscalated = (row) => ESCALATED.has(row?.kind) || row?.still_no_reply === true;
export const isOverdue = (row, now = new Date()) => {
  const due = row?.due_at || row?.due_by;
  return Boolean(due) && new Date(due) < now;
};

export function responsibilityFor(scope, row, lead, now = new Date()) {
  if (!lead) return scope.role === 'admin' ? 'unowned' : null;
  const owner = lead.assigned_to ? String(lead.assigned_to) : null;
  if (owner && owner === scope.userId) return 'mine';
  if (scope.role === 'bdc') {
    const inDept = !scope.departments.length || scope.departments.includes(leadDepartment(lead));
    if (!inDept) return null;
    if (!owner) return 'unowned';
    if (!scope.awayOwners?.has(owner) || !(isOverdue(row, now) || isEscalated(row))) return null;
    return bdcTurn(scope.bdcPeers, String(row?.id || row?._id || lead._id)) === scope.userId ? 'team' : null;
  }
  if (scope.role === 'staff') return null;
  if (!owner) {
    if (scope.role === 'admin') return 'unowned';
    return !scope.departments.length || scope.departments.includes(leadDepartment(lead)) ? 'unowned' : null;
  }
  if (!isOverdue(row, now) && !isEscalated(row)) return null;
  return scope.role === 'admin' || scope.team.has(owner) ? 'team' : null;
}

export function bdcTurn(peers, key) {
  if (!peers?.length) return null;
  let h = 0;
  for (const c of String(key)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return peers[h % peers.length];
}

export async function loadResponsibilityScope(user, dealerId) {
  const full = await User.findById(user._id).select('type parent_id departments role')
    .populate({ path: 'role', populate: { path: 'permissions' } }).lean();
  const userId = String(user._id);
  const base = { userId, departments: full?.departments || [], team: new Set() };
  if (!full?.parent_id || full.type !== 'dealer' || full.role?.name === 'Rooftop Admin') return { ...base, role: 'admin' };
  const shape = full.role?.base_role ? await Role.findById(full.role.base_role).select('level department').lean() : full.role;
  const permissions = (full.role?.permissions || []).map((p) => p?.permission_name);
  if (shape?.level === 'bdc' && !permissions.includes('Manage Leads')) {
    const { syncDealerTimeOff } = await import('./timeOff.js');
    await syncDealerTimeOff(dealerId);
    const away = await User.find({ parent_id: dealerId, type: 'dealer', 'away.kind': { $exists: true } }).select('_id').lean();
    const departments = base.departments.length ? base.departments : (shape.department ? [shape.department] : []);
    const awayOwners = new Set(away.map((u) => String(u._id)));
    const bdcRoles = await Role.find({ entity: 'dealer', entity_id: dealerId, level: 'bdc', is_deleted: { $ne: true },
      ...(departments.length ? { department: { $in: departments } } : {}) }).select('_id').lean();
    const personal = await Role.find({ base_role: { $in: bdcRoles.map((r) => r._id) }, is_deleted: { $ne: true } }).select('_id').lean();
    const peers = await User.find({ parent_id: dealerId, type: 'dealer', role: { $in: [...bdcRoles, ...personal].map((r) => r._id) },
      'away.kind': { $exists: false }, login_disabled: { $ne: true }, is_deleted: { $ne: true } }).select('_id').sort({ _id: 1 }).lean();
    const bdcPeers = peers.map((u) => String(u._id));
    if (!bdcPeers.includes(userId)) bdcPeers.push(userId);
    return { ...base, departments, role: 'bdc', awayOwners, bdcPeers, team: awayOwners };
  }
  if (assignedOnlyScope(full)) return { ...base, role: 'staff' };
  if (!permissions.includes('Manage Leads')) return { ...base, role: 'admin' };
  const staff = await User.find({ parent_id: dealerId, type: 'dealer' }).select('departments').lean();
  const covers = (s) => !base.departments.length || !s.departments?.length
    || s.departments.some((d) => base.departments.includes(d));
  return { ...base, role: 'manager', team: new Set(staff.filter(covers).map((s) => String(s._id))) };
}

export function newLeadFilter(scope) {
  const mine = { assigned_to: scope.userId };
  if (scope.role === 'staff') return mine;
  const unowned = { assigned_to: null };
  if (scope.role === 'admin' || !scope.departments.length) return { $or: [mine, unowned] };
  return { $or: [mine, ...scope.departments.map((d) => ({ ...unowned, ...departmentMatch(d) }))] };
}
