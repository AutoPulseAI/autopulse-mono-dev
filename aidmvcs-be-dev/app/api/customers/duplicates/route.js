import mongoose from 'mongoose';
import dbConnect from '@lib/mongodb';
import Customer from '@models/Customer';
import DuplicateReview from '@models/DuplicateReview';
import { requireDealerAccess } from '@lib/apiGuard';
import { hasPermission } from '@lib/staffPermission';
import { duplicateGroups, mergeCandidates, pairKey, possibleMatchesFor } from '@lib/duplicateCustomers';
import { logActivity } from '@lib/activityLog';

export const runtime = 'nodejs';
const fail = (error, status) => Response.json({ error }, { status });

async function manager(req, dealerId) {
  const access = await requireDealerAccess(req, dealerId);
  if (access.response) return access;
  if (!(await hasPermission(access.user, 'Merge Duplicates'))) return { response: fail('You do not have access to duplicates', 403) };
  return access;
}

export async function GET(req) {
  await dbConnect();
  const params = new URL(req.url).searchParams;
  const dealerId = String(params.get('dealer_id') || '');
  const access = await manager(req, dealerId);
  if (access.response) return access.response;
  const customerId = params.get('customer_id');
  if (customerId) {
    if (!mongoose.isValidObjectId(customerId)) return fail('customer_id is not valid', 400);
    if (params.get('for') === 'merge') {
      const found = await mergeCandidates(dealerId, customerId, params.get('q') || '');
      return found ? Response.json(found) : fail('Customer not found', 404);
    }
    return Response.json({ matches: await possibleMatchesFor(dealerId, customerId) });
  }
  return Response.json(await duplicateGroups(dealerId));
}

export async function POST(req) {
  await dbConnect();
  let body;
  try { body = await req.json(); } catch { return fail('The request body must be JSON', 400); }
  const dealerId = String(body?.dealer_id || '');
  const access = await manager(req, dealerId);
  if (access.response) return access.response;
  const ids = Array.isArray(body.customer_ids) ? [...new Set(body.customer_ids.map(String))] : [];
  if (ids.length !== 2 || ids.some((id) => !mongoose.isValidObjectId(id))) return fail('Give exactly two customer ids', 400);
  if (body.decision !== 'not_duplicate') return fail("decision must be 'not_duplicate'", 400);
  const found = await Customer.countDocuments({ _id: { $in: ids }, dealer_id: dealerId });
  if (found !== 2) return fail('Customer not found', 404);
  const user = access.user;
  await DuplicateReview.updateOne({ dealer_id: dealerId, pair: pairKey(ids[0], ids[1]) },
    { $set: { kind: 'customer', customer_ids: ids, decision: 'not_duplicate', by: user._id, by_name: user.name || null, at: new Date(), reversed_at: null, reversed_by_name: null } },
    { upsert: true });
  for (const [mine, other] of [[ids[0], ids[1]], [ids[1], ids[0]]]) {
    await logActivity({ dealer_id: dealerId, customer_id: mine, actor_type: 'staff', actor_id: user._id,
      actor_name: user.name || null, action: 'not_duplicate', to: other });
  }
  return Response.json({ ok: true });
}
