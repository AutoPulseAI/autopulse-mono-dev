import mongoose from 'mongoose';
import Lead from '../../models/Lead.js';
import User from '../../models/User.js';
import Email from '../../models/Email.js';
import EmailAccount from '../../models/EmailAccount.js';

const REPAIR_ID = 'repair_imported_lead_rows_2026_12_03';

export async function repairImportedLeadRowsOnce() {
  const status = mongoose.connection.db.collection('crm_repairs');
  try {
    const claimed = await status.updateOne({ _id: REPAIR_ID }, { $setOnInsert: { started_at: new Date() } }, { upsert: true });
    if (!claimed.upsertedId) return null;
    const result = { checked: 0, added: 0 };
    const dealers = new Map();
    const cursor = Lead.find({ import_id: { $exists: true, $ne: null } }).select('_id dealer_id phone email user_language createdAt').lean().cursor();
    for await (const lead of cursor) {
      result.checked += 1;
      if (await Email.exists({ lead_id: lead._id, is_note: { $ne: true } })) continue;
      const key = String(lead.dealer_id);
      if (!dealers.has(key)) {
        const [dealer, account] = await Promise.all([
          User.findById(lead.dealer_id).select('dealer_account_information.sms_conversion_phone').lean(),
          EmailAccount.findOne({ dealer_id: lead.dealer_id }).select('email_address').lean(),
        ]);
        dealers.set(key, { sms: dealer?.dealer_account_information?.sms_conversion_phone || null, email: account?.email_address || null });
      }
      const d = dealers.get(key);
      const type = lead.phone ? 'sms' : 'email';
      await Email.updateOne({ message_id: `lead-${lead._id}` }, { $setOnInsert: {
        message_id: `lead-${lead._id}`, recipient: type === 'sms' ? d.sms : d.email, parent_message_id: null, parent_conversation: null,
        sender: type === 'sms' ? lead.phone : lead.email, subject: '', mail_content: '', status: 'incoming', dealer_id: lead.dealer_id,
        lead_id: lead._id, date: lead.createdAt || new Date(), timestamp: lead.createdAt || new Date(), communication_type: type, user_language: String(lead.user_language || 'english').toLowerCase(),
      } }, { upsert: true });
      result.added += 1;
    }
    await status.updateOne({ _id: REPAIR_ID }, { $set: { done_at: new Date(), result } });
    console.log('[repair] imported lead rows', result);
    return result;
  } catch (error) {
    console.error('[repair] imported lead rows failed', error?.message);
    return null;
  }
}
