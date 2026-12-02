import mongoose from 'mongoose';
import ActivityLog from '@models/ActivityLog';
import User from '@models/User';
import { denied } from '@lib/apiGuard';
import { teamCaller } from '../_shared';

export const runtime = 'nodejs';

export async function GET(req) {
  const t = await teamCaller(req);
  if (t.response) return t.response;
  const id = new URL(req.url).searchParams.get('id');
  if (!mongoose.isValidObjectId(id)) return denied(404, 'Employee not found');
  const person = await User.findOne({ _id: id, parent_id: t.dealerId, type: 'dealer' }).select('name away_history').lean();
  if (!person) return denied(404, 'Employee not found');
  const rows = await ActivityLog.find({ dealer_id: t.dealerId, actor_id: person._id }).sort({ at: -1 }).limit(100)
    .select('action from to detail lead_id customer_id at').lean();
  return Response.json({ name: person.name, rows, away_history: (person.away_history || []).slice(-20).reverse() });
}
