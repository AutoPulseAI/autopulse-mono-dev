import crypto from 'crypto';
import { employeeClash, sendResetLink, sendSignInDetails } from '@lib/employeeIdentity';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import Role from '@models/Role';
import User from '@models/User';
import { denied } from '@lib/apiGuard';
import { teamCaller } from '../_shared';
import { canManagePerson, grantCheck, permissionIds, setPersonalAccess } from '@lib/teamAccess';
import { cancelTimeOff, endCurrent, planTimeOff } from '@lib/timeOff';
import { validDepartments } from '@lib/departmentNames';
import { parseWorkSchedule } from '@lib/workSchedule';
import { normalizeUserEmail } from '@utils/userEmail';
import { sendStaffAccountEmail } from '@lib/emailservice';
import { TOGGLES } from '@lib/jobRoles';
import { logActivity } from '@lib/activityLog';
import { parseDeskExtension, parseDeskPhone } from '@lib/deskPhone';

export const runtime = 'nodejs';

const KNOWN = new Set(TOGGLES.flatMap((t) => [t.perm, t.viewOnly].filter(Boolean)));
const bad = (message, status = 400) => Response.json({ message }, { status });

async function loadRole(dealerId, roleId) {
  if (!mongoose.isValidObjectId(roleId)) return null;
  return Role.findOne({ _id: roleId, entity: 'dealer', entity_id: dealerId, personal_for: { $exists: false }, is_deleted: { $ne: true } })
    .populate('permissions', 'permission_name').lean();
}

async function loadPerson(dealerId, id) {
  if (!mongoose.isValidObjectId(id)) return null;
  return User.findOne({ _id: id, parent_id: dealerId, type: 'dealer', is_deleted: { $ne: true } })
    .populate({ path: 'role', populate: [{ path: 'permissions', select: 'permission_name' }, { path: 'base_role', select: 'name level department job_role lead_scope' }] });
}

async function defaultBoss(dealerId, role, departments) {
  const roles = await Role.find({ entity: 'dealer', entity_id: dealerId, level: { $in: ['manager', 'gm'] }, is_deleted: { $ne: true } }).select('_id level department').lean();
  const dept = departments[0] || role?.department;
  const managerRoles = roles.filter((r) => r.level === 'manager' && r.department === dept).map((r) => r._id);
  const gmRoles = roles.filter((r) => r.level === 'gm').map((r) => r._id);
  const order = role?.level === 'manager' ? [gmRoles] : [managerRoles, gmRoles];
  for (const ids of order) {
    if (!ids.length) continue;
    const personal = await Role.find({ base_role: { $in: ids } }).select('_id').lean();
    const boss = await User.findOne({ parent_id: dealerId, type: 'dealer', role: { $in: [...ids, ...personal.map((p) => p._id)] } }).select('_id').lean();
    if (boss) return boss._id;
  }
  return undefined;
}

async function applyFields(t, person, body, role, isNew) {
  const { caller, dealerId, user } = t;
  if (body.name !== undefined) {
    const name = String(body.name || '').trim().replace(/\s+/g, ' ');
    if (!name || name.length > 80) return 'A name is needed';
    person.name = name;
  }
  if (body.phone !== undefined) {
    const phone = String(body.phone || '').replace(/[^\d+]/g, '').slice(0, 16) || undefined;
    if (phone && phone !== person.phone) {
      const clash = await employeeClash({ dealerId, phone, exceptId: person._id });
      if (clash) return clash;
    }
    person.phone = phone;
  }
  if (body.desk_phone !== undefined) {
    const parsed = parseDeskPhone(body.desk_phone);
    if (parsed.error) return parsed.error;
    person.desk_phone = parsed.value;
  }
  if (body.desk_extension !== undefined) {
    const parsed = parseDeskExtension(body.desk_extension);
    if (parsed.error) return parsed.error;
    person.desk_extension = parsed.value;
  }
  if (body.email !== undefined) {
    const email = normalizeUserEmail(body.email);
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) return 'A valid email is needed';
    if (email !== person.email) {
      const clash = await employeeClash({ dealerId, email, exceptId: person._id });
      if (clash) return clash;
    }
    person.email = email;
  }
  if (body.departments !== undefined) person.departments = validDepartments(body.departments);
  else if (isNew && role?.department) person.departments = [role.department];
  if (body.work_schedule !== undefined) {
    const parsed = parseWorkSchedule(body.work_schedule);
    if (parsed.error) return parsed.error;
    person.work_schedule = parsed.value ?? undefined;
  }
  if (body.reports_to !== undefined) {
    if (!body.reports_to) person.reports_to = undefined;
    else if (!mongoose.isValidObjectId(body.reports_to) || String(body.reports_to) === String(person._id)
      || !(await User.exists({ _id: body.reports_to, parent_id: dealerId, type: 'dealer' }))) return 'Pick who they report to from the list';
    else person.reports_to = body.reports_to;
  } else if (isNew) {
    person.reports_to = await defaultBoss(dealerId, role, person.departments || []);
  }
  if (body.login_disabled !== undefined) {
    if (String(person._id) === String(user._id) && body.login_disabled) return "You can't switch off your own sign-in";
    person.login_disabled = body.login_disabled ? true : undefined;
  }
  if (role) {
    const toggles = Array.isArray(body.permissions) ? body.permissions.filter((n) => KNOWN.has(n)) : null;
    const roleNames = (role.permissions || []).map((p) => p.permission_name);
    const on = toggles ? [...roleNames.filter((n) => !KNOWN.has(n)), ...toggles] : roleNames;
    const changed = toggles ? [...on.filter((n) => !roleNames.includes(n)), ...roleNames.filter((n) => !on.includes(n))] : [];
    const over = grantCheck(caller, changed);
    if (over.length) return `You can't give access you don't have: ${over.join(', ')}`;
    if (isNew) { person.role = role._id; await person.save(); }
    const idOf = await permissionIds();
    person.role = await setPersonalAccess(person, role._id, on.map((n) => idOf.get(n)).filter(Boolean));
  }
  return null;
}

export async function POST(req) {
  const t = await teamCaller(req);
  if (t.response) return t.response;
  const { caller, dealerId } = t;
  const body = await req.json().catch(() => ({}));
  const role = await loadRole(dealerId, body.role_id);
  if (!role) return bad('Pick a job role');
  const draft = { departments: validDepartments(body.departments || (role.department ? [role.department] : [])), role };
  if (!canManagePerson(caller, draft)) return denied(403, 'You can only add people under you, in your department');
  const email = normalizeUserEmail(body.email);
  if (!email || !/^\S+@\S+\.\S+$/.test(email)) return bad('A valid email is needed');
  const clash = await employeeClash({ dealerId, email });
  if (clash) return bad(clash);
  const password = String(body.password || '').trim() || crypto.randomBytes(6).toString('base64url');
  const person = new User({ name: 'x', email, password: await bcrypt.hash(password, 10), type: 'dealer', parent_id: dealerId });
  const problem = await applyFields(t, person, { ...body, email: undefined, name: body.name ?? '' }, role, true);
  if (problem) return bad(problem);
  await person.save();
  const owner = await User.findById(dealerId).select('name email phone website').lean();
  await sendStaffAccountEmail({ email, name: person.name, password, type: 'dealer', createdBy: owner || null,
    loginUrl: `${process.env.NEXT_PUBLIC_BASE_URL}/dealer` }).catch((e) => console.error('[team] welcome email failed', e?.message));
  await logActivity({ dealer_id: dealerId, actor_type: 'staff', actor_id: t.user._id, actor_name: t.user.name, action: 'employee_added',
    detail: `${person.name} added as ${role.name}` });
  if (body.away) {
    const r = await planTimeOff({ dealerId, person, input: body.away, by: t.user });
    if (r.error) return Response.json({ id: person._id, message: `Added, but the time off was not saved: ${r.error}` }, { status: 201 });
  }
  return Response.json({ id: person._id }, { status: 201 });
}

export async function PUT(req) {
  const t = await teamCaller(req);
  if (t.response) return t.response;
  const { caller, dealerId } = t;
  const body = await req.json().catch(() => ({}));
  const person = await loadPerson(dealerId, body.id);
  if (!person) return denied(404, 'Employee not found');
  if (!canManagePerson(caller, person)) return denied(403, 'This person is above you or in another department');
  let role = null;
  if (body.role_id !== undefined || body.permissions !== undefined) {
    role = await loadRole(dealerId, body.role_id || person.role?.base_role?._id || person.role?._id);
    if (!role) return bad('Pick a job role');
    if (!canManagePerson(caller, { ...person.toObject(), role })) return denied(403, 'You can only give roles under you');
  }
  const oldEmail = person.email;
  const problem = await applyFields(t, person, body, role, false);
  if (problem) return bad(problem);
  await person.save();
  if (body.send_sign_in && person.email !== oldEmail) {
    const owner = await User.findById(dealerId).select('name email phone website').lean();
    await sendSignInDetails(person, { owner, purpose: 'email_changed' }).catch((e) => console.error('[team] sign-in email failed', e?.message));
  }
  if (body.away === null) await endCurrent(person._id, 'manager', t.user.name || null);
  else if (body.away) {
    const r = await planTimeOff({ dealerId, person, input: body.away, by: t.user });
    if (r.error) return bad(`Saved, but the time off was not added: ${r.error}`);
  }
  return Response.json({ ok: true });
}

export async function PATCH(req) {
  const t = await teamCaller(req);
  if (t.response) return t.response;
  const { caller, dealerId, user } = t;
  const body = await req.json().catch(() => ({}));
  const ids = (Array.isArray(body.ids) ? body.ids : []).filter((id) => mongoose.isValidObjectId(id)).slice(0, 500);
  if (!ids.length) return bad('Pick at least one employee');
  const people = await User.find({ _id: { $in: ids }, parent_id: dealerId, type: 'dealer', is_deleted: { $ne: true } })
    .populate({ path: 'role', populate: [{ path: 'permissions', select: 'permission_name' }, { path: 'base_role', select: 'name level department job_role lead_scope' }] });
  const allowed = people.filter((p) => canManagePerson(caller, p));
  const skipped = people.length - allowed.length;
  let role = null;
  if (body.action === 'role') {
    role = await loadRole(dealerId, body.role_id);
    if (!role) return bad('Pick a job role');
  }
  let done = 0;
  const problems = [];
  for (const person of allowed) {
    if (body.action === 'away') {
      const r = await planTimeOff({ dealerId, person, input: body.away || {}, by: user });
      if (r.error) { problems.push(allowed.length > 1 ? `${person.name}: ${r.error}` : r.error); continue; }
    } else if (body.action === 'cancel_time_off') {
      const r = await cancelTimeOff({ dealerId, person, entryId: body.entry_id, by: user });
      if (r.error) { problems.push(r.error); continue; }
    } else if (body.action === 'back') {
      await endCurrent(person._id, 'manager', user.name || null);
    } else if (body.action === 'department') {
      person.departments = validDepartments(body.departments);
      await person.save();
    } else if (body.action === 'role') {
      if (!canManagePerson(caller, { ...person.toObject(), role })) continue;
      person.role = role._id;
      if (role.department) person.departments = [role.department];
      await person.save();
      await Role.updateMany({ personal_for: person._id }, { $set: { is_deleted: true, deleted_at: new Date() } });
    } else if (body.action === 'deactivate' || body.action === 'activate') {
      if (String(person._id) === String(user._id)) continue;
      person.login_disabled = body.action === 'deactivate' ? true : undefined;
      await person.save();
    } else if (body.action === 'send_setup' || body.action === 'send_reset') {
      try {
        if (body.action === 'send_setup') {
          const owner = await User.findById(dealerId).select('name email phone website').lean();
          await sendSignInDetails(person, { owner, purpose: 'resend' });
        } else {
          await sendResetLink(person);
        }
      } catch { problems.push(`${person.name}: the email could not be sent`); continue; }
      await logActivity({ dealer_id: dealerId, actor_type: 'staff', actor_id: user._id, actor_name: user.name,
        action: body.action === 'send_setup' ? 'employee_setup_sent' : 'employee_reset_sent',
        detail: `${body.action === 'send_setup' ? 'Setup email' : 'Password reset link'} sent to ${person.name} (${person.email})` });
    } else {
      return bad('Unknown action');
    }
    done += 1;
  }
  if (!done && problems.length) return bad(problems.join('; '));
  return Response.json({ done, skipped, problems });
}
