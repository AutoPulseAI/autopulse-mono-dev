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
  const co = body?.who === 'co_buyer';
  const ENC = co ? 'co_buyer_ssn_enc' : 'ssn_enc';
  const LAST4 = co ? 'co_buyer_ssn_last4' : 'ssn_last4';
  const label = co ? 'Co-buyer SSN' : 'SSN';
  const customer = await Customer.findOne({ _id: id, dealer_id: dealerId }).select(`_id ${LAST4}`).lean();
  if (!customer) return fail('Customer not found', 404);
  const digits = String(body?.ssn ?? '').replace(/\D/g, '');
  const user = access.user;
  const now = new Date();
  const history = { at: now, by: user._id, by_name: user.name || null, field: label };
  if (!digits) {
    await Customer.updateOne({ _id: id }, { $unset: { [ENC]: '', [LAST4]: '' },
      $push: { contact_history: { ...history, action: 'removed' } } });
    return Response.json({ ok: true, [LAST4]: null });
  }
  if (digits.length !== 9) return fail(`The ${co ? 'co-buyer SSN' : 'SSN'} needs 9 digits`, 422);
  if (!encryptionReady()) return fail('SSN storage is not set up on the server yet', 503);
  const last4 = digits.slice(-4);
  await Customer.updateOne({ _id: id }, { $set: { [ENC]: encryptField(digits), [LAST4]: last4 },
    $push: { contact_history: { ...history, action: customer[LAST4] ? 'changed' : 'added' } } });
  await logActivity({ dealer_id: dealerId, customer_id: id, actor_type: 'staff', actor_id: user._id, actor_name: user.name || null,
    action: 'customer_edited', from: null, to: null, detail: label }).catch(() => null);
  return Response.json({ ok: true, [LAST4]: last4 });
}
