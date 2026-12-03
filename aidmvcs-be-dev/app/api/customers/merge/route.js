import mongoose from 'mongoose';
import dbConnect from '@lib/mongodb';
import Customer from '@models/Customer';
import { requireDealerAccess } from '@lib/apiGuard';
import { hasPermission } from '@lib/staffPermission';
import { CustomerMergeError, customerSummary, mergeCustomerInto, undoCustomerMerge } from '@lib/customerMergeCore';

export const runtime = 'nodejs';
const fail = (error, status) => Response.json({ error }, { status });

export async function POST(req) {
  await dbConnect();
  let body;
  try { body = await req.json(); } catch { return fail('The request body must be JSON', 400); }
  const dealerId = String(body?.dealer_id || '');
  const access = await requireDealerAccess(req, dealerId);
  if (access.response) return access.response;
  if (!(await hasPermission(access.user, 'Merge Duplicates'))) return fail('You do not have access to merge customers', 403);
  const user = access.user;
  const mergeId = String(body.merge_id || '');
  if (!mongoose.isValidObjectId(mergeId)) return fail('merge_id is not valid', 400);

  if (body.undo === true) {
    try {
      await undoCustomerMerge({ dealerId, mergeId, user });
    } catch (e) {
      if (e instanceof CustomerMergeError) return fail(e.message, e.status);
      throw e;
    }
    return Response.json({ ok: true, undone: true });
  }

  const keepId = String(body.keep_id || '');
  if (!mongoose.isValidObjectId(keepId)) return fail('keep_id is not valid', 400);
  if (keepId === mergeId) return fail('Pick two different customers', 400);
  const [keep, merge] = await Promise.all([
    Customer.findOne({ _id: keepId, dealer_id: dealerId }).lean(),
    Customer.findOne({ _id: mergeId, dealer_id: dealerId }).lean(),
  ]);
  if (!keep || !merge) return fail('Customer not found', 404);
  if (keep.merged_into) return fail('The customer to keep is itself merged into another customer', 409);
  if (merge.merged_into) return fail('That customer is already merged', 409);

  const [keepInfo, mergeInfo] = await Promise.all([customerSummary(keep, dealerId), customerSummary(merge, dealerId)]);
  const notes = [];
  if (mergeInfo.owner && mergeInfo.owner !== keepInfo.owner) {
    notes.push(`The kept customer's owner stays ${keepInfo.owner || 'Unassigned'}; each lead keeps its own salesperson.`);
  }
  if (keepInfo.open_leads && mergeInfo.open_leads) {
    notes.push('Both have open leads: each lead keeps its own status, appointments and AI follow-ups.');
  }
  if (body.confirm !== true) return Response.json({ preview: true, keep: keepInfo, merge: mergeInfo, notes });

  try {
    await mergeCustomerInto({ dealerId, keep, merge, user, picks: body.picks || {}, reason: body.reason });
  } catch (e) {
    if (e instanceof CustomerMergeError) return fail(e.message, e.status);
    throw e;
  }
  return Response.json({ ok: true, keep_id: keepId, merge_id: mergeId });
}
