import mongoose from 'mongoose';
import Permission from '../models/Permission.js';
import Role from '../models/Role.js';
import User from '../models/User.js';
import { ADDED_DEFAULTS, BDC_AS_MANAGER, DUPLICATE_ALERTS, JOB_ROLES, LEAD_PANEL_FOR_ALL, LEAD_PANEL_MANAGERS, LEVEL_RANK, MANAGE_FORMS, MERGE_DUPLICATES, NEW_PERMISSIONS, TOGGLES, permissionsWithLegacyPages } from './jobRoles.js';
import { ensureDismissPermission } from './taskPermission.js';
import { ensureBulkReassignPermission } from './bulkPermission.js';
import { READ_ONLY } from './standardRoles.js';

let ready = false;
export async function ensureJobPermissions() {
  if (ready) return;
  await ensureDismissPermission().catch(() => null);
  await ensureBulkReassignPermission().catch(() => null);
  for (const name of [...new Set([...NEW_PERMISSIONS, READ_ONLY, ...TOGGLES.map((t) => t.perm)])]) {
    await Permission.updateOne({ permission_name: name, entity: 'dealer' },
      { $setOnInsert: { permission_name: name, entity: 'dealer', group: 'Job roles' } }, { upsert: true });
  }
  ready = true;
}

export async function permissionIds() {
  await ensureJobPermissions();
  const perms = await Permission.find({ entity: 'dealer' }).select('permission_name').lean();
  return new Map(perms.map((p) => [p.permission_name, p._id]));
}

export const ROLE_ALIASES = Object.freeze({ 'bdc / sales': 'bdc_agent', service: 'service_advisor', 'dealer owner': 'general_manager' });

const KEEP_ROLE = /admin|read.?only/i;

export function jobKeyFor(name) {
  const n = String(name || '').toLowerCase();
  if (ROLE_ALIASES[n.trim()]) return ROLE_ALIASES[n.trim()];
  if (/owner|general manager|\bgm\b|executive|principal|director/.test(n)) return 'general_manager';
  if (/tech|mechanic/.test(n)) return 'technician';
  if (/dispatch/.test(n)) return 'dispatcher';
  if (/service|advisor|parts/.test(n)) return /manager|director/.test(n) ? 'service_manager' : /bdc/.test(n) ? 'service_bdc_agent' : 'service_advisor';
  if (/f\s*&\s*i|f and i|finance/.test(n)) return 'fi_manager';
  if (/bdc|internet|call/.test(n)) return 'bdc_agent';
  if (/manager|desk/.test(n)) return 'sales_manager';
  return 'salesperson';
}

export async function consolidateRoles(dealerId) {
  const roles = await Role.find({ entity: 'dealer', entity_id: dealerId, personal_for: { $exists: false }, is_deleted: { $ne: true } });
  const canonical = new Map();
  for (const r of JOB_ROLES) {
    const hit = roles.find((x) => x.job_role === r.key && x.name === r.name) || roles.find((x) => x.job_role === r.key);
    if (hit) canonical.set(r.key, hit);
  }
  const keep = new Set([...canonical.values()].map((r) => String(r._id)));
  const merged = [];
  for (const role of roles) {
    if (keep.has(String(role._id)) || role.custom || KEEP_ROLE.test(role.name)) continue;
    const target = canonical.get(role.job_role || jobKeyFor(role.name));
    if (!target) continue;
    const dept = JOB_ROLES.find((j) => j.key === target.job_role)?.department;
    const moved = await User.find({ role: role._id, is_deleted: { $ne: true } }).select('_id').lean();
    await User.updateMany({ role: role._id }, { $set: { role: target._id, ...(dept ? { departments: [dept] } : {}) } });
    const personal = await Role.find({ base_role: role._id, is_deleted: { $ne: true } }).select('personal_for').lean();
    await Role.updateMany({ base_role: role._id }, { $set: { base_role: target._id } });
    if (dept && personal.length) await User.updateMany({ _id: { $in: personal.map((p) => p.personal_for) } }, { $set: { departments: [dept] } });
    role.is_deleted = true; role.deleted_at = new Date(); role.merged_into = target._id;
    await role.save();
    await refreshPersonalRoles(target._id);
    merged.push({ from: role.name, to: target.name, people: moved.length + personal.length });
  }
  return merged;
}

export async function seedJobRoles(dealerId) {
  const idOf = await permissionIds();
  const roles = await Role.find({ entity: 'dealer', entity_id: dealerId, personal_for: { $exists: false } });
  const changed = [];
  for (const r of JOB_ROLES) {
    const fields = { job_role: r.key, department: r.department || undefined, level: r.level };
    const perms = r.permissions.map((n) => idOf.get(n)).filter(Boolean);
    const key = (x) => String(x.name || '').trim().toLowerCase();
    const matches = roles.filter((x) => !x.is_deleted && !x.job_role && (key(x) === r.name.toLowerCase() || ROLE_ALIASES[key(x)] === r.key));
    for (const m of matches) {
      Object.assign(m, fields, { permissions: perms });
      if (m.name !== r.name && !roles.some((o) => o !== m && !o.is_deleted && o.name === r.name)) m.name = r.name;
      await m.save();
      await refreshPersonalRoles(m._id);
      changed.push(m.name);
    }
    if (matches.length || roles.some((x) => !x.is_deleted && x.job_role === r.key)) continue;
    const deleted = roles.find((x) => x.is_deleted && x.name === r.name);
    if (deleted) {
      Object.assign(deleted, fields, { permissions: perms, is_deleted: false, deleted_at: undefined });
      await deleted.save();
    } else if (!roles.some((x) => x.name === r.name)) {
      roles.push(await Role.create({ name: r.name, entity: 'dealer', entity_id: dealerId, ...fields, permissions: perms }));
    } else continue;
    changed.push(r.name);
  }
  return changed;
}

const seededDealers = new Map();
export function ensureDealerJobRoles(dealerId) {
  const key = String(dealerId);
  if (!seededDealers.has(key)) seededDealers.set(key, syncDealerRoles(dealerId).catch((e) => { seededDealers.delete(key); throw e; }));
  return seededDealers.get(key);
}

async function applyAddedDefaults(dealerId) {
  const roles = await Role.find({ entity: 'dealer', entity_id: dealerId, personal_for: { $exists: false }, is_deleted: { $ne: true } });
  const idOf = await permissionIds();
  const nameOf = new Map([...idOf].map(([n, id]) => [String(id), n]));
  for (const role of roles) {
    const todo = ADDED_DEFAULTS.filter((n) => !(role.defaults_applied || []).includes(n));
    if (!todo.length) continue;
    const job = JOB_ROLES.find((j) => j.key === role.job_role);
    const has = new Set((role.permissions || []).map((id) => nameOf.get(String(id))).filter(Boolean));
    const wanted = todo.filter((n) => (job && job.permissions.includes(n))
      || (n === MANAGE_FORMS && has.has('Manage Account Information'))
      || ((n === MERGE_DUPLICATES || n === DUPLICATE_ALERTS) && !job && /admin/i.test(role.name || ''))
      || (!job && LEAD_PANEL_FOR_ALL.includes(n))
      || (!job && LEAD_PANEL_MANAGERS.includes(n) && has.has('Manage Leads')));
    const add = wanted.map((n) => idOf.get(n)).filter(Boolean);
    const have = new Set((role.permissions || []).map(String));
    role.permissions = [...role.permissions, ...add.filter((id) => !have.has(String(id)))];
    role.defaults_applied = [...(role.defaults_applied || []), ...todo];
    await role.save();
    if (add.length) await refreshPersonalRoles(role._id);
  }
}

async function bdcAsManager(dealerId) {
  const roles = await Role.find({ entity: 'dealer', entity_id: dealerId, personal_for: { $exists: false }, is_deleted: { $ne: true },
    job_role: { $in: ['bdc_agent', 'service_bdc_agent'] }, defaults_applied: { $ne: BDC_AS_MANAGER } });
  if (!roles.length) return;
  const idOf = await permissionIds();
  for (const role of roles) {
    const job = JOB_ROLES.find((j) => j.key === role.job_role);
    const have = new Set((role.permissions || []).map(String));
    const add = job.permissions.map((n) => idOf.get(n)).filter((id) => id && !have.has(String(id)));
    role.permissions = [...role.permissions, ...add];
    role.defaults_applied = [...(role.defaults_applied || []), BDC_AS_MANAGER];
    await role.save();
    if (add.length) await refreshPersonalRoles(role._id);
  }
}

async function syncDealerRoles(dealerId) {
  await applyAddedDefaults(dealerId);
  await bdcAsManager(dealerId);
  const live = await Role.find({ entity: 'dealer', entity_id: dealerId, personal_for: { $exists: false }, is_deleted: { $ne: true } })
    .select('name job_role custom').lean();
  const canonicalNames = new Set(JOB_ROLES.map((r) => r.name));
  const have = live.filter((r) => r.job_role && canonicalNames.has(r.name)).length;
  const extra = live.some((r) => !r.custom && !KEEP_ROLE.test(r.name) && !(r.job_role && canonicalNames.has(r.name)));
  if (have >= JOB_ROLES.length && !extra) return [];
  const changed = await seedJobRoles(dealerId);
  await consolidateRoles(dealerId);
  return changed;
}

export async function loadCaller(user) {
  if (!user) return null;
  if (user.type === 'admin') return { user, isTop: true, rank: 9, names: null, departments: [], level: 'admin' };
  const full = await User.findById(user._id).select('type parent_id departments role name')
    .populate({ path: 'role', populate: [{ path: 'permissions' }, { path: 'base_role', select: 'level department job_role name lead_scope' }] }).lean();
  if (!full) return null;
  if (!full.parent_id) return { user: full, isTop: true, rank: 9, names: null, departments: [], level: 'owner' };
  const role = full.role || {};
  const shape = role.base_role || role;
  const names = permissionsWithLegacyPages((role.permissions || []).map((p) => p?.permission_name).filter(Boolean), shape);
  const level = shape.level || null;
  const departments = full.departments?.length ? full.departments : (shape.department ? [shape.department] : []);
  const legacyBoss = !level && names.includes("Manage Employee's  Role");
  return { user: full, isTop: level === 'gm' || legacyBoss || role.name === 'Rooftop Admin', rank: level ? LEVEL_RANK[level] : (legacyBoss ? 3 : 2),
    names, departments, level };
}

export function roleShape(role) {
  return role?.base_role && typeof role.base_role === 'object' ? role.base_role : role || {};
}

export function canManagePerson(caller, target) {
  if (!caller) return false;
  if (caller.isTop) return true;
  if (caller.level !== 'manager' && caller.level) return false;
  if (!caller.names?.includes('Manage Employee')) return false;
  if (String(target?._id) === String(caller.user._id)) return false;
  const shape = roleShape(target?.role);
  const rank = shape.level ? LEVEL_RANK[shape.level] : 1;
  if (rank >= caller.rank) return false;
  const theirs = target?.departments?.length ? target.departments : (shape.department ? [shape.department] : []);
  if (!caller.departments.length) return true;
  return theirs.length > 0 && theirs.every((d) => caller.departments.includes(d));
}

export function canActAs(caller, target) {
  if (!caller || target?.type !== 'dealer' || !target?.parent_id) return false;
  if (String(target._id) === String(caller.user._id)) return false;
  const dealership = String(caller.user.parent_id || caller.user._id);
  if (String(target.parent_id) !== dealership) return false;
  if (caller.isTop) return true;
  if (caller.level !== 'manager') return false;
  const shape = roleShape(target.role);
  if (shape.level === 'gm' || shape.level === 'manager') return false;
  const theirs = target.departments?.length ? target.departments : (shape.department ? [shape.department] : []);
  if (!caller.departments.length) return true;
  return theirs.length > 0 && theirs.every((d) => caller.departments.includes(d));
}

export function canEditRole(caller, role) {
  if (!caller) return false;
  if (role?.level === 'gm') return ['owner', 'admin'].includes(caller.level);
  if (caller.isTop) return true;
  if (caller.level !== 'manager') return false;
  const rank = role.level ? LEVEL_RANK[role.level] : 1;
  return rank < caller.rank && Boolean(role.department) && caller.departments.includes(role.department);
}

export function grantCheck(caller, names) {
  if (!caller || caller.isTop) return [];
  const have = new Set(caller.names || []);
  return names.filter((n) => !have.has(n));
}

export async function refreshPersonalRoles(baseRoleId) {
  const base = await Role.findById(baseRoleId).lean();
  if (!base) return;
  const personal = await Role.find({ base_role: base._id, is_deleted: { $ne: true } }).lean();
  for (const p of personal) {
    const removed = new Set((p.removed || []).map(String));
    const set = new Set([...(base.permissions || []).map(String), ...(p.added || []).map(String)].filter((id) => !removed.has(id)));
    await Role.updateOne({ _id: p._id }, { $set: { permissions: [...set].map((id) => new mongoose.Types.ObjectId(id)) } });
  }
}

export async function setPersonalAccess(staff, baseRoleId, onIds) {
  const base = await Role.findById(baseRoleId).lean();
  if (!base) return null;
  const baseSet = new Set((base.permissions || []).map(String));
  const on = new Set(onIds.map(String));
  const added = [...on].filter((id) => !baseSet.has(id));
  const removed = [...baseSet].filter((id) => !on.has(id));
  const existing = await Role.findOne({ personal_for: staff._id, entity: 'dealer' });
  if (!added.length && !removed.length) {
    if (existing) { existing.is_deleted = true; existing.deleted_at = new Date(); await existing.save(); }
    return base._id;
  }
  const doc = existing || new Role({ entity: 'dealer', entity_id: base.entity_id, personal_for: staff._id });
  doc.name = `${base.name} · ${staff.name || 'person'} · ${String(staff._id).slice(-4)}`;
  doc.base_role = base._id;
  doc.added = added; doc.removed = removed;
  doc.permissions = [...on].map((id) => new mongoose.Types.ObjectId(id));
  doc.is_deleted = false; doc.deleted_at = undefined;
  await doc.save();
  return doc._id;
}

export async function markBack(userId, how, byName = null) {
  const u = await User.findById(userId).select('away away_history');
  if (!u?.away?.kind) return false;
  const entry = { kind: u.away.kind, since: u.away.since, return_at: u.away.return_at, back_at: new Date(), back_how: how, by_name: byName };
  u.away_history = [...(u.away_history || []), entry].slice(-50);
  u.away = undefined;
  await u.save();
  return true;
}
