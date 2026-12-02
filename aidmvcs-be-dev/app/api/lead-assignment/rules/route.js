import mongoose from 'mongoose';
import AssignmentRule from '@models/AssignmentRule';
import AssignmentGroup from '@models/AssignmentGroup';
import { assignCaller, bad } from '../_shared';
import { METHODS, staffFor, defaultMembers } from '@lib/leadAssignment';
import { logActivity } from '@lib/activityLog';

export const runtime = 'nodejs';

const ICONS = ['globe', 'wrench', 'phone', 'users', 'star', 'car', 'envelope', 'bolt'];

async function clean(body, dealerId, existing = null) {
  const out = {};
  if (body.name !== undefined || !existing) {
    const name = String(body.name || '').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 60) return { error: 'Give the rule a name (2-60 letters)' };
    out.name = name;
  }
  if (body.department !== undefined || !existing) {
    if (!['sales', 'service'].includes(body.department)) return { error: 'Pick Sales or Service' };
    out.department = body.department;
  }
  if (body.icon !== undefined) out.icon = ICONS.includes(body.icon) ? body.icon : 'globe';
  if (body.sources !== undefined) {
    const list = [...new Set((Array.isArray(body.sources) ? body.sources : []).map((s) => String(s).trim()).filter(Boolean))].slice(0, 50);
    out.sources = list.length ? list : ['any'];
  }
  if (body.method !== undefined) {
    if (!METHODS[body.method]) return { error: 'Pick an assignment method' };
    out.method = body.method;
  }
  const staff = await staffFor(dealerId);
  const known = new Set(staff.map((s) => s._id));
  if (body.members !== undefined) out.members = [...new Set((body.members || []).map(String))].filter((id) => known.has(id));
  if (body.groups !== undefined) {
    const ids = (body.groups || []).filter((id) => mongoose.isValidObjectId(id));
    const groups = await AssignmentGroup.find({ _id: { $in: ids }, dealer_id: dealerId, is_deleted: { $ne: true } }).select('_id members').lean();
    if (groups.some((g) => !(g.members || []).length)) return { error: 'An empty group cannot be used on a rule' };
    out.groups = groups.map((g) => g._id);
  }
  if (body.weights !== undefined) {
    const w = {};
    for (const [k, v] of Object.entries(body.weights || {})) if (known.has(k)) w[k] = Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
    out.weights = w;
  }
  for (const k of ['skip_away', 'include_manager', 'notify', 'active', 'reassign_on']) if (body[k] !== undefined) out[k] = body[k] === true;
  if (body.reassign_days !== undefined) {
    const d = Math.round(Number(body.reassign_days));
    if (!(d >= 1 && d <= 60)) return { error: 'Reassign after 1 to 60 days' };
    out.reassign_days = d;
  }
  const method = out.method || existing?.method;
  if (method === 'weighted') {
    const w = out.weights || existing?.weights || {};
    const total = Object.values(w).reduce((a, b) => a + b, 0);
    if (total && total !== 100) return { error: `Weighted shares must add up to 100% (now ${total}%)` };
  }
  const members = out.members ?? (existing?.members || []).map(String);
  const groups = out.groups ?? existing?.groups ?? [];
  if (method !== 'manual' && !members.length && !groups.length) return { error: 'Add at least one person or group to this rule' };
  return { out, staff };
}

async function log(t, action, detail) {
  await logActivity({ dealer_id: t.dealerId, actor_type: 'staff', actor_id: t.user._id, actor_name: t.user.name || 'Dealer account', action, detail });
}

export async function POST(req) {
  const t = await assignCaller(req);
  if (t.response) return t.response;
  const body = await req.json().catch(() => ({}));
  if (!t.canDept(body.department)) return bad('You can only add rules for your own department', 403);
  const staff = await staffFor(t.dealerId);
  if (body.members === undefined) body.members = defaultMembers(staff, body.department);
  const { out, error } = await clean(body, t.dealerId);
  if (error) return bad(error);
  const last = await AssignmentRule.findOne({ dealer_id: t.dealerId, is_deleted: { $ne: true } }).sort({ order: -1 }).select('order').lean();
  const rule = await AssignmentRule.create({ dealer_id: t.dealerId, ...out, order: (last?.order ?? -1) + 1, updated_by_name: t.user.name || null });
  await log(t, 'assignment_rule_added', `${rule.name} (${METHODS[rule.method]})`);
  return Response.json({ rule }, { status: 201 });
}

export async function PUT(req) {
  const t = await assignCaller(req);
  if (t.response) return t.response;
  const body = await req.json().catch(() => ({}));
  if (!mongoose.isValidObjectId(body.id)) return bad('Rule not found', 404);
  const rule = await AssignmentRule.findOne({ _id: body.id, dealer_id: t.dealerId, is_deleted: { $ne: true } });
  if (!rule) return bad('Rule not found', 404);
  if (!t.canDept(rule.department) || (body.department && !t.canDept(body.department))) return bad('This rule is for another department', 403);
  const { out, error } = await clean(body, t.dealerId, rule.toObject());
  if (error) return bad(error);
  Object.assign(rule, out, { updated_by_name: t.user.name || null });
  if (out.weights) rule.markModified('weights');
  await rule.save();
  await log(t, 'assignment_rule_changed', `${rule.name}: ${Object.keys(out).join(', ')}`);
  return Response.json({ rule });
}

export async function PATCH(req) {
  const t = await assignCaller(req);
  if (t.response) return t.response;
  const body = await req.json().catch(() => ({}));
  const order = (Array.isArray(body.order) ? body.order : []).filter((id) => mongoose.isValidObjectId(id));
  const rules = await AssignmentRule.find({ _id: { $in: order }, dealer_id: t.dealerId, is_deleted: { $ne: true } }).select('_id department').lean();
  if (rules.some((r) => !t.canDept(r.department))) return bad('You can only reorder your own department\'s rules', 403);
  await Promise.all(order.map((id, i) => AssignmentRule.updateOne({ _id: id, dealer_id: t.dealerId }, { $set: { order: i } })));
  await log(t, 'assignment_rules_reordered', 'Rule order changed');
  return Response.json({ ok: true });
}

export async function DELETE(req) {
  const t = await assignCaller(req);
  if (t.response) return t.response;
  const body = await req.json().catch(() => ({}));
  if (!mongoose.isValidObjectId(body.id)) return bad('Rule not found', 404);
  const rule = await AssignmentRule.findOne({ _id: body.id, dealer_id: t.dealerId, is_deleted: { $ne: true } });
  if (!rule) return bad('Rule not found', 404);
  if (!t.canDept(rule.department)) return bad('This rule is for another department', 403);
  rule.is_deleted = true; rule.deleted_at = new Date(); rule.active = false;
  await rule.save();
  await log(t, 'assignment_rule_deleted', rule.name);
  return Response.json({ ok: true });
}
