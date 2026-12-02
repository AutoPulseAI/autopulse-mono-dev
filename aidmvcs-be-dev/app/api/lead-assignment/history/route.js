import mongoose from 'mongoose';
import AssignmentEvent from '@models/AssignmentEvent';
import { assignCaller } from '../_shared';

export const runtime = 'nodejs';

export async function GET(req) {
  const t = await assignCaller(req);
  if (t.response) return t.response;
  const url = new URL(req.url);
  const q = { dealer_id: t.dealerId };
  const kind = url.searchParams.get('kind');
  if (['auto', 'escalation', 'move', 'manual_queue', 'undo'].includes(kind)) q.kind = kind;
  const person = url.searchParams.get('person');
  if (mongoose.isValidObjectId(person)) q.$or = [{ to_id: new mongoose.Types.ObjectId(person) }, { from_id: new mongoose.Types.ObjectId(person) }];
  const rule = url.searchParams.get('rule');
  if (mongoose.isValidObjectId(rule)) q.rule_id = new mongoose.Types.ObjectId(rule);
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (from || to) q.at = { ...(from ? { $gte: new Date(from) } : {}), ...(to ? { $lte: new Date(to) } : {}) };
  const page = Math.max(1, Number(url.searchParams.get('page')) || 1);
  const [rows, total] = await Promise.all([
    AssignmentEvent.find(q).sort({ at: -1 }).skip((page - 1) * 50).limit(50).lean(),
    AssignmentEvent.countDocuments(q),
  ]);
  const weekAgo = Date.now() - 7 * 86400000;
  return Response.json({ total, page, pages: Math.max(1, Math.ceil(total / 50)),
    rows: rows.map((r) => ({ ...r, can_undo: ['auto', 'escalation', 'move'].includes(r.kind) && !r.undone_at && new Date(r.at).getTime() >= weekAgo })) });
}
