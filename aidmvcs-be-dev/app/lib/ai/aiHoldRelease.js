import Lead from '../../models/Lead.js';
import User from '../../models/User.js';
import { getQueue } from '../queue.js';
import { logActivity } from '../activityLog.js';
import { getDealerAiMode } from './aiMode.js';
import { leadChannel, notifyAiOfNewLead } from './aiDispatch.js';
import { pauseAiForLead, resumeAiForLead } from './aiStaff.js';
import { holdActive, nextOpening } from '../aiHold.js';

export async function scheduleAiRelease(leadId, until) {
  const queue = await getQueue('leadProcessingQueue');
  const delay = Math.max(0, new Date(until).getTime() - Date.now());
  await queue.add('processLead', { action: 'ai_release', leadId: String(leadId), until: new Date(until).toISOString() },
    { delay, attempts: 3, backoff: { type: 'exponential', delay: 60000 }, jobId: `ai-release-${leadId}-${new Date(until).getTime()}` });
}

export async function suppressAiToday({ lead, user, now = new Date() }) {
  if (holdActive(lead, now)) return { until: lead.ai_hold_until, already: true };
  const dealer = await User.findById(lead.dealer_id).select('dealer_account_information').lean();
  const until = nextOpening(dealer, now);
  const byName = user?.name || user?.email || null;
  await Lead.updateOne({ _id: lead._id }, { $set: { ai_hold_until: until, ai_hold_kind: 'paused', ai_hold_by_name: byName } });
  await pauseAiForLead({ leadId: String(lead._id), dealerId: String(lead.dealer_id), reason: `AI suppressed for today${byName ? ` by ${byName}` : ''}` });
  await scheduleAiRelease(lead._id, until);
  await logActivity({ dealer_id: lead.dealer_id, lead_id: lead._id, customer_id: lead.customer_id || null, actor_type: 'staff',
    actor_id: user?._id || null, actor_name: byName, action: 'ai_suppressed_today', to: until.toISOString() });
  return { until };
}

export async function releaseAiHold({ leadId, reason = 'time', user = null, until = null }) {
  const filter = { _id: leadId, ai_hold_until: { $ne: null } };
  if (until) filter.ai_hold_until = new Date(until);
  const lead = await Lead.findOneAndUpdate(filter, { $unset: { ai_hold_until: 1, ai_hold_kind: 1, ai_hold_by_name: 1 } }).lean();
  if (!lead) return { released: false };
  const dealerId = String(lead.dealer_id);
  const mode = await getDealerAiMode(dealerId);
  if (lead.ai_hold_kind === 'paused') await resumeAiForLead({ leadId: String(lead._id), dealerId, mode });
  else await notifyAiOfNewLead({ lead, dealerId, channel: leadChannel(lead), mode });
  const byName = user?.name || user?.email || null;
  await logActivity({ dealer_id: dealerId, lead_id: lead._id, customer_id: lead.customer_id || null,
    actor_type: user ? 'staff' : 'system', actor_id: user?._id || null, actor_name: byName, action: 'ai_hold_released', detail: reason });
  return { released: true, kind: lead.ai_hold_kind || 'new' };
}
