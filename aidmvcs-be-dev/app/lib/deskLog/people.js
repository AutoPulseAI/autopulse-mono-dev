import mongoose from 'mongoose';
import DeskLogEntry from '../../models/DeskLogEntry.js';

export const LEAD_FIELD = Object.freeze({ salesperson_id: 'assigned_to', sales_manager_id: 'manager', bdc_agent_id: 'bdc_agent' });

const oid = (v) => (v && mongoose.isValidObjectId(String(v)) ? new mongoose.Types.ObjectId(String(v)) : null);

export function peopleFromLead(lead) {
  return Object.fromEntries(Object.entries(LEAD_FIELD).map(([k, f]) => [k, oid(lead?.[f])]));
}

export function leadBodyFor(set) {
  const body = {};
  for (const [k, f] of Object.entries(LEAD_FIELD)) if (k in set) body[f] = set[k] ? String(set[k]) : null;
  return body;
}

export async function syncVisitPeople(lead) {
  if (!lead?._id) return;
  await DeskLogEntry.updateMany({ lead_id: oid(lead._id) }, { $set: peopleFromLead(lead) }).catch(() => {});
}
