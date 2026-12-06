import mongoose from 'mongoose';
import Lead from '../models/Lead.js';
import { logActivity } from './activityLog.js';

export const OUTCOME_LABELS = Object.freeze({ connected: 'Spoke with the customer', no_answer: 'No answer', voicemail: 'Left a voicemail',
  wrong_number: 'Wrong number', other: 'Other' });

export async function logCall({ leadId, outcome, leadOutcome = null, note = null, phone = null, user = null, taskId = null }) {
  try {
    if (!mongoose.isValidObjectId(String(leadId))) return;
    const lead = await Lead.findById(leadId).select('dealer_id customer_id phone').lean();
    if (!lead) return;
    await logActivity({ dealer_id: String(lead.dealer_id), customer_id: lead.customer_id || null, lead_id: lead._id,
      actor_type: 'staff', actor_id: user?._id || undefined, actor_name: user?.name || null, action: 'call_made',
      from: OUTCOME_LABELS[outcome] || outcome || null, to: phone || lead.phone || null,
      detail: [leadOutcome ? `lead outcome: ${String(leadOutcome).replace(/_/g, ' ')}` : null, note ? String(note).slice(0, 300) : null, taskId ? `task ${taskId}` : null]
        .filter(Boolean).join(' | ') || null });
  } catch (error) {
    console.error('[call-log] failed', error?.message);
  }
}
