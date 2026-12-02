import mongoose from 'mongoose';
import Notification from '../models/Notification.js';
import Role from '../models/Role.js';
import User from '../models/User.js';
import { leadDepartment } from './departmentNames.js';

export async function notify({ dealerId, userIds = [], kind, lead = null, text, byName = null, skip = [] }) {
  try {
    const skipSet = new Set(skip.filter(Boolean).map(String));
    const ids = [...new Set(userIds.filter((id) => id && mongoose.isValidObjectId(id)).map(String))].filter((id) => !skipSet.has(id));
    if (!ids.length) return 0;
    const name = lead?.name || [lead?.first_name, lead?.last_name].filter(Boolean).join(' ') || null;
    await Notification.insertMany(ids.map((id) => ({ dealer_id: String(dealerId), user_id: id, kind, lead_id: lead?._id || null,
      name, text, by_name: byName, at: new Date() })));
    return ids.length;
  } catch (error) {
    console.error('[notify] failed', kind, error?.message);
    return 0;
  }
}

export async function managersFor(dealerId, lead) {
  return roleHolders(dealerId, leadDepartment(lead), ['manager', 'gm']);
}

export async function roleHolders(dealerId, dept, levels) {
  const roles = await Role.find({ entity: 'dealer', entity_id: dealerId, level: { $in: levels }, is_deleted: { $ne: true } })
    .select('_id level department').lean();
  const wanted = roles.filter((r) => r.level === 'gm' || r.department === dept).map((r) => r._id);
  if (!wanted.length) return [];
  const personal = await Role.find({ base_role: { $in: wanted }, is_deleted: { $ne: true } }).select('_id').lean();
  const people = await User.find({ parent_id: dealerId, type: 'dealer', login_disabled: { $ne: true },
    role: { $in: [...wanted, ...personal.map((p) => p._id)] } }).select('_id').lean();
  return people.map((p) => String(p._id));
}
