import mongoose from 'mongoose';
import { currentActing } from '../lib/actingAs.js';

const emailSchema = new mongoose.Schema({
  sender: { type: String, required: true },
  recipient: { type: String },
  subject: { type: String},
  message_id: { type: String},
  parent_conversation: { type: String },
  date: { type: Date },
 
  body: { type: mongoose.Schema.Types.Mixed }, 

  mail_content: { type: String },
  dealer_id:{ type: String,required:true },
  headers: { type: mongoose.Schema.Types.Mixed }, 
 
  timestamp: { type: Date, default: Date.now },
  
  is_appointment_notification: { type: Boolean, default: false },
  appointment_notification_type: { 
    type: String, 
    enum: ['booking', 'update', 'no-show'], 
    default: null 
  },
  
  parent_message_id: { type: String },
  communication_type: { 
    type: String, 
    enum: ['email', 'sms','note'], 
    default: 'email' 
  },
  message_by: { 
    type: mongoose.Schema.Types.ObjectId, ref: 'User' 
  },
  status: { 
    type: String, 
    enum: ['sent', 'received', 'failed', 'pending', 'incoming', 'draft'], 
    default: 'sent' 
  },
  lead_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead' },
  is_note: { type: Boolean, default: false },
  acted_by_name: { type: String, default: undefined },
  is_lead_email: { type: Boolean, default: false },
  
  read: { type: Boolean, default: false },
  read_by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  read_at: { type: Date },

  ai_generated: { type: Boolean, default: false },
  ai_fallback: { type: Boolean, default: false },
  ai_turn_id: { type: String },
  ai_idempotency_key: { type: String },
  ai_delivery_status: { type: String }

},
{ strict: false });

export const EMAIL_CONVERSATION_INDEX = {
  key: { lead_id: 1, timestamp: -1, _id: -1 },
  options: { name: 'lead_conversation_cursor' }
};

export const EMAIL_SMS_PAIR_INDEX = {
  key: { dealer_id: 1, communication_type: 1, sender: 1, recipient: 1, timestamp: -1, _id: -1 },
  options: {
    name: 'dealer_sms_pair_latest',
    partialFilterExpression: { communication_type: 'sms' },
  },
};

export const EMAIL_AI_IDEMPOTENCY_INDEX = {
  key: { ai_idempotency_key: 1 },
  options: {
    name: 'ai_idempotency_key_unique',
    unique: true,
    partialFilterExpression: { ai_idempotency_key: { $type: 'string' } },
  },
};

export const EMAIL_UNREAD_INDEX = {
  key: { dealer_id: 1, status: 1, read: 1, lead_id: 1 },
  options: { name: 'dealer_unread_replies' },
};

emailSchema.index(EMAIL_CONVERSATION_INDEX.key, EMAIL_CONVERSATION_INDEX.options);
emailSchema.index(EMAIL_UNREAD_INDEX.key, { ...EMAIL_UNREAD_INDEX.options, _autoIndex: false });
emailSchema.index(EMAIL_AI_IDEMPOTENCY_INDEX.key, { ...EMAIL_AI_IDEMPOTENCY_INDEX.options, _autoIndex: false });
emailSchema.index(EMAIL_SMS_PAIR_INDEX.key, { ...EMAIL_SMS_PAIR_INDEX.options, _autoIndex: false });

emailSchema.pre('save', async function tagActingAs() {
  if (!this.isNew || this.ai_generated || this.acted_by_name || ['incoming', 'received'].includes(this.status)) return;
  if (!this.message_by && !this.is_note) return;
  const acting = await currentActing();
  if (acting) this.acted_by_name = acting.by_name;
});

emailSchema.pre('save', async function stampDepartment() {
  this.$locals.wasNew = this.isNew;
  if (!this.isNew || !this.lead_id || this.get('department')) return;
  const { departmentForLead } = await import('../lib/departmentMessages.js');
  const dept = await departmentForLead(this.lead_id);
  if (dept) this.set('department', dept);
});
emailSchema.post('save', function alertDepartment(doc) {
  if (!doc?.$locals?.wasNew || !doc.lead_id || !['received', 'incoming'].includes(doc.status)) return;
  doc.$locals.wasNew = false;
  import('../lib/departmentMessages.js').then((m) => m.alertDepartmentOfReply(doc.toObject ? doc.toObject() : doc))
    .catch(() => null);
});

const Email = mongoose.models.Email || mongoose.model('Email', emailSchema);

export default Email;
