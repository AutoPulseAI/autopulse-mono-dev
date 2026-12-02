import mongoose from 'mongoose';
import Role from '@models/Role';
import User from '@models/User';
import { denied } from '@lib/apiGuard';
import { teamCaller } from '../_shared';
import { canEditRole, grantCheck, permissionIds, refreshPersonalRoles, seedJobRoles } from '@lib/teamAccess';
import { validDepartment } from '@lib/departmentNames';
import { LEAD_SCOPES, LEVEL_RANK, TOGGLES, leadScopeLevel, scopePermissions } from '@lib/jobRoles';
import { logActivity } from '@lib/activityLog';

export const runtime = 'nodejs';

const LEVELS = ['gm', 'manager', 'bdc', 'staff', 'service_only'];
const KNOWN = new Set(TOGGLES.flatMap((t) => [t.perm, t.viewOnly].filter(Boolean)));
const SCOPES = LEAD_SCOPES.map(([k]) => k);
const SCOPE_PERMS = new Set(['Manage Leads', 'View Assigned Leads', 'View All Leads (Read Only)']);
const LABEL = new Map(TOGGLES.flatMap((t) => [[t.perm, t.label], ...(t.viewOnly ? [[t.viewOnly, 'Leads: view only']] : [])]));

function scopeAllowed(caller, scope) {
  if (caller.isTop) return true;
  return scope !== 'all';
}

async function logRole(caller, dealerId, action, detail) {
  await logActivity({ dealer_id: dealerId, actor_type: 'staff', actor_id: caller.user._id, actor_name: caller.user.name || 'Dealer account', action, detail });
}

function cleanName(v) {
  const name = String(v || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 50 || !/^[\w &/().-]+$/.test(name)) return null;
  return name;
}

async function namesToIds(names) {
  const idOf = await permissionIds();
  return [...new Set(names)].map((n) => idOf.get(n)).filter(Boolean);
}

export async function POST(req) {
  const t = await teamCaller(req);
  if (t.response) return t.response;
  const { caller, dealerId } = t;
  const body = await req.json().catch(() => ({}));
  if (body.action === 'seed') {
    if (!caller.isTop) return denied(403, 'Only the General Manager or an admin can add the job roles');
    const created = await seedJobRoles(dealerId);
    return Response.json({ created });
  }
  const name = cleanName(body.name);
  if (!name) return Response.json({ message: 'Give the role a name (2-50 letters)' }, { status: 400 });
  const department = body.department ? validDepartment(body.department) : null;
  const source = mongoose.isValidObjectId(body.copy_from)
    ? await Role.findOne({ _id: body.copy_from, entity: 'dealer', entity_id: dealerId, is_deleted: { $ne: true } }).populate('permissions', 'permission_name').lean()
    : null;
  let level = LEVELS.includes(body.level) ? body.level : source?.level || 'staff';
  if (!caller.isTop && LEVEL_RANK[level] >= caller.rank) level = 'staff';
  if (level === 'gm' && !['owner', 'admin'].includes(caller.level)) level = 'manager';
  if (SCOPES.includes(body.lead_scope) && !scopeAllowed(caller, body.lead_scope)) return denied(403, 'Only the General Manager can give a role every lead');
  let lead_scope = SCOPES.includes(body.lead_scope) ? body.lead_scope : (source ? leadScopeLevel(source) : null) || 'own';
  if (!scopeAllowed(caller, lead_scope)) lead_scope = 'department';
  const sourceView = (source?.permissions || []).some((p) => p.permission_name === 'View All Leads (Read Only)');
  const draft = { department, level };
  if (!canEditRole(caller, draft)) return denied(403, 'You can only add roles under you, in your department');
  const asked = Array.isArray(body.permissions) ? body.permissions : (source?.permissions || []).map((p) => p.permission_name);
  const names = [...asked.filter((n) => KNOWN.has(n) && !SCOPE_PERMS.has(n)), ...scopePermissions(lead_scope, body.view_only === true || (body.view_only === undefined && sourceView))];
  const over = grantCheck(caller, names.filter((n) => !SCOPE_PERMS.has(n)));
  if (over.length) return Response.json({ message: `You can't give access you don't have: ${over.map((n) => LABEL.get(n) || n).join(', ')}` }, { status: 403 });
  if (await Role.exists({ entity: 'dealer', entity_id: dealerId, name, is_deleted: { $ne: true } })) {
    return Response.json({ message: 'A role with that name already exists' }, { status: 400 });
  }
  const old = await Role.findOne({ entity: 'dealer', entity_id: dealerId, name, is_deleted: true });
  const fields = { department: department || undefined, level, lead_scope, custom: true, permissions: await namesToIds(names), is_deleted: false, deleted_at: undefined };
  const role = old ? Object.assign(old, fields) : new Role({ name, entity: 'dealer', entity_id: dealerId, ...fields });
  await role.save();
  await logRole(caller, dealerId, 'role_added', `${name}${source ? ` (copied from ${source.name})` : ''}`);
  return Response.json({ role: { _id: role._id, name } }, { status: 201 });
}

export async function PUT(req) {
  const t = await teamCaller(req);
  if (t.response) return t.response;
  const { caller, dealerId } = t;
  const body = await req.json().catch(() => ({}));
  if (!mongoose.isValidObjectId(body.roleId)) return denied(404, 'Role not found');
  const role = await Role.findOne({ _id: body.roleId, entity: 'dealer', entity_id: dealerId, personal_for: { $exists: false } })
    .populate('permissions', 'permission_name');
  if (!role || role.is_deleted) return denied(404, 'Role not found');
  if (!canEditRole(caller, role)) return denied(403, 'This role is above you or in another department');
  const oldName = role.name;
  if (body.name !== undefined) {
    const name = cleanName(body.name);
    if (!name) return Response.json({ message: 'Give the role a name (2-50 letters)' }, { status: 400 });
    if (name !== role.name && await Role.exists({ entity: 'dealer', entity_id: dealerId, name, is_deleted: { $ne: true } })) {
      return Response.json({ message: 'A role with that name already exists' }, { status: 400 });
    }
    role.name = name;
  }
  if (body.department !== undefined && caller.isTop) role.department = validDepartment(body.department) || undefined;
  if (body.level !== undefined && caller.isTop && LEVELS.includes(body.level)) role.level = body.level;
  const notes = [];
  if (oldName !== role.name) notes.push(`renamed from ${oldName}`);
  if (body.lead_scope !== undefined) {
    if (!SCOPES.includes(body.lead_scope)) return Response.json({ message: 'Pick which leads this role sees' }, { status: 400 });
    if (!scopeAllowed(caller, body.lead_scope)) return denied(403, 'Only the General Manager can give a role every lead');
    if (role.lead_scope !== body.lead_scope) notes.push(`leads: ${LEAD_SCOPES.find(([k]) => k === body.lead_scope)[1]}`);
    role.lead_scope = body.lead_scope;
  }
  if (Array.isArray(body.permissions)) {
    const current = (role.permissions || []).map((p) => p.permission_name);
    const keepUnknown = current.filter((n) => !KNOWN.has(n));
    let wanted = body.permissions.filter((n) => KNOWN.has(n));
    if (body.lead_scope !== undefined) wanted = [...wanted.filter((n) => !SCOPE_PERMS.has(n)), ...scopePermissions(body.lead_scope, body.view_only === true)];
    const added = wanted.filter((n) => !current.includes(n));
    const removed = current.filter((n) => KNOWN.has(n) && !wanted.includes(n));
    const over = grantCheck(caller, [...added, ...removed].filter((n) => !SCOPE_PERMS.has(n)));
    if (over.length) return Response.json({ message: `You can't change access you don't have: ${over.map((n) => LABEL.get(n) || n).join(', ')}` }, { status: 403 });
    role.permissions = await namesToIds([...keepUnknown, ...wanted]);
    if (added.length) notes.push(`on: ${added.map((n) => LABEL.get(n) || n).join(', ')}`);
    if (removed.length) notes.push(`off: ${removed.map((n) => LABEL.get(n) || n).join(', ')}`);
  }
  await role.save();
  await refreshPersonalRoles(role._id);
  if (notes.length) await logRole(caller, dealerId, 'role_changed', `${role.name}: ${notes.join('; ')}`);
  return Response.json({ ok: true });
}

export async function DELETE(req) {
  const t = await teamCaller(req);
  if (t.response) return t.response;
  const { caller, dealerId } = t;
  const body = await req.json().catch(() => ({}));
  if (!mongoose.isValidObjectId(body.roleId)) return denied(404, 'Role not found');
  const role = await Role.findOne({ _id: body.roleId, entity: 'dealer', entity_id: dealerId, personal_for: { $exists: false } });
  if (!role || role.is_deleted) return denied(404, 'Role not found');
  if (!canEditRole(caller, role)) return denied(403, 'This role is above you or in another department');
  const personal = await Role.find({ base_role: role._id }).select('_id personal_for').lean();
  const inUse = await User.countDocuments({ parent_id: dealerId, is_deleted: { $ne: true }, role: { $in: [role._id, ...personal.map((p) => p._id)] } });
  let target = null;
  if (inUse) {
    if (!mongoose.isValidObjectId(body.move_to)) return Response.json({ message: `${inUse} ${inUse === 1 ? 'person has' : 'people have'} this role. Pick a role to move them to.`, in_use: inUse }, { status: 409 });
    target = await Role.findOne({ _id: body.move_to, entity: 'dealer', entity_id: dealerId, personal_for: { $exists: false }, is_deleted: { $ne: true } });
    if (!target || String(target._id) === String(role._id)) return denied(404, 'Pick another role to move them to');
    if (!canEditRole(caller, target)) return denied(403, 'You can only move them to a role under you');
    const dept = target.department;
    await User.updateMany({ parent_id: dealerId, role: role._id }, { $set: { role: target._id, ...(dept ? { departments: [dept] } : {}) } });
    await Role.updateMany({ base_role: role._id }, { $set: { base_role: target._id } });
    if (dept && personal.length) await User.updateMany({ _id: { $in: personal.map((p) => p.personal_for) } }, { $set: { departments: [dept] } });
    await refreshPersonalRoles(target._id);
  }
  role.is_deleted = true; role.deleted_at = new Date();
  if (target) role.merged_into = target._id;
  await role.save();
  await logRole(caller, dealerId, 'role_deleted', `${role.name}${target ? `: ${inUse} moved to ${target.name}` : ''}`);
  return Response.json({ ok: true, moved: inUse });
}
