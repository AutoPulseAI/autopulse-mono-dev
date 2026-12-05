import mongoose from 'mongoose';
import dbConnect from '@lib/mongodb';
import Customer from '@models/Customer';
import { requireDealerAccess } from '@lib/apiGuard';
import { encryptField, encryptionReady } from '@lib/fieldCrypto';
import { logActivity } from '@lib/activityLog';

export const runtime = 'nodejs';
const fail = (message, status) => Response.json({ message, error: message }, { status });

export async function PUT(req, { params }) {
  await dbConnect();
  const { id } = await params;
  if (!mongoose.isValidObjectId(id)) return fail('Invalid customer id', 400);
  let body;
  try { body = await req.json(); } catch { return fail('The request body must be JSON', 400); }
  const dealerId = String(body?.dealer_id || '');
  const access = await requireDealerAccess(req, dealerId);
  if (access.response) return access.response;
  const customer = await Customer.findOne({ _id: id, dealer_id: dealerId }).select('_id ssn_last4').lean();
  if (!customer) return fail('Customer not found', 404);
  const digits = String(body?.ssn ?? '').replace(/\D/g, '');
  const user = access.user;
  const now = new Date();
  const history = { at: now, by: user._id, by_name: user.name || null, field: 'SSN' };
  if (!digits) {
    await Customer.updateOne({ _id: id }, { $unset: { ssn_enc: '', ssn_last4: '' },
      $push: { contact_history: { ...history, action: 'removed' } } });
    return Response.json({ ok: true, ssn_last4: null });
  }
  if (digits.length !== 9) return fail('The SSN needs 9 digits', 422);
  if (!encryptionReady()) return fail('SSN storage is not set up on the server yet', 503);
  const last4 = digits.slice(-4);
  await Customer.updateOne({ _id: id }, { $set: { ssn_enc: encryptField(digits), ssn_last4: last4 },
    $push: { contact_history: { ...history, action: customer.ssn_last4 ? 'changed' : 'added' } } });
  await logActivity({ dealer_id: dealerId, customer_id: id, actor_type: 'staff', actor_id: user._id, actor_name: user.name || null,
    action: 'customer_edited', from: null, to: null, detail: 'SSN' }).catch(() => null);
  return Response.json({ ok: true, ssn_last4: last4 });
}
