import mongoose from 'mongoose';
import AssignmentGroup from '@models/AssignmentGroup';
import AssignmentRule from '@models/AssignmentRule';
import { assignCaller, bad } from '../_shared';
import { staffFor } from '@lib/leadAssignment';
import { logActivity } from '@lib/activityLog';

export const runtime = 'nodejs';

async function members(dealerId, list) {
  const known = new Set((await staffFor(dealerId)).filter((s) => !s.disabled).map((s) => s._id));
  return [...new Set((list || []).map(String))].filter((id) => known.has(id));
}

function cleanName(v) {
  const name = String(v || '').trim().replace(/\s+/g, ' ');
  return name.length >= 2 && name.length <= 50 ? name : null;
}

export async function POST(req) {
  const t = await assignCaller(req);
  if (t.response) return t.response;
  const body = await req.json().catch(() => ({}));
  const name = cleanName(body.name);
  if (!name) return bad('Give the group a name (2-50 letters)');
  if (await AssignmentGroup.exists({ dealer_id: t.dealerId, name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), is_deleted: { $ne: true } })) return bad('A group with that name already exists');
  const group = await AssignmentGroup.create({ dealer_id: t.dealerId, name, members: await members(t.dealerId, body.members) });
  await logActivity({ dealer_id: t.dealerId, actor_type: 'staff', actor_id: t.user._id, actor_name: t.user.name || null, action: 'assignment_group_added', detail: `${name} (${group.members.length})` });
  return Response.json({ group }, { status: 201 });
}

export async function PUT(req) {
  const t = await assignCaller(req);
  if (t.response) return t.response;
  const body = await req.json().catch(() => ({}));
  if (!mongoose.isValidObjectId(body.id)) return bad('Group not found', 404);
  const group = await AssignmentGroup.findOne({ _id: body.id, dealer_id: t.dealerId, is_deleted: { $ne: true } });
  if (!group) return bad('Group not found', 404);
  if (body.name !== undefined) {
    const name = cleanName(body.name);
    if (!name) return bad('Give the group a name (2-50 letters)');
    group.name = name;
  }
  if (body.members !== undefined) group.members = await members(t.dealerId, body.members);
  if (body.add !== undefined) group.members = await members(t.dealerId, [...group.members.map(String), ...(body.add || [])]);
  if (!group.members.length && await AssignmentRule.exists({ dealer_id: t.dealerId, groups: group._id, is_deleted: { $ne: true } })) {
    return bad('This group is used by a rule, so it needs at least one person');
  }
  await group.save();
  await logActivity({ dealer_id: t.dealerId, actor_type: 'staff', actor_id: t.user._id, actor_name: t.user.name || null, action: 'assignment_group_changed', detail: `${group.name} (${group.members.length})` });
  return Response.json({ group });
}

export async function DELETE(req) {
  const t = await assignCaller(req);
  if (t.response) return t.response;
  const body = await req.json().catch(() => ({}));
  if (!mongoose.isValidObjectId(body.id)) return bad('Group not found', 404);
  const group = await AssignmentGroup.findOne({ _id: body.id, dealer_id: t.dealerId, is_deleted: { $ne: true } });
  if (!group) return bad('Group not found', 404);
  const using = await AssignmentRule.find({ dealer_id: t.dealerId, groups: group._id, is_deleted: { $ne: true } }).select('name').lean();
  if (using.length) return bad(`Used by: ${using.map((r) => r.name).join(', ')}. Remove it from those rules first.`, 409);
  group.is_deleted = true; group.deleted_at = new Date();
  await group.save();
  await logActivity({ dealer_id: t.dealerId, actor_type: 'staff', actor_id: t.user._id, actor_name: t.user.name || null, action: 'assignment_group_deleted', detail: group.name });
  return Response.json({ ok: true });
}
