import mongoose from 'mongoose';
import { currentActing, taggedName } from '../lib/actingAs.js';

const activityLogSchema = new mongoose.Schema({
  dealer_id: { type: String, required: true },
  customer_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', default: null },
  lead_id: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead', default: null },
  actor_type: { type: String, enum: ['staff', 'ai', 'system', 'customer'], required: true },
  actor_id: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  actor_name: { type: String, default: null },
  action: { type: String, required: true },
  from: { type: String, default: null },
  to: { type: String, default: null },
  detail: { type: String, default: null },
  from_id: { type: mongoose.Schema.Types.ObjectId, default: undefined },
  to_id: { type: mongoose.Schema.Types.ObjectId, default: undefined },
  undone_at: { type: Date, default: undefined },
  acted_by_id: { type: mongoose.Schema.Types.ObjectId, default: undefined },
  acted_by_name: { type: String, default: undefined },
  at: { type: Date, default: Date.now },
}, { timestamps: false });

activityLogSchema.pre('save', async function tagActingAs() {
  if (!this.isNew || this.actor_type !== 'staff' || this.acted_by_name) return;
  const acting = await currentActing();
  if (!acting) return;
  this.acted_by_name = acting.by_name;
  if (mongoose.isValidObjectId(acting.by_id)) this.acted_by_id = acting.by_id;
  this.actor_name = taggedName(this.actor_name, acting.by_name);
});

activityLogSchema.index({ dealer_id: 1, customer_id: 1, at: -1 });
activityLogSchema.index({ lead_id: 1, at: -1 });
activityLogSchema.index({ dealer_id: 1, action: 1, at: -1 });

export default mongoose.models.ActivityLog || mongoose.model('ActivityLog', activityLogSchema);
