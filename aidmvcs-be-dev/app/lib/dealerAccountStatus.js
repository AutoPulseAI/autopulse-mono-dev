import User from '../models/User.js';
import { forgetDealershipPaused } from './compliance/eligibility.js';

export const ACCOUNT_STATES = Object.freeze(['active', 'paused', 'deactivated']);
export const PAUSED_MESSAGE = "This dealership's AutoPulse account is paused. Please contact AutoPulse.";
export const DEACTIVATED_MESSAGE = "This dealership's AutoPulse account is deactivated. Please contact AutoPulse.";

export async function dealershipBlockedMessage(user, { Model = User } = {}) {
  if (!user || user.type !== 'dealer') return null;
  if (user.parent_id && user.login_disabled === true) return 'Your sign-in is switched off. Ask your manager to switch it back on.';
  const dealership = user.parent_id
    ? await Model.findById(user.parent_id).select('account_status type').lean()
    : user;
  const state = dealership?.account_status || 'active';
  if (state === 'paused') return PAUSED_MESSAGE;
  if (state === 'deactivated') return DEACTIVATED_MESSAGE;
  return null;
}

export async function setDealershipState({ dealerId, state, reason, byName }, { Model = User } = {}) {
  if (!ACCOUNT_STATES.includes(state)) return { ok: false, status: 400, error: `state must be one of ${ACCOUNT_STATES.join(', ')}` };
  const dealer = await Model.findOne({ _id: dealerId, type: 'dealer', parent_id: null }).select('account_status name').lean();
  if (!dealer) return { ok: false, status: 404, error: 'Dealership not found' };
  const from = dealer.account_status || 'active';
  if (from === state) return { ok: true, unchanged: true, state };
  const why = String(reason || '').trim().slice(0, 300);
  if (state !== 'active' && !why) return { ok: false, status: 400, error: 'Say why (it is kept in the history)' };
  await Model.updateOne({ _id: dealer._id }, { $set: { account_status: state },
    $push: { account_status_history: { from, to: state, reason: why || null, by_name: byName || null, at: new Date() } } });
  forgetDealershipPaused(dealer._id);
  return { ok: true, state, from };
}
