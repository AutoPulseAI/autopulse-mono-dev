import crypto from 'crypto';
import mongoose from 'mongoose';
import Lead from '../models/Lead.js';
import User from '../models/User.js';
import Email from '../models/Email.js';
import AssignmentRule from '../models/AssignmentRule.js';
import AssignmentGroup from '../models/AssignmentGroup.js';
import AssignmentEvent from '../models/AssignmentEvent.js';
import { notify, roleHolders } from './notify.js';
import { syncCustomerOwner } from './customerOwner.js';

async function logActivity(entry) {
  try {
    const m = await import('./activityLog.js');
    return await m.logActivity(entry);
  } catch {
    try {
      const { default: ActivityLog } = await import('../models/ActivityLog.js');
      return await ActivityLog.create({ at: new Date(), ...entry, dealer_id: String(entry.dealer_id) });
    } catch (error) {
      console.error('[assignment] could not log', error?.message);
      return null;
    }
  }
}

export const METHODS = Object.freeze({
  round_robin: 'Round Robin', least_active: 'Least Active', weighted: 'Weighted', previous_owner: 'Previous Owner', manual: 'Manual Assignment',
});
const CLOSED = ['closed - lost', 'closed lost', 'closed - no longer owns', 'lost', 'dead', 'sold', 'delivered', 'closed - won', 'closed won'];
const DAY_MS = 86400000;

export function isOpenLead(lead) {
  const s = String(lead?.fe_lead_status || lead?.lead_status || lead?.status || '').trim().toLowerCase();
  return !CLOSED.includes(s);
}

export function leadName(lead) {
  return lead?.name || [lead?.first_name, lead?.last_name].filter(Boolean).join(' ') || 'Lead';
}

export async function settingsFor(dealerId) {
  const d = await User.findById(dealerId).select('lead_assignment').lean();
  return { enabled: d?.lead_assignment?.enabled === true, changed_by_name: d?.lead_assignment?.changed_by_name || null,
    changed_at: d?.lead_assignment?.changed_at || null };
}

export async function staffFor(dealerId) {
  const staff = await User.find({ parent_id: dealerId, type: 'dealer', is_deleted: { $ne: true } })
    .select('name departments role away login_disabled').populate({ path: 'role', select: 'level department base_role job_role', populate: { path: 'base_role', select: 'level department job_role' } }).lean();
  return staff.map((s) => {
    const shape = s.role?.base_role && typeof s.role.base_role === 'object' ? s.role.base_role : s.role || {};
    return { _id: String(s._id), name: s.name || 'Staff', level: shape.level || null, job_role: shape.job_role || null,
      departments: s.departments?.length ? s.departments : (shape.department ? [shape.department] : []),
      away: Boolean(s.away?.kind), disabled: s.login_disabled === true };
  });
}

export const available = (p) => p && !p.away && !p.disabled;

async function groupMembers(dealerId, groupIds) {
  if (!groupIds?.length) return [];
  const groups = await AssignmentGroup.find({ _id: { $in: groupIds }, dealer_id: String(dealerId), is_deleted: { $ne: true } }).select('members').lean();
  return groups.flatMap((g) => (g.members || []).map(String));
}

export async function ruleCandidates(rule, staff) {
  const picked = [...new Set([...(rule.members || []).map(String), ...(await groupMembers(rule.dealer_id, rule.groups))])];
  const ids = picked.length || (rule.members || []).length || (rule.groups || []).length ? picked : defaultMembers(staff, rule.department);
  const byId = new Map(staff.map((s) => [s._id, s]));
  return ids.map((id) => byId.get(id)).filter((p) => p && !p.disabled).sort((a, b) => a._id.localeCompare(b._id));
}

export function sourceMatches(rule, lead) {
  const list = (rule.sources || []).map((s) => String(s).trim().toLowerCase());
  if (!list.length || list.includes('any')) return true;
  const src = [lead?.source, lead?.sub_source, lead?.data?.provider].map((s) => String(s || '').trim().toLowerCase()).filter(Boolean);
  return src.some((s) => list.includes(s));
}

async function openLoad(dealerId, ids) {
  if (!ids.length) return new Map();
  const rows = await Lead.aggregate([
    { $match: { dealer_id: String(dealerId), assigned_to: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) }, is_deleted: { $ne: true } } },
    { $project: { assigned_to: 1, s: { $toLower: { $ifNull: ['$fe_lead_status', { $ifNull: ['$lead_status', { $ifNull: ['$status', ''] }] }] } } } },
    { $match: { s: { $nin: CLOSED } } },
    { $group: { _id: '$assigned_to', n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
}

export async function pickFrom(rule, pool, { lead = null, given = {} } = {}) {
  if (!pool.length) return { pick: null, why: 'Nobody on this rule is available' };
  if (rule.method === 'least_active') {
    const load = await openLoad(rule.dealer_id, pool.map((p) => p._id));
    const extra = (id) => (load.get(id) || 0) + (given[id] || 0);
    const pick = [...pool].sort((a, b) => extra(a._id) - extra(b._id) || a.name.localeCompare(b.name))[0];
    return { pick, why: `${pick.name} had the fewest open leads (${load.get(pick._id) || 0})` };
  }
  if (rule.method === 'weighted') {
    const w = rule.weights || {};
    const total = pool.reduce((t, p) => t + (Number(w[p._id]) || 0), 0) || pool.length;
    const counts = { ...(rule.given || {}) };
    Object.entries(given).forEach(([k, v]) => { counts[k] = (counts[k] || 0) + v; });
    const sum = pool.reduce((t, p) => t + (counts[p._id] || 0), 0) + 1;
    const share = (p) => (Number(w[p._id]) || (total === pool.length ? 1 : 0)) / total;
    const pick = [...pool].sort((a, b) => ((counts[a._id] || 0) - share(a) * sum) - ((counts[b._id] || 0) - share(b) * sum) || a.name.localeCompare(b.name))[0];
    return { pick, why: `${pick.name} is furthest below their ${Math.round(share(pick) * 100)}% share` };
  }
  if (rule.method === 'previous_owner' && lead?.customer_id) {
    const prev = await Lead.findOne({ dealer_id: String(rule.dealer_id), customer_id: lead.customer_id, _id: { $ne: lead._id }, assigned_to: { $ne: null } })
      .sort({ updatedAt: -1 }).select('assigned_to').lean();
    const owner = prev && pool.find((p) => p._id === String(prev.assigned_to));
    if (owner) return { pick: owner, why: `${owner.name} worked this customer before` };
  }
  const after = rule.rr_last ? String(rule.rr_last) : null;
  const order = pool.map((p) => p._id);
  const idx = after ? order.findIndex((id) => id > after) : 0;
  const pick = pool[idx < 0 ? 0 : idx];
  const why = rule.method === 'previous_owner' ? `No earlier owner free, so ${pick.name} by Round Robin` : `${pick.name} was next in turn`;
  return { pick, why };
}

export async function matchRule(dealerId, lead) {
  const rules = await AssignmentRule.find({ dealer_id: String(dealerId), active: true, is_deleted: { $ne: true } }).sort({ order: 1, createdAt: 1 }).lean();
  const dept = ['sales', 'service'].includes(lead?.department) ? lead.department : 'sales';
  return rules.find((r) => r.department === dept && sourceMatches(r, lead)) || null;
}

function chainFrom(staff, dept, fromLevel, skip = []) {
  const inDept = (p) => p.departments.includes(dept);
  const steps = [];
  if (!['bdc', 'manager', 'gm'].includes(fromLevel)) steps.push(['BDC agent', staff.filter((p) => p.level === 'bdc' && inDept(p))]);
  if (!['manager', 'gm'].includes(fromLevel)) steps.push(['manager', staff.filter((p) => p.level === 'manager' && inDept(p))]);
  if (fromLevel !== 'gm') steps.push(['General Manager', staff.filter((p) => p.level === 'gm')]);
  for (const [label, people] of steps) {
    const free = people.filter((p) => available(p) && !skip.includes(p._id)).sort((a, b) => a._id.localeCompare(b._id));
    if (free.length) return { label, people: free };
  }
  return null;
}

function turnOf(list, key) {
  const h = crypto.createHash('md5').update(String(key)).digest();
  return list[h.readUInt32BE(0) % list.length];
}

export async function chooseForNewLead(lead) {
  const dealerId = String(lead.dealer_id || '');
  if (!dealerId || !mongoose.isValidObjectId(dealerId) || lead.assigned_to) return null;
  if (!(await settingsFor(dealerId)).enabled) return null;
  const first = await matchRule(dealerId, lead);
  if (!first) return null;
  if (first.method === 'manual') return { rule: first, pick: null, why: 'Manual Assignment: waiting for a manager', manual: true };
  const { syncDealerTimeOff } = await import('./timeOff.js');
  await syncDealerTimeOff(dealerId);
  const staff = await staffFor(dealerId);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const rule = attempt ? await AssignmentRule.findById(first._id).lean() : first;
    const all = await ruleCandidates(rule, staff);
    const pool = rule.skip_away ? all.filter(available) : all;
    let { pick, why } = await pickFrom(rule, pool, { lead });
    const skipped = all.filter((p) => !available(p)).map((p) => p.name);
    if (pick && skipped.length && rule.skip_away) why += ` (skipped away: ${skipped.join(', ')})`;
    if (!pick) {
      const fallback = rule.include_manager ? chainFrom(staff, rule.department, 'bdc') : chainFrom(staff, rule.department, 'staff');
      const step = rule.include_manager ? fallback : (fallback?.label === 'BDC agent' ? fallback : null);
      if (step) { pick = turnOf(step.people, lead._id || lead.email || Date.now()); why = `Nobody on the rule was free, so ${step.label} ${pick.name}`; }
      return { rule, pick, why, manual: false };
    }
    const res = await AssignmentRule.updateOne({ _id: rule._id, rr_last: rule.rr_last || null },
      { $set: { rr_last: new mongoose.Types.ObjectId(pick._id), [`last_given.${pick._id}`]: new Date() }, $inc: { [`given.${pick._id}`]: 1 } });
    if (res.modifiedCount) return { rule, pick, why, manual: false };
  }
  return null;
}

export async function recordAutoAssignment(lead, choice) {
  try {
    const dealerId = String(lead.dealer_id);
    const name = leadName(lead);
    if (choice.manual || !choice.pick) {
      await AssignmentEvent.create({ dealer_id: dealerId, lead_id: lead._id, lead_name: name, kind: 'manual_queue', rule_id: choice.rule._id,
        rule_name: choice.rule.name, method: choice.rule.method, why: choice.why || 'Nobody available, left in the Bucket' });
      const ids = await roleHolders(dealerId, choice.rule.department, ['manager', 'gm']);
      await notify({ dealerId, userIds: ids, kind: 'assign_needed', lead, text: `New lead needs assigning (${choice.rule.name}): ${choice.why || 'nobody available'}` });
      return;
    }
    const now = await Lead.findById(lead._id).select('assigned_to').lean();
    if (now && String(now.assigned_to || '') !== String(choice.pick._id)) {
      if (!now.assigned_to) return;
      const owner = await User.findById(now.assigned_to).select('name').lean();
      await AssignmentEvent.create({ dealer_id: dealerId, lead_id: lead._id, lead_name: name, kind: 'auto', to_id: now.assigned_to, to_name: owner?.name || 'Staff',
        rule_id: choice.rule._id, rule_name: choice.rule.name, method: choice.rule.method, why: `Customer already belongs to ${owner?.name || 'someone'}, so it stays with them` });
      if (choice.rule.notify !== false) await notify({ dealerId, userIds: [String(now.assigned_to)], kind: 'assigned', lead, text: 'New lead from your customer.' });
      return;
    }
    await syncCustomerOwner(lead._id);
    await AssignmentEvent.create({ dealer_id: dealerId, lead_id: lead._id, lead_name: name, kind: 'auto', to_id: choice.pick._id, to_name: choice.pick.name,
      rule_id: choice.rule._id, rule_name: choice.rule.name, method: choice.rule.method, why: choice.why });
    await logActivity({ dealer_id: dealerId, lead_id: lead._id, customer_id: lead.customer_id || null, actor_type: 'system', action: 'lead_reassigned',
      from: null, to: choice.pick.name, detail: `Assigned by rule "${choice.rule.name}" (${METHODS[choice.rule.method]}): ${choice.why}`, to_id: choice.pick._id });
    if (choice.rule.notify !== false) {
      await notify({ dealerId, userIds: [choice.pick._id], kind: 'assigned', lead, text: `New lead for you (${choice.rule.name}).` });
    }
  } catch (error) {
    console.error('[assignment] could not record', error?.message);
  }
}

async function lastStaffTouch(lead, ownerId, since) {
  const owner = new mongoose.Types.ObjectId(String(ownerId));
  const mail = await Email.findOne({ lead_id: lead._id, message_by: owner, timestamp: { $gte: since } }).select('_id').lean();
  if (mail) return true;
  const { default: ActivityLog } = await import('../models/ActivityLog.js');
  return Boolean(await ActivityLog.exists({ lead_id: lead._id, actor_type: 'staff', actor_id: owner, at: { $gte: since } }));
}

async function ownerSince(lead) {
  const { default: ActivityLog } = await import('../models/ActivityLog.js');
  const last = await ActivityLog.findOne({ lead_id: lead._id, action: 'lead_reassigned', to_id: lead.assigned_to }).sort({ at: -1 }).select('at').lean();
  return last?.at || lead.createdAt || new Date(0);
}

export async function moveLead({ lead, to, from, kind, why, rule = null, batchId = null, byName = null, notifyPeople = true }) {
  const dealerId = String(lead.dealer_id);
  const res = await Lead.updateOne({ _id: lead._id, assigned_to: from ? new mongoose.Types.ObjectId(from._id) : lead.assigned_to ?? null },
    to ? { $set: { assigned_to: new mongoose.Types.ObjectId(to._id) } } : { $set: { assigned_to: null } });
  if (!res.modifiedCount) return false;
  if (!['service', 'parts'].includes(lead.department)) {
    await Lead.updateOne({ _id: lead._id, bdc_agent: { $in: [null, ...(from?._id ? [new mongoose.Types.ObjectId(from._id)] : [])] } },
      to ? { $set: { bdc_agent: new mongoose.Types.ObjectId(to._id) } } : { $unset: { bdc_agent: 1 } });
  }
  await syncCustomerOwner(lead._id);
  await AssignmentEvent.create({ dealer_id: dealerId, lead_id: lead._id, lead_name: leadName(lead), kind, from_id: from?._id || null, from_name: from?.name || null,
    to_id: to?._id || null, to_name: to?.name || 'Bucket', rule_id: rule?._id || null, rule_name: rule?.name || null, method: rule?.method || null, why, batch_id: batchId, by_name: byName });
  await logActivity({ dealer_id: dealerId, lead_id: lead._id, customer_id: lead.customer_id || null, actor_type: byName ? 'staff' : 'system', actor_name: byName,
    action: 'lead_reassigned', from: from?.name || null, to: to?.name || 'Bucket', detail: why, from_id: from?._id ? new mongoose.Types.ObjectId(from._id) : undefined,
    to_id: to?._id ? new mongoose.Types.ObjectId(to._id) : undefined });
  if (notifyPeople) {
    if (to) await notify({ dealerId, userIds: [to._id], kind: 'assigned', lead, byName, text: `This lead is now yours: ${why}` });
    if (from) await notify({ dealerId, userIds: [from._id], kind: 'taken', lead, byName, text: `This lead moved to ${to?.name || 'the Bucket'}: ${why}` });
  }
  return true;
}

const lastSweep = new Map();
export async function sweepNoResponse(dealerId, { force = false, now = new Date() } = {}) {
  const key = String(dealerId);
  if (!force && Date.now() - (lastSweep.get(key) || 0) < 5 * 60000) return 0;
  lastSweep.set(key, Date.now());
  try {
    const settings = await settingsFor(dealerId);
    if (!settings.enabled) return 0;
    const enabledAt = settings.changed_at ? new Date(settings.changed_at) : now;
    const all = await AssignmentRule.find({ dealer_id: key, active: true, is_deleted: { $ne: true } }).sort({ order: 1 }).lean();
    const rules = all.filter((r) => r.reassign_on !== false);
    if (!rules.length) return 0;
    const minDays = Math.min(...rules.map((r) => r.reassign_days || 30));
    const { syncDealerTimeOff } = await import('./timeOff.js');
    await syncDealerTimeOff(dealerId);
    const staff = await staffFor(dealerId);
    const byId = new Map(staff.map((s) => [s._id, s]));
    const leads = await Lead.find({ dealer_id: key, assigned_to: { $ne: null }, is_deleted: { $ne: true }, createdAt: { $lte: new Date(now - minDays * DAY_MS) } })
      .select('dealer_id assigned_to department source sub_source customer_id name first_name last_name status lead_status fe_lead_status createdAt data').limit(2000).lean();
    let moved = 0;
    for (const lead of leads) {
      if (!isOpenLead(lead)) continue;
      const owner = byId.get(String(lead.assigned_to));
      if (!owner) continue;
      const rule = all.find((r) => r.department === (lead.department === 'service' ? 'service' : 'sales') && sourceMatches(r, lead));
      if (!rule || rule.reassign_on === false) continue;
      const owned = await ownerSince(lead);
      const since = owned > enabledAt ? owned : enabledAt;
      if (now - since < (rule.reassign_days || 30) * DAY_MS) continue;
      if (await lastStaffTouch(lead, owner._id, since)) continue;
      const step = chainFrom(staff, rule.department, owner.level, [owner._id]);
      const to = step ? turnOf(step.people, lead._id) : null;
      const why = `No response from ${owner.name} in ${rule.reassign_days} days, so ${to ? `${step.label} ${to.name}` : 'the Bucket'}`;
      if (await moveLead({ lead, to, from: owner, kind: 'escalation', why, rule })) {
        moved += 1;
        if (!to) await notify({ dealerId: key, userIds: [key], kind: 'assign_needed', lead, text: why });
      }
    }
    return moved;
  } catch (error) {
    console.error('[assignment] sweep failed', error?.message);
    return 0;
  }
}

export const DEFAULT_JOBS = Object.freeze({ sales: ['salesperson', 'bdc_agent'], service: ['service_advisor', 'service_bdc_agent'] });

export const MANAGER_JOBS = Object.freeze({ sales: 'sales_manager', service: 'service_manager' });

export function defaultMembers(staff, dept) {
  const active = staff.filter((p) => p.departments.includes(dept) && !p.disabled);
  const reps = active.filter((p) => (p.job_role ? (DEFAULT_JOBS[dept] || []).includes(p.job_role) : ['staff', 'bdc'].includes(p.level)));
  const list = reps.length ? reps : active.filter((p) => (p.job_role ? p.job_role === MANAGER_JOBS[dept] : p.level === 'manager'));
  return list.map((p) => p._id);
}

export async function ensureDefaultRules(dealerId) {
  const key = String(dealerId);
  if (await AssignmentRule.exists({ dealer_id: key })) return;
  const staff = await staffFor(key);
  await AssignmentRule.insertMany([
    { dealer_id: key, name: 'Sales Leads', icon: 'globe', department: 'sales', sources: ['any'], method: 'round_robin', members: defaultMembers(staff, 'sales'), order: 0 },
    { dealer_id: key, name: 'Service Leads', icon: 'wrench', department: 'service', sources: ['any'], method: 'round_robin', members: defaultMembers(staff, 'service'), order: 1 },
  ]);
}
